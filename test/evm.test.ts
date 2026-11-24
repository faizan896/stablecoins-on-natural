import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { readFile, mkdtemp, writeFile, rm, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createPublicClient,
  http,
  keccak256,
  encodeAbiParameters,
  toHex,
  erc20Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { fileSigner, SepoliaChain } from "../src/sepolia.js";
import { chainId, token, simRecipient, termsOf } from "../src/domain.js";
import { fixture, httpFixture } from "./helpers.js";

async function sparePort() {
  const s = createServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}
test("Sepolia transport on isolated Anvil: native EVM execution, event evidence and break handling", async (t) => {
  const port = await sparePort(),
    url = "http://127.0.0.1:" + port;
  const child = spawn(
    process.execPath,
    [
      "node_modules/@foundry-rs/anvil/bin.mjs",
      "--port",
      String(port),
      "--chain-id",
      String(chainId),
      "--accounts",
      "0",
    ],
    { stdio: "ignore" },
  );
  const exit = once(child, "exit");
  t.after(async () => {
    child.kill("SIGTERM");
    await exit;
  });
  const client = createPublicClient({
    transport: http(url, { retryCount: 0 }),
    cacheTime: 0,
  });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      ready = (await client.getChainId()) === chainId;
    } catch {}
    if (ready) break;
    await delay(50);
  }
  assert.ok(ready, "Anvil started");
  const rpc = async (method: string, params: unknown[]) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const data = await res.json();
    assert.ok(!data.error, method + " failed");
    return data.result;
  };
  const key = generatePrivateKey(),
    account = privateKeyToAccount(key);
  const temp = await mkdtemp(join(tmpdir(), "test-signer-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const keyPath = join(temp, "key");
  await writeFile(keyPath, key, { mode: 0o644 });
  await assert.rejects(fileSigner(keyPath), /unsafe_signer_file/);
  await chmod(keyPath, 0o600);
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
  const runtime = (await readFile("test/fixture-runtime.hex", "utf8")).trim();
  const slot = (n: bigint) => toHex(n, { size: 32 });
  const storage = (key: Hex, n: bigint) =>
    rpc("anvil_setStorageAt", [token, key, slot(n)]);
  const balanceSlot = (a: Address) =>
    keccak256(
      encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [a, 0n]),
    );
  await rpc("anvil_setCode", [token, runtime]);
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
