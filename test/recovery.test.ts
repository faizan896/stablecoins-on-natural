import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { access, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { erc20Abi, keccak256, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { chainId, simRecipient, token } from "../src/domain.js";
import { sparePort, startAnvil } from "./anvil.js";
import { isolatedDatabase, pay } from "./helpers.js";

// Relay only to the Anvil instance this test just created. The API talks to the
// relay; all independent chain evidence is read directly from Anvil.
async function lostReplyProxy(
  t: TestContext,
  node: Awaited<ReturnType<typeof startAnvil>>,
) {
  const attempts: Hex[] = [];
  let droppedHash: Hex | undefined;
  let blindRead = false;
  const proxy = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      const call = JSON.parse(body);
      if (call.method === "eth_getTransactionReceipt" && blindRead) {
        blindRead = false;
        res.writeHead(503).end();
        return;
      }
      const upstream = await fetch(node.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      const reply = await upstream.text();
      if (call.method === "eth_sendRawTransaction") {
        attempts.push(call.params[0]);
        if (attempts.length === 1) {
          const hash = JSON.parse(reply).result;
          const receipt = await node.client.getTransactionReceipt({ hash });
          assert.equal(receipt.status, "success");
          droppedHash = receipt.transactionHash;
          res.destroy();
          return;
        }
      }
      res
        .writeHead(upstream.status, { "content-type": "application/json" })
        .end(reply);
    } catch {
      res.writeHead(502).end();
    }
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => new Promise<void>((done) => proxy.close(() => done())));
  return {
    url: "http://127.0.0.1:" + (proxy.address() as AddressInfo).port,
    attempts,
    droppedHash: () => droppedHash,
    failNextReceiptRead: () => {
      blindRead = true;
    },
  };
}

async function startApi(t: TestContext, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: { ...process.env, ...env },
    stdio: "ignore",
  });
  const exited = once(child, "exit");
  const kill = async () => {
    child.kill("SIGKILL");
    await exited;
  };
  t.after(kill);
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    const health = await fetch("http://127.0.0.1:" + env.PORT + "/health")
      .then((r) => r.json())
      .catch(() => null);
    if (health?.mode === "testnet") return { kill, pid: child.pid };
    await delay(50);
  }
  throw new Error("Local API did not become ready");
}

// In guided mode the console releases fixed checkpoints. All observations and
// assertions still run here against the separate API, EVM and database.
async function checkpoint(next: string, observation: unknown) {
  const dir = process.env.RECOVERY_STEP_DIR;
  if (!dir) return;
  await writeFile(
    join(dir, "status.tmp"),
    JSON.stringify({ next, observation, at: new Date().toISOString() }),
  );
  await rename(join(dir, "status.tmp"), join(dir, "status.json"));
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    try {
      await access(join(dir, "allow-" + next));
      return;
    } catch {
      await delay(125);
    }
  }
  throw Error("Guided recovery run expired");
}

test("HTTP recovery after Anvil mines a transfer and the RPC response is lost", async (t) => {
  const node = await startAnvil(t);
  const proxy = await lostReplyProxy(t, node);
  const db = await isolatedDatabase();
  t.after(db.close);
  const dir = await mkdtemp(join(tmpdir(), "rail-recovery-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const signerPath = join(dir, "signer");
  const key = generatePrivateKey();
  const source = privateKeyToAccount(key).address;
  await writeFile(signerPath, key, { mode: 0o600 });
  await node.storage(node.slot(1n), 6n);
  await node.storage(node.balanceSlot(source), 20000000n);
  await node.rpc("anvil_setBalance", [source, toHex(10n ** 18n)]);
  const agent = randomBytes(32).toString("hex"),
    operator = randomBytes(32).toString("hex");
  const port = await sparePort();
  const env = {
    PORT: String(port),
    BIND: "127.0.0.1",
    DATABASE_URL: db.connectionString,
    RAIL_MODE: "testnet",
    TESTNET_AUTHORIZATION: "ALLOW_SEPOLIA_TEST_TOKENS",
    SEPOLIA_RPC_URL: proxy.url,
    SIGNER_KEY_FILE: signerPath,
    CONTRACTOR_ADDRESS: simRecipient,
    AGENT_TOKEN: agent,
    OPERATOR_TOKEN: operator,
  };
  const first = await startApi(t, env);
  const path = "/prototype/legs";
  async function call(
    method: string,
    url: string,
    role: string,
    body?: unknown,
    headers: Record<string, string> = {},
    expected = 200,
  ) {
    const response = await fetch("http://127.0.0.1:" + port + url, {
      method,
      headers: {
        authorization: "Bearer " + role,
        "content-type": "application/json",
        "x-rail-mode": "testnet",
        ...headers,
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(
      response.status,
      expected,
      method + " " + url + " " + (data.error ?? ""),
    );
    return data;
  }
  const headers = {
    "idempotency-key": "invoice-17-create",
    "x-instance-id": "contractor-run",
    "x-route-leg": "invoice-17-leg",
  };
  const create = () => call("POST", path, agent, pay(), headers);
  const copies = await Promise.all(Array.from({ length: 8 }, create));
  const request = copies[0];
  assert.equal(new Set(copies.map((p) => p.id)).size, 1);
  assert.equal(request.state, "awaiting_authorization");
  assert.equal(request.quote.rail, "usdc");
  const leg = path + "/" + request.id;
  const command = (name: string, expected = 200) =>
    call("POST", leg + "/" + name, operator, undefined, {}, expected);
  const approved = await call("POST", leg + "/approve", operator, {
    approvalRef: request.approvalRef,
  });
  assert.ok(approved.held && approved.state === "reserved");
  const balance = (owner: typeof source) =>
    node.client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [owner],
    });
  const snapshot = async () => ({
    senderUnits: String(await balance(source)),
    recipientUnits: String(await balance(simRecipient)),
    senderNonce: await node.client.getTransactionCount({ address: source }),
    settlementRows: Number(
      (await db.pool.query("SELECT count(*) FROM settlements")).rows[0].count,
    ),
  });
  const before = await snapshot();
  assert.deepEqual(before, {
    senderUnits: "20000000",
    recipientUnits: "0",
    senderNonce: 0,
    settlementRows: 0,
  });
  await checkpoint("submit", { payment: approved, before });
  const lost = await command("execute");
  const minedBeforeRecovery = await snapshot();
  assert.equal(lost.reason, "submission_unknown");
  assert.equal(lost.state, "requires_reconciliation");
  assert.equal(lost.hash, proxy.droppedHash());
  assert.ok(lost.held && !lost.consumed && lost.receipt === null);
  assert.deepEqual(minedBeforeRecovery, {
    senderUnits: "16500000",
    recipientUnits: "3500000",
    senderNonce: 1,
    settlementRows: 0,
  });
  await checkpoint("restart", { payment: lost, before, minedBeforeRecovery });
  await first.kill();
  const second = await startApi(t, env);
  assert.notEqual(first.pid, second.pid);
  const replay = await create();
  assert.equal(replay.id, request.id);
  assert.equal(replay.hash, lost.hash);
  assert.equal((await command("execute", 409)).error, "execution_not_allowed");
  assert.equal(
    (await command("cancel", 409)).error,
    "past_cancellation_boundary",
  );
  proxy.failNextReceiptRead();
  const offline = await command("reconcile");
  assert.equal(offline.reason, "observation_unavailable");
  assert.ok(offline.held && !offline.consumed && offline.receipt === null);
  await checkpoint("rebroadcast", {
    payment: offline,
    before,
    minedBeforeRecovery,
    replayedId: replay.id,
    newProcess: first.pid !== second.pid,
  });
  await command("rebroadcast");
  assert.equal(proxy.attempts.length, 2);
  assert.ok(proxy.attempts[0] === proxy.attempts[1], "identical signed bytes");
  assert.equal(keccak256(proxy.attempts[0]!), lost.hash);
  // Anvil's synthetic finalized tag advances as local blocks are mined.
  await checkpoint("reconcile", {
    payment: await call("GET", leg, agent),
    before,
    minedBeforeRecovery,
    payloadHashes: proxy.attempts.map((raw) => keccak256(raw)),
  });
  await node.rpc("anvil_mine", [toHex(80)]);
  await Promise.all(Array.from({ length: 12 }, () => command("reconcile")));
  await Promise.all(Array.from({ length: 8 }, () => command("execute")));
  assert.equal((await command("rebroadcast", 409)).error, "retry_not_allowed");
  const final = await call("GET", leg, agent);
  const after = await snapshot();
  const events = await node.client.getContractEvents({
    address: token,
    abi: erc20Abi,
    eventName: "Transfer",
    strict: true,
    fromBlock: 0n,
    toBlock: "latest",
  });
  const mined = await node.client.getTransactionReceipt({ hash: lost.hash });
  const block = await node.client.getBlock({ blockNumber: mined.blockNumber });
  const finalized = await node.client.getBlock({ blockTag: "finalized" });
  assert.ok(finalized.number >= block.number && block.hash === mined.blockHash);
  assert.equal(final.state, "settled");
  assert.ok(!final.held && final.consumed);
  assert.deepEqual(after, { ...minedBeforeRecovery, settlementRows: 1 });
  assert.equal(after.senderNonce - before.senderNonce, 1);
  assert.equal(events.length, 1);
  const event = events[0]!;
  assert.deepEqual(event.args, {
    from: source,
    to: simRecipient,
    value: 3500000n,
  });
  assert.equal(final.receipt.logIndex, event.logIndex);
  assert.equal(final.receipt.hash, event.transactionHash);
  assert.equal(final.receipt.blockHash, mined.blockHash);
  assert.equal(final.receipt.units, String(event.args.value));
  assert.equal(
    final.receipt.feeWei,
    String(mined.gasUsed * mined.effectiveGasPrice),
  );
  const postings = (
    await db.pool.query(
      "SELECT payment_id, hash, log_index, units::text FROM settlements",
    )
  ).rows;
  assert.deepEqual(postings, [
    {
      payment_id: request.id,
      hash: lost.hash,
      log_index: event.logIndex,
      units: "3500000",
    },
  ]);
  assert.equal(proxy.attempts.length, 2);
  assert.equal(
    final.trace.filter((e: { state: string }) => e.state === "settled").length,
    1,
  );
  const evidence = {
    environment: "isolated Anvil, fixture ERC-20, local PostgreSQL",
    chainId,
    request: { body: pay(), headers, paymentId: request.id },
    quote: request.quote,
    approval: { state: approved.state, approvalRef: request.approvalRef },
    before,
    minedBeforeRecovery,
    lostReply: { state: lost.state, reason: lost.reason, hash: lost.hash },
    recovery: {
      processKilled: "SIGKILL",
      newProcess: first.pid !== second.pid,
      replayedPaymentId: replay.id,
      receiptReadFailure: offline.reason,
      signedPayloadHashes: proxy.attempts.map((raw) => keccak256(raw)),
      identicalBytes: proxy.attempts[0] === proxy.attempts[1],
      concurrentCreates: 8,
      concurrentReconciles: 12,
      postSettlementExecuteRetries: 8,
    },
    after,
    transferLogs: events.length,
    transfer: {
      from: event.args.from,
      to: event.args.to,
      units: String(event.args.value),
    },
    independentlyReadReceipt: {
      status: mined.status,
      hash: mined.transactionHash,
      block: String(mined.blockNumber),
      blockHash: mined.blockHash,
      canonicalBlockHash: block.hash,
      finalizedHead: String(finalized.number),
      gasUsed: String(mined.gasUsed),
      effectiveGasPrice: String(mined.effectiveGasPrice),
    },
    postings,
    trace: final.trace,
    receipt: final.receipt,
    outcome: final.outcome,
    naturalProcessing: final.naturalProcessing,
  };
  if (process.env.RECOVERY_EVIDENCE)
    await writeFile(
      process.env.RECOVERY_EVIDENCE,
      JSON.stringify(evidence, null, 2) + "\n",
    );
  console.log("Agent request", evidence.request);
  console.log(
    "Selected route",
    request.quote.rail,
    request.quote.units,
    request.quote.reason,
  );
  console.log("Operator approval", evidence.approval);
  for (const row of final.trace) console.log(row.state, row.reason ?? "");
  console.log("RPC payload hashes", evidence.recovery.signedPayloadHashes);
  console.log(
    "Before execution / after lost response / after recovery",
    before,
    minedBeforeRecovery,
    after,
  );
  console.log("Final receipt (isolated Anvil)", final.receipt);
});
