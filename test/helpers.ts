import { randomUUID, randomBytes } from "node:crypto";
import { Pool } from "pg";
import { RailAdapter } from "../src/adapter.js";
import { Store } from "../src/store.js";
import { SimulatedChain } from "../src/simulation.js";
import {
  instruction,
  walletId,
  type Transport,
  type Payee,
} from "../src/domain.js";
import { api } from "../src/http.js";
import { once } from "node:events";
import type { AddressInfo } from "node:net";

export function pay(amount = 350, value: Payee = "@contractor-ca") {
  return instruction.parse({
    data: {
      attributes: {
        amount,
        currency: "USD",
        walletId,
        counterparty: { type: "handle", value },
      },
    },
  });
}
export async function isolatedDatabase() {
  const schema = "test_" + randomUUID().replaceAll("-", "");
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error("Set DATABASE_URL to a local test database");
  const url = new URL(connectionString);
  if (!["127.0.0.1", "localhost", "db"].includes(url.hostname))
    throw new Error("Tests require a local database");
  const admin = new Pool({ connectionString });
  await admin.query("CREATE SCHEMA " + schema);
  const pool = new Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  url.searchParams.set("options", "-c search_path=" + schema);
  return {
    pool,
    connectionString: url.toString(),
    close: async () => {
      await pool.end();
      await admin.query("DROP SCHEMA " + schema + " CASCADE");
      await admin.end();
    },
  };
}
export async function fixture(chain: Transport = new SimulatedChain()) {
  const database = await isolatedDatabase();
  const adapter = new RailAdapter(new Store(database.pool), chain);
  await adapter.initialize();
  async function reserved(leg = randomUUID() as string) {
    const id = await adapter.create(pay(), leg, leg, "fixture-run");
    await adapter.approve(id, (await adapter.read(id)).approvalRef);
    return id;
  }
  return { ...database, adapter, reserved };
}
export async function httpFixture(adapter: RailAdapter) {
  const agent = randomBytes(32).toString("hex"),
    operator = randomBytes(32).toString("hex");
  const server = api(adapter, agent, operator);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  async function call(
    path: string,
    method: string,
    auth: string,
    payload?: unknown,
    headers: Record<string, string> = {},
  ) {
    const res = await fetch(base + path, {
      method,
      headers: {
        authorization: "Bearer " + auth,
        "content-type": "application/json",
        ...headers,
      },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
    return { status: res.status, data: await res.json() };
  }
  return {
    agent,
    operator,
    call,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      ),
  };
}
