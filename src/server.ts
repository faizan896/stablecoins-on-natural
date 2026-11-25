import { Pool } from "pg";
import { api } from "./http.js";
import { RailAdapter } from "./adapter.js";
import { Store } from "./store.js";
import { Fault, requireThat } from "./domain.js";
import { fileSigner, SepoliaChain } from "./sepolia.js";
import { SimulatedChain } from "./simulation.js";

async function start() {
  const env = process.env;
  const mode = env.RAIL_MODE ?? "simulation";
  requireThat(mode === "simulation" || mode === "testnet", "unknown_mode");
  requireThat(env.DATABASE_URL, "database_url_required");
  const pool = new Pool({
    connectionString: env.DATABASE_URL,
    max: 10,
    connectionTimeoutMillis: 5000,
  });
  // A simulated RPC must have its own connections: orchestration transactions
  // can exhaust their pool while waiting on a payment or inventory lock.
  const networkPool =
    mode === "simulation"
      ? new Pool({
          connectionString: env.DATABASE_URL,
          max: 3,
          connectionTimeoutMillis: 5000,
        })
      : undefined;
  let chain;
  if (mode === "testnet") {
    requireThat(
      env.TESTNET_AUTHORIZATION === "ALLOW_SEPOLIA_TEST_TOKENS" &&
        env.SEPOLIA_RPC_URL &&
        env.SIGNER_KEY_FILE &&
        env.CONTRACTOR_ADDRESS,
      "testnet_opt_in_required",
    );
    requireThat(!env.BIND || env.BIND === "127.0.0.1", "testnet_loopback_only");
    chain = new SepoliaChain(
      env.SEPOLIA_RPC_URL,
      await fileSigner(env.SIGNER_KEY_FILE),
      env.CONTRACTOR_ADDRESS,
      env.SEPOLIA_MAX_FEE_PER_GAS_WEI,
    );
  } else chain = new SimulatedChain(networkPool);
  const adapter = new RailAdapter(new Store(pool), chain);
  const server = api(adapter, env.AGENT_TOKEN ?? "", env.OPERATOR_TOKEN ?? "");
  await adapter.initialize();
  server.listen(Number(env.PORT ?? 3971), env.BIND ?? "127.0.0.1", () =>
    console.log("USDC leg service ready (" + mode + ")"),
  );
  const stop = () =>
    server.close(() => void Promise.all([pool.end(), networkPool?.end()]));
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
start().catch((e) => {
  console.error(e instanceof Fault ? e.code : "startup_failed");
  process.exit(1);
});
