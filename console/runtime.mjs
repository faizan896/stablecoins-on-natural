import { Pool } from "pg";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { toHex } from "viem";
import { startAnvil } from "../dist/test/anvil.js";
import { isolatedDatabase } from "../dist/test/helpers.js";
import { RailAdapter } from "../dist/src/adapter.js";
import { Store } from "../dist/src/store.js";
import { SepoliaChain } from "../dist/src/sepolia.js";
import { api } from "../dist/src/http.js";
import {
  simRecipient,
  agentId,
  walletId,
  mcpToCents,
} from "../dist/src/domain.js";
import { fault } from "./security.mjs";

export async function openLocal(cleanups) {
  const node = await startAnvil({ after: (fn) => cleanups.push(fn) });
  const db = await isolatedDatabase();
  cleanups.push(db.close);
  const account = privateKeyToAccount(generatePrivateKey());
  await node.storage(node.slot(1n), 6n);
  await node.storage(node.balanceSlot(account.address), 100_000_000n);
  await node.rpc("anvil_setBalance", [account.address, toHex(10n ** 18n)]);
  const transport = new SepoliaChain(
    node.url,
    { address: account.address, sign: (tx) => account.signTransaction(tx) },
    simRecipient,
  );
  const adapter = new RailAdapter(new Store(db.pool), transport);
  await adapter.initialize();
  const agent = randomBytes(32).toString("hex"),
    operator = randomBytes(32).toString("hex");
  const server = api(adapter, agent, operator);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(() => new Promise((done) => server.close(done)));
  return {
    url: "http://127.0.0.1:" + server.address().port,
    agent,
    operator,
    pool: db.pool,
    node,
    mode: "testnet",
  };
}

export function paymentBody(b) {
  if (
    b.agent !== agentId ||
    !["@contractor-ca", "@vendor-us", "@unverified"].includes(b.beneficiary)
  )
    throw fault("Unknown fixture identity");
  if (typeof b.amount !== "string" || !/^\d{1,4}\.\d{2}$/.test(b.amount))
    throw fault("Enter USD with two decimal places");
  const cents = mcpToCents(b.amount, "USD");
  if (cents > 1000n) throw fault("Fixture maximum is $10.00");
  return {
    data: {
      attributes: {
        walletId,
        currency: "USD",
        amount: Number(cents),
        counterparty: { type: "handle", value: b.beneficiary },
      },
    },
  };
}
export async function upstream(
  rail,
  path,
  method = "GET",
  role = "agent",
  body,
  extra = {},
) {
  // The console can delegate only to the expected mode on a server-selected port.
  const options = { signal: AbortSignal.timeout(15000), redirect: "error" };
  const status = await fetch(rail.url + "/health", options);
  if (!status.ok || (await status.json()).mode !== rail.mode)
    throw fault("Backend environment mismatch", 503);
  const response = await fetch(rail.url + path, {
    ...options,
    method,
    headers: {
      authorization: "Bearer " + rail[role],
      "content-type": "application/json",
      ...(rail.mode === "testnet" ? { "x-rail-mode": "testnet" } : {}),
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok)
    throw fault(data.error ?? "Rail command failed", response.status);
  return data;
}
export function simulation(pool) {
  return {
    url: "http://127.0.0.1:" + Number(process.env.SIM_API_PORT ?? 3971),
    agent: process.env.AGENT_TOKEN,
    operator: process.env.OPERATOR_TOKEN,
    pool,
    mode: "simulation",
  };
}
export const createPool = () =>
  new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 4000,
  });
