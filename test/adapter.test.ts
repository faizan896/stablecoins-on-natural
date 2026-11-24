import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { RailAdapter } from "../src/adapter.js";
import { SimulatedChain } from "../src/simulation.js";
import { fixture, httpFixture, pay } from "./helpers.js";

test("HTTP contractor lifecycle, role separation, domestic handoff and unsupported callbacks", async (t) => {
  const f = await fixture();
  const h = await httpFixture(f.adapter);
  t.after(async () => {
    await h.close();
    await f.close();
  });
  const create = (body: unknown, key = "x") =>
    h.call("/prototype/legs", "POST", h.agent, body, {
      "idempotency-key": key,
      "x-route-leg": key,
      "x-instance-id": "run-a",
    });
  assert.equal(
    (await h.call("/prototype/legs", "POST", "wrong", pay())).status,
    401,
  );
  assert.equal(
    (
      await create(
        JSON.stringify(pay()).replace(
          '"amount":350',
          '"amount":350.0000000000000001',
        ),
      )
    ).status,
    400,
  );
  const { data: p, status } = await create(pay());
  assert.equal(status, 200);
  assert.equal(p.state, "awaiting_authorization");
  assert.equal((await create(pay())).data.id, p.id);
  assert.equal((await create(pay(351))).status, 409);
  const path = "/prototype/legs/" + p.id;
  assert.equal(
    (
      await h.call(path + "/approve", "POST", h.agent, {
        approvalRef: p.approvalRef,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await h.call(path + "/approve", "POST", h.operator, {
        approvalRef: "0".repeat(64),
      })
    ).status,
    409,
  );
  assert.equal(
    (await h.call(path + "/execute", "POST", h.operator)).status,
    409,
  );
  assert.equal(
    (
      await h.call(path + "/approve", "POST", h.operator, {
        approvalRef: p.approvalRef,
      })
    ).data.state,
    "reserved",
  );
  const sub = await h.call(path + "/execute", "POST", h.operator);
  assert.equal(sub.data.state, "submitted");
  assert.equal(sub.data.receipt, null);
  assert.equal(sub.data.held, true);
  assert.equal(
    (await h.call(path + "/cancel", "POST", h.operator)).status,
    409,
  );
  await Promise.all(Array.from({ length: 6 }, () => f.adapter.reconcile(p.id)));
  const done = (await h.call(path, "GET", h.agent)).data;
  assert.equal(done.receipt.units, "3500000");
  assert.equal(done.held, false);
  assert.equal(done.consumed, true);
  assert.equal(
    done.trace.filter((e: { state: string }) => e.state === "settled").length,
    1,
  );
  assert.ok(!("raw_tx" in done));
  assert.equal(done.naturalProcessing, false);
  const domestic = (await create(pay(350, "@vendor-us"), "bank")).data;
  assert.equal(domestic.state, "domestic_handoff");
  assert.equal(domestic.hash, null);
  assert.equal(
    (
      await h.call(
        "/prototype/legs/" + domestic.id + "/execute",
        "POST",
        h.operator,
      )
    ).status,
    409,
  );
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await h.call("/webhooks", "POST", h.operator, { status: "settled" }))
        .status,
      404,
    );
});
test("Concurrent duplicate creation and separate retry keys cannot duplicate the economic leg", async (t) => {
  const f = await fixture();
  t.after(f.close);
  const ids = await Promise.all(
    Array.from({ length: 12 }, () =>
      f.adapter.create(pay(), "leg", "key", "run"),
    ),
  );
  assert.equal(new Set(ids).size, 1);
  for (const args of [
    ["leg", "new-key", "run"],
    ["leg2", "key", "run"],
    ["leg", "key", "other-run"],
  ] as const)
    await assert.rejects(
      f.adapter.create(pay(), args[0], args[1], args[2]),
      /idempotency_conflict/,
    );
});
test("Expired and cancelled work never signs; concurrent holds cannot exceed capacity", async (t) => {
  const f = await fixture();
  t.after(f.close);
  const ids = await Promise.all(
    Array.from({ length: 11 }, () => {
      const leg = randomUUID();
      return f.adapter.create(pay(1000), leg, leg, "r");
    }),
  );
  const results = await Promise.allSettled(
    ids.map(async (id) =>
      f.adapter.approve(id, (await f.adapter.read(id)).approvalRef),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 10);
  const reserved = ids[results.findIndex((r) => r.status === "fulfilled")]!;
  await f.pool.query(
    `UPDATE payments SET quote=jsonb_set(quote,'{expiresAt}',to_jsonb('2000-01-01T00:00:00Z'::text)) WHERE id=$1`,
    [reserved],
  );
  await assert.rejects(f.adapter.execute(reserved), /quote_expired/);
  await f.adapter.cancel(reserved);
  await f.adapter.cancel(reserved);
  await assert.rejects(f.adapter.execute(reserved), /execution_not_allowed/);
  assert.equal((await f.adapter.read(reserved)).held, false);
});
test("Lost RPC acknowledgement survives restart, rebroadcast reuses bytes; one evidence posting", async (t) => {
  const chain = new SimulatedChain();
  const broadcast = chain.broadcast.bind(chain);
  const attempts: string[] = [];
  let prepared = 0;
  const prepare = chain.prepare.bind(chain);
  chain.prepare = async (...args) => {
    prepared++;
    return prepare(...args);
  };
  chain.broadcast = async (raw) => {
    attempts.push(raw);
    if (attempts.length === 1) throw new Error("lost reply");
    return broadcast(raw);
  };
  const f = await fixture(chain);
  t.after(f.close);
  const id = await f.reserved();
  await f.adapter.execute(id);
  assert.equal((await f.adapter.read(id)).state, "requires_reconciliation");
  const next = await f.reserved();
  await assert.rejects(f.adapter.execute(next), /unresolved_leg/);
  const recovered = new RailAdapter(f.adapter.store, chain);
  await recovered.initialize();
  await recovered.rebroadcast(id);
  assert.equal(attempts[0], attempts[1]);
  assert.equal(prepared, 1);
  const observe = chain.observe.bind(chain);
  chain.observe = async () => ({
    kind: "pending",
    reason: "awaiting_finality",
  });
  await recovered.reconcile(id);
  assert.equal((await recovered.read(id)).state, "pending_confirmation");
  chain.observe = async () => {
    throw new Error("offline");
  };
  await recovered.reconcile(id);
  assert.equal((await recovered.read(id)).held, true);
  chain.observe = async () => ({
    kind: "break",
    reason: "noncanonical_receipt",
  });
  await recovered.reconcile(id);
  assert.equal((await recovered.read(id)).receipt, null);
  chain.observe = observe;
  await recovered.reconcile(id);
  await recovered.reconcile(id);
  assert.equal(
    (await f.pool.query("SELECT count(*) FROM settlements")).rows[0].count,
    "1",
  );
  chain.observe = async () => ({ kind: "pending", reason: "receipt_missing" });
  await recovered.reconcile(id);
  const breakage = await recovered.read(id);
  assert.equal(breakage.consumed, true);
  assert.equal(breakage.state, "requires_reconciliation");
  await assert.rejects(recovered.rebroadcast(id), /retry_not_allowed/);
});
test("Pre-sign failure and confirmed revert preserve or release principal at the correct boundary", async (t) => {
  const c = new SimulatedChain();
  const prepare = c.prepare.bind(c);
  c.prepare = async () => {
    throw new Error("wallet denied");
  };
  const f = await fixture(c);
  t.after(f.close);
  const id = await f.reserved();
  await assert.rejects(f.adapter.execute(id));
  assert.equal((await f.adapter.read(id)).hash, null);
  c.prepare = prepare;
  await f.adapter.execute(id);
  c.observe = async () => ({
    kind: "reverted",
    block: "12",
    blockHash: "0x1234",
  });
  await f.adapter.reconcile(id);
  const p = await f.adapter.read(id);
  assert.equal(p.state, "failed");
  assert.equal(p.receipt, null);
  assert.equal(p.held, false);
  await assert.rejects(f.adapter.execute(id));
});
test("Missing evidence cannot clear a previously observed transfer mismatch", async (t) => {
  const chain = new SimulatedChain();
  const f = await fixture(chain);
  t.after(f.close);
  const id = await f.reserved();
  await f.adapter.execute(id);
  const observe = chain.observe.bind(chain);
  chain.observe = async () => ({
    kind: "break",
    reason: "transfer_event_mismatch",
  });
  await f.adapter.reconcile(id);
  chain.observe = async () => {
    throw new Error("offline");
  };
  await f.adapter.reconcile(id);
  assert.equal((await f.adapter.read(id)).reason, "transfer_event_mismatch");
  chain.observe = async () => ({ kind: "pending", reason: "receipt_missing" });
  await f.adapter.reconcile(id);
  assert.equal((await f.adapter.read(id)).reason, "transfer_event_mismatch");
  await assert.rejects(f.adapter.rebroadcast(id), /retry_not_allowed/);
  chain.observe = observe;
  await f.adapter.reconcile(id);
  assert.equal((await f.adapter.read(id)).state, "settled");
});

test("Database refuses a changed execution context", async (t) => {
  const f = await fixture();
  t.after(f.close);
  await assert.rejects(
    f.adapter.store.migrate("different-context"),
    /database_bound/,
  );
});

test("Late broadcast acknowledgement cannot clear a reconciliation break", async (t) => {
  const chain = new SimulatedChain();
  const broadcast = chain.broadcast.bind(chain);
  const gate = new EventEmitter();
  const arrived = once(gate, "broadcast");
  const resume = once(gate, "release");
  chain.broadcast = async (raw) => {
    const hash = await broadcast(raw);
    gate.emit("broadcast");
    await resume;
    return hash;
  };
  chain.observe = async () => ({
    kind: "break",
    reason: "transfer_event_mismatch",
  });
  const f = await fixture(chain);
  t.after(f.close);
  const id = await f.reserved();
  const inFlight = f.adapter.execute(id);
  try {
    await arrived;
    await f.adapter.reconcile(id);
    assert.equal((await f.adapter.read(id)).reason, "transfer_event_mismatch");
  } finally {
    gate.emit("release");
    await inFlight;
  }
  const p = await f.adapter.read(id);
  assert.equal(p.state, "requires_reconciliation");
  assert.equal(p.reason, "transfer_event_mismatch");
  assert.ok(p.held && !p.consumed && p.receipt === null);
  await assert.rejects(f.adapter.rebroadcast(id), /retry_not_allowed/);
});

test("Persisted network receipt recovers an accepted transfer after ACK loss and a cold adapter restart", async (t) => {
  const f = await fixture();
  t.after(f.close);
  const network = new SimulatedChain(f.pool);
  const broadcast = network.broadcast.bind(network);
  network.broadcast = async (raw) => {
    await broadcast(raw);
    throw new Error("lost response");
  };
  const sender = new RailAdapter(f.adapter.store, network);
  const id = await f.reserved();
  await sender.execute(id);
  assert.equal((await sender.read(id)).state, "requires_reconciliation");
  const fresh = new RailAdapter(f.adapter.store, new SimulatedChain(f.pool));
  await fresh.initialize();
  await fresh.reconcile(id);
  assert.equal((await fresh.read(id)).state, "settled");
  assert.equal(
    (await f.pool.query("SELECT count(*) FROM simulated_transfers")).rows[0]
      .count,
    "1",
  );
});

test("Parallel execution signs once, and a principal mismatch holds settlement for review", async (t) => {
  const chain = new SimulatedChain();
  const prepare = chain.prepare.bind(chain);
  let signatures = 0;
  chain.prepare = async (...args) => {
    signatures++;
    return prepare(...args);
  };
  const f = await fixture(chain);
  t.after(f.close);
  const id = await f.reserved();
  await Promise.all(Array.from({ length: 8 }, () => f.adapter.execute(id)));
  assert.equal(signatures, 1);
  await f.pool.query("UPDATE payments SET cents=cents+1 WHERE id=$1", [id]);
  await f.adapter.reconcile(id);
  const p = await f.adapter.read(id);
  assert.equal(p.reason, "principal_mismatch");
  await assert.rejects(f.adapter.rebroadcast(id), /retry_not_allowed/);
  assert.equal(p.held, true);
  assert.equal(p.receipt, null);
});
