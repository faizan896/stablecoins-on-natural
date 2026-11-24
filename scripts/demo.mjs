// Only drives a loopback simulation. Re-running a fixture reuses its economic identity.
import assert from "node:assert/strict";
const base = "http://127.0.0.1:" + (process.env.PORT ?? 3971);
const health = await fetch(base + "/health").then((r) => r.json());
assert.equal(health.mode, "simulation", "Demo requires simulation mode");
const walletId = "wal_" + "1".repeat(32);
async function request(path, token, method = "GET", payload, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      authorization: "Bearer " + token,
      ...(payload ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const data = await res.json();
  assert.ok(
    res.ok,
    "Service returned " + res.status + " " + (data.error ?? ""),
  );
  return data;
}
async function create(leg, payee) {
  return request(
    "/prototype/legs",
    process.env.AGENT_TOKEN,
    "POST",
    {
      data: {
        attributes: {
          amount: 350,
          currency: "USD",
          walletId,
          counterparty: { type: "handle", value: payee },
        },
      },
    },
    {
      "idempotency-key": leg + "-create",
      "x-instance-id": "invoice-demo",
      "x-route-leg": leg,
    },
  );
}
let contractor = await create("demo-contractor-001", "@contractor-ca");
const path = "/prototype/legs/" + contractor.id;
if (contractor.state === "awaiting_authorization")
  contractor = await request(
    path + "/approve",
    process.env.OPERATOR_TOKEN,
    "POST",
    { approvalRef: contractor.approvalRef },
  );
if (["reserved", "signed"].includes(contractor.state))
  contractor = await request(
    path + "/execute",
    process.env.OPERATOR_TOKEN,
    "POST",
  );
contractor = await request(
  path + "/reconcile",
  process.env.OPERATOR_TOKEN,
  "POST",
);
const result = await request(path, process.env.AGENT_TOKEN);
assert.equal(result.state, "settled");
assert.equal(result.receipt.units, "3500000");
const domestic = await create("demo-domestic-001", "@vendor-us");
assert.equal(domestic.state, "domestic_handoff");
assert.equal(domestic.hash, null);
console.log(JSON.stringify({ contractor: result, domestic }, null, 2));
