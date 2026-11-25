import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { erc20Abi, parseTransaction, toHex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { fileSigner, SepoliaChain } from "../src/sepolia.js";
import { token, simRecipient, termsOf } from "../src/domain.js";
import { fixture, httpFixture } from "./helpers.js";
import { startAnvil } from "./anvil.js";

test("operator fee ceiling binds the Sepolia quote and signed bytes", async (t) => {
  const { url, client, rpc, storage, slot, balanceSlot } = await startAnvil(t);
  const account = privateKeyToAccount(generatePrivateKey());
  const signer = { address: account.address, sign: account.signTransaction };
  const units = 500000n;
  await storage(slot(1n), 6n);
  await storage(balanceSlot(account.address), units);
  await rpc("anvil_setBalance", [account.address, toHex(10n ** 18n)]);
  await rpc("anvil_setNextBlockBaseFeePerGas", [toHex(1000000000n)]);
  await rpc("evm_mine", []);
  const tip = await client.estimateMaxPriorityFeePerGas();
  const ceiling = 1000000000n + tip;
  const rail = new SepoliaChain(url, signer, simRecipient, String(ceiling));
  const ordinary = new SepoliaChain(url, signer, simRecipient);
  assert.throws(
    () => new SepoliaChain(url, signer, simRecipient, "-1"),
    /invalid_fee_ceiling/,
  );
  const quote = await rail.quote(units);
  const ordinaryQuote = await ordinary.quote(units);
  assert.ok(BigInt(quote.feeCapWei) < BigInt(ordinaryQuote.feeCapWei));
  const terms = {
    source: signer.address,
    destination: simRecipient,
    units: String(units),
    feeCapWei: quote.feeCapWei,
  };
  await assert.rejects(
    rail.prepare({ ...terms, feeCapWei: String(BigInt(quote.feeCapWei) - 1n) }),
    /quoted_fee_exceeded/,
  );
  const tx = parseTransaction((await rail.prepare(terms)).raw);
  assert.equal(tx.maxFeePerGas, ceiling);
  assert.ok(tx.gas !== undefined);
  assert.equal(tx.gas * ceiling, BigInt(quote.feeCapWei));
  await rpc("anvil_setNextBlockBaseFeePerGas", [toHex(ceiling + 1n)]);
  await rpc("evm_mine", []);
  await assert.rejects(rail.prepare(terms), /network_fee_above_operator_ceiling/);

  // The operator's bid fits the total fee budget while the RPC's extra headroom does not.
  const maxTotalFee = 10n ** 16n;
  const maxBid = maxTotalFee / tx.gas;
  await rpc("anvil_setNextBlockBaseFeePerGas", [toHex(maxBid - tip)]);
  await rpc("evm_mine", []);
  await assert.rejects(ordinary.quote(units), /test_fee_cap_exceeded/);
  const capped = new SepoliaChain(url, signer, simRecipient, String(maxBid));
  const boundedQuote = await capped.quote(units);
  assert.equal(BigInt(boundedQuote.feeCapWei), tx.gas * maxBid);
  const signed = await capped.prepare({
    ...terms,
    feeCapWei: boundedQuote.feeCapWei,
  });
  assert.equal(parseTransaction(signed.raw).maxFeePerGas, maxBid);
});

test("Sepolia transport on isolated Anvil: native EVM execution, event evidence and break handling", async (t) => {
  const { url, client, rpc, slot, storage, balanceSlot } = await startAnvil(t);
  const key = generatePrivateKey(),
    account = privateKeyToAccount(key);
  const temp = await mkdtemp(join(tmpdir(), "test-signer-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const keyPath = join(temp, "key");
  await writeFile(keyPath, "", { mode: 0o600 });
  await chmod(keyPath, 0o644);
  await assert.rejects(fileSigner(keyPath), /unsafe_signer_file/);
  await chmod(keyPath, 0o600);
  await writeFile(keyPath, key);
  const signer = await fileSigner(keyPath);
  assert.throws(
    () => new SepoliaChain(url, signer, signer.address),
    /invalid_beneficiary/,
  );
  assert.throws(
    () => new SepoliaChain(url, signer, "not-an-address"),
    /invalid_address/,
  );
  const rail = new SepoliaChain(url, signer, simRecipient);
  await storage(slot(1n), 18n);
  await assert.rejects(rail.quote(3500000n), /unexpected_decimals/);
  await storage(slot(1n), 6n);
  await assert.rejects(rail.quote(3500000n), /insufficient_usdc/);
  await storage(balanceSlot(account.address), 20000000n);
  await assert.rejects(rail.quote(3500000n)); // no gas funded
  await rpc("anvil_setBalance", [account.address, toHex(10n ** 18n)]);
  await storage(slot(2n), 1n);
  await assert.rejects(rail.quote(3500000n)); // frozen fixture
  await storage(slot(2n), 0n);
  const f = await fixture(rail);
  t.after(f.close);
  const id = await f.reserved();
  const snapshot = await rpc("evm_snapshot", []);
  const h = await httpFixture(f.adapter);
  t.after(h.close);
  const path = "/prototype/legs/" + id + "/execute";
  assert.equal((await h.call(path, "POST", h.operator)).status, 403);
  assert.equal(
    (
      await h.call(path, "POST", h.operator, undefined, {
        "x-rail-mode": "testnet",
      })
    ).status,
    200,
  );
  const pending = await f.adapter.read(id);
  assert.equal(pending.state, "submitted");
  assert.equal(pending.receipt, null);
  const receipt = await client.getTransactionReceipt({ hash: pending.hash });
  assert.equal(receipt.status, "success");
  // Anvil uses a synthetic finalized head; mine ahead so the receipt is covered.
  await rpc("anvil_mine", [toHex(80)]);
  await f.adapter.reconcile(id);
  await f.adapter.reconcile(id);
  const p = await f.adapter.read(id);
  assert.equal(p.state, "settled");
  assert.equal(p.receipt.units, "3500000");
  assert.equal(p.receipt.blockHash, receipt.blockHash);
  assert.equal(
    p.receipt.feeWei,
    String(receipt.effectiveGasPrice * receipt.gasUsed),
  );
  const balance = await client.readContract({
    abi: erc20Abi,
    address: token,
    functionName: "balanceOf",
    args: [simRecipient],
  });
  assert.equal(balance, 3500000n);
  console.log(
    JSON.stringify({
      environment: "isolated_anvil_fixture",
      hash: p.hash,
      block: p.receipt.block,
      receivedUnits: String(balance),
      settlementRows: Number(
        (await f.pool.query("SELECT count(*) FROM settlements")).rows[0].count,
      ),
    }),
  );
  for (const [value, reason] of [
    [2n, "transfer_event_count"],
    [3n, "transfer_event_mismatch"],
  ] as const) {
    await storage(slot(2n), value);
    const q = await rail.quote(10000n);
    const terms = {
      source: signer.address,
      destination: simRecipient,
      units: "10000",
      feeCapWei: q.feeCapWei,
    };
    const signed = await rail.prepare(terms);
    await rail.broadcast(signed.raw);
    await rpc("anvil_mine", [toHex(80)]);
    assert.deepEqual(await rail.observe(signed, terms), {
      kind: "break",
      reason,
    });
  }
  assert.ok(await rpc("evm_revert", [snapshot]));
  await f.adapter.reconcile(id);
  const audited = await f.adapter.read(id);
  assert.equal(audited.state, "requires_reconciliation");
  assert.equal(audited.consumed, true);
  await assert.rejects(f.adapter.rebroadcast(id));
  await rpc("anvil_setChainId", [1]);
  await assert.rejects(rail.quote(10000n), /wrong_network/);
  await assert.rejects(
    rail.observe({ raw: "0x", hash: p.hash, nonce: 0 }, termsOf(p.quote)),
    /wrong_network/,
  );
});
