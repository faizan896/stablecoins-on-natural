import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { isolatedDatabase } from "./helpers.js";
import { sparePort } from "./anvil.js";
import { agentId } from "../src/domain.js";

async function consoleFixture(t: TestContext) {
  const db = await isolatedDatabase(),
    railPort = await sparePort(),
    port = await sparePort();
  const env = {
    ...process.env,
    DATABASE_URL: db.connectionString,
    RAIL_MODE: "simulation",
    BIND: "127.0.0.1",
    AGENT_TOKEN: randomBytes(32).toString("hex"),
    OPERATOR_TOKEN: randomBytes(32).toString("hex"),
    PORT: String(railPort),
    SIM_API_PORT: String(railPort),
    CONSOLE_PORT: String(port),
    CONSOLE_PUBLIC_LOCAL: "NO",
  };
  const children = ["dist/src/server.js", "console/server.mjs"].map((path) =>
    spawn(process.execPath, [path], {
      env,
      stdio: ["ignore", "ignore", "inherit"],
    }),
  );
  const exits = children.map((child) => once(child, "exit"));
  t.after(async () => {
    for (const child of children) child.kill("SIGTERM");
    await Promise.all(exits);
    await db.close();
  });
  const base = "http://127.0.0.1:" + port + "/api/";
  for (let i = 0; i < 150; i++) {
    if (children.some((child) => child.exitCode !== null))
      throw Error("Console fixture failed to start");
    const response = await fetch(base + "overview").catch(() => null);
    if (response?.ok) break;
    await delay(50);
  }
  const browser = async () => {
    const response = await fetch(base + "overview");
    assert.equal(response.status, 200);
    const cookie = response.headers.getSetCookie()[0]!.split(";")[0]!;
    const session = await response.json();
    const call = async (
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
    ) => {
      const r = await fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          cookie,
          "content-type": "application/json",
          "x-rail-csrf": session.csrf,
          ...headers,
        },
        body: JSON.stringify(body),
      });
      return { code: r.status, data: await r.json() };
    };
    return { session, call };
  };
  return { db, browser };
}

test("Browser gateway preserves role, request identity, mode and quote approval boundaries", async (t) => {
  const { db, browser } = await consoleFixture(t);
  const guest = await browser(),
    operator = await browser();
  assert.equal(guest.session.operator, false);
  const body = {
    requestId: randomUUID(),
    amount: "3.50",
    agent: agentId,
    beneficiary: "@contractor-ca",
  };
  const path = "simulation/payments";
  assert.equal(
    (await guest.call(path, body, { "x-rail-csrf": "bad" })).code,
    403,
  );
  assert.equal(
    (await guest.call(path, body, { "sec-fetch-site": "cross-site" })).code,
    403,
  );
  assert.equal((await guest.call("public/payments", body)).code, 403);
  assert.equal(
    (await guest.call(path, { ...body, amount: "3.501" })).code,
    400,
  );
  const creates = await Promise.all(
    Array.from({ length: 5 }, () => guest.call(path, body)),
  );
  assert.ok(creates.every((r) => r.code === 200));
  assert.equal(new Set(creates.map((r) => r.data.id)).size, 1);
  const p = creates[0]!.data,
    leg = path + "/" + p.id;
  assert.equal(
    (
      await guest.call(leg + "/approve", {
        approvalRef: p.approvalRef,
        operator: true,
      })
    ).code,
    403,
  );
  await db.pool.query(
    "UPDATE rail_console_sessions SET operator_until=now()+interval '1 hour' WHERE pair_code=$1",
    [operator.session.pairCode],
  );
  assert.equal((await operator.call(leg + "/execute", {})).code, 409);
  assert.equal(
    (await operator.call(leg + "/approve", { approvalRef: "a".repeat(64) }))
      .code,
    409,
  );
  assert.equal(
    (await operator.call(leg + "/approve", { approvalRef: p.approvalRef })).data
      .state,
    "reserved",
  );
  assert.equal((await guest.call(leg + "/execute", {})).code, 403);
  assert.equal(
    (await operator.call(leg + "/execute", {})).data.state,
    "submitted",
  );
  const results = await Promise.all(
    Array.from({ length: 6 }, () => operator.call(leg + "/reconcile", {})),
  );
  assert.ok(results.every((r) => r.data.state === "settled"));
  assert.equal(
    (await db.pool.query("SELECT count(*) FROM settlements")).rows[0].count,
    "1",
  );
  const local = (
    await guest.call("local/payments", { ...body, requestId: randomUUID() })
  ).data;
  await operator.call("local/payments/" + local.id + "/approve", {
    approvalRef: local.approvalRef,
  });
  await operator.call("local/payments/" + local.id + "/execute", {});
  const confirmed = (
    await operator.call("local/payments/" + local.id + "/reconcile", {})
  ).data;
  assert.equal(confirmed.receipt.units, "3500000");
  assert.equal(confirmed.environment, "local");
});

test("Recovery lab permits only its owner's current checkpoint and persists verified EVM evidence", async (t) => {
  const { browser } = await consoleFixture(t);
  const owner = await browser(),
    visitor = await browser();
  const created = await owner.call("lab", {});
  assert.equal(created.code, 201);
  assert.equal((await visitor.call("lab", {})).code, 409);
  async function until(test: (v: any) => boolean) {
    for (let i = 0; i < 250; i++) {
      const { data } = await owner.call("lab");
      if (test(data)) return data;
      await delay(50);
    }
    throw Error("Lab checkpoint timeout");
  }
  for (const step of ["submit", "restart", "rebroadcast", "reconcile"]) {
    const v = await until((v) => v.active?.status?.next === step);
    const body = { id: v.active.id, step };
    assert.equal((await visitor.call("lab/advance", body)).code, 403);
    assert.equal(
      (await owner.call("lab/advance", { ...body, step: "invalid" })).code,
      409,
    );
    assert.equal((await owner.call("lab/advance", body)).code, 200);
  }
  const { last } = await until((v) => !v.active && v.last);
  assert.equal(last.result.after.settlementRows, 1);
  assert.equal(last.result.transferLogs, 1);
  assert.equal(last.result.after.senderNonce, 1);
  assert.equal(last.result.after.recipientUnits, "3500000");
  const { data: p } = await visitor.call(
    "local/payments/" + last.result.request.paymentId,
  );
  assert.equal(p.archived, true);
  assert.equal(p.receipt.hash, last.result.receipt.hash);
});
