import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, extname, basename, join } from "node:path";
import { homedir } from "node:os";
import { parseEnv } from "node:util";
import { Pool } from "pg";
import {
  session,
  guardMutation,
  requireOperator,
  payload,
  fault,
} from "./security.mjs";
import {
  createPool,
  openLocal,
  simulation,
  upstream,
  paymentBody,
} from "./runtime.mjs";
import { RecoveryLab } from "./lab.mjs";
import { agentId } from "../dist/src/domain.js";
const pool = createPool(),
  cleanups = [];
await pool.query(`CREATE TABLE IF NOT EXISTS rail_console_sessions(id text primary key,pair_code text unique not null,csrf text not null,expires timestamptz not null,operator_until timestamptz);
 CREATE TABLE IF NOT EXISTS rail_console_runs(id uuid primary key,started_at timestamptz not null,result jsonb);
 CREATE TABLE IF NOT EXISTS rail_console_archive(id uuid primary key, data jsonb not null);
 DELETE FROM rail_console_sessions WHERE expires<now()`);
const rails = {
  simulation: simulation(pool),
  local: await openLocal(cleanups),
};
const localPublic =
  process.env.CONSOLE_PUBLIC_LOCAL === "YES" &&
  process.env.CONSOLE_PUBLIC_CONFIG;
if (localPublic) {
  const configFile = process.env.CONSOLE_PUBLIC_CONFIG;
  if ((await stat(configFile)).mode & 0o077)
    throw Error("Private configuration must be owner-only");
  const env = parseEnv(await readFile(configFile, "utf8"));
  if (
    env.RAIL_MODE !== "testnet" ||
    env.TESTNET_AUTHORIZATION !== "ALLOW_SEPOLIA_TEST_TOKENS" ||
    env.BIND !== "127.0.0.1"
  )
    throw Error("Public testnet config rejected");
  const db = new Pool({ connectionString: env.DATABASE_URL });
  cleanups.push(() => db.end());
  rails.public = {
    url: "http://127.0.0.1:" + Number(env.PORT),
    mode: "testnet",
    agent: env.AGENT_TOKEN,
    operator: env.OPERATOR_TOKEN,
    pool: db,
  };
}
const lab = new RecoveryLab(pool);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const stage = process.env.CONSOLE_PORT ?? 3980;
const mime = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
};
const publicFunding = async () =>
  JSON.parse(
    await readFile(
      join(homedir(), ".local/share/natural-rail-sepolia/funding.json"),
      "utf8",
    ).catch(() => readFile("evidence/sepolia-funding.json", "utf8")),
  );
async function publishedPayment() {
  try {
    const { payment } = JSON.parse(
      await readFile("evidence/sepolia-settlement.json", "utf8"),
    );
    return {
      ...payment,
      environment: "public",
      archived: true,
      route: payment.quote.rail,
    };
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
function localHost(req) {
  return (
    /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? "") &&
    !req.headers["x-forwarded-host"] &&
    !req.headers["x-forwarded-for"]
  );
}
async function health(rail) {
  try {
    return (
      (
        await (
          await fetch(rail.url + "/health", {
            signal: AbortSignal.timeout(2000),
          })
        ).json()
      ).mode === rail.mode
    );
  } catch {
    return false;
  }
}
async function list(environment, rail) {
  const { rows } = await rail.pool.query(
    `SELECT id,leg,payee,cents::text,state,hash,quote->>'rail' AS route,created_at AS "createdAt" FROM payments ORDER BY created_at DESC`,
  );
  return rows.map((p) => ({ ...p, environment }));
}
function evidencePayment(e, id, startedAt) {
  const q = e.quote,
    a = e.request.body.data.attributes;
  return {
    id: e.request.paymentId,
    leg: e.request.headers["x-route-leg"],
    idempotencyKey: e.request.headers["idempotency-key"],
    agent: agentId,
    instance: e.request.headers["x-instance-id"],
    wallet: a.walletId,
    payee: a.counterparty.value,
    cents: String(a.amount),
    createdAt: startedAt,
    state: e.trace.at(-1).state,
    route: q.rail,
    quote: q,
    hash: e.receipt.hash,
    receipt: e.receipt,
    trace: e.trace,
    outcome: e.outcome,
    held: false,
    consumed: true,
    environment: "local",
    archived: true,
    runId: id,
    evidence: e,
  };
}
async function archive(payment, environment) {
  if (environment === "local")
    await pool.query(
      `INSERT INTO rail_console_archive(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data WHERE jsonb_array_length(rail_console_archive.data->'trace')<=jsonb_array_length(EXCLUDED.data->'trace')`,
      [payment.id, payment],
    );
}
async function summaries(req) {
  const rows = await list("simulation", rails.simulation);
  rows.push(...(await list("local", rails.local)));
  if (rails.public && localHost(req))
    rows.push(...(await list("public", rails.public)));
  const live = new Set(rows.map((p) => p.id));
  const published = await publishedPayment();
  if (published && !live.has(published.id)) rows.push(published);
  const archived = await pool.query("SELECT data FROM rail_console_archive");
  for (const { data: p } of archived.rows)
    if (!live.has(p.id))
      rows.push({
        ...p,
        environment: "local",
        archived: true,
        route: p.quote.rail,
      });
  const completed = await pool.query(
    "SELECT id,started_at,result FROM rail_console_runs WHERE result IS NOT NULL",
  );
  for (const run of completed.rows)
    rows.push(evidencePayment(run.result, run.id, run.started_at));
  return rows
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(
      ({
        id,
        leg,
        payee,
        cents,
        state,
        hash,
        route,
        createdAt,
        environment,
        archived,
      }) => ({
        id,
        leg,
        payee,
        cents,
        state,
        hash,
        route,
        createdAt,
        environment,
        archived,
      }),
    );
}
const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'",
  );
  const json = (code, data) => {
    res.writeHead(code, {
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  try {
    const path = new URL(req.url, "http://localhost").pathname;
    if (!path.startsWith("/api/")) {
      if (
        req.method !== "GET" ||
        !(path === "/" || /^\/[a-zA-Z0-9_.-]+\.(js|css|woff2)$/.test(path))
      )
        throw fault("Unknown route", 404);
      const file = path === "/" ? "index.html" : basename(path);
      const bytes = await readFile(resolve("dist/web", file)).catch(() => {
        throw fault("Missing asset", 404);
      });
      res.writeHead(200, { "content-type": mime[extname(file)] });
      return res.end(bytes);
    }
    const s = await session(req, res, pool);
    if (req.method === "POST") guardMutation(req, s);
    if (req.method === "GET" && path === "/api/overview") {
      const payments = await summaries(req);
      return json(200, {
        agent: agentId,
        operator: !!s.operator,
        pairCode: s.pair_code,
        csrf: s.csrf,
        payments,
        services: {
          simulation: await health(rails.simulation),
          local: await health(rails.local),
          postgres: true,
          public:
            !!rails.public && localHost(req) && (await health(rails.public)),
        },
        funding: await publicFunding(),
        at: new Date().toISOString(),
      });
    }
    if (path === "/api/lab" && req.method === "GET")
      return json(200, await lab.view(s.id));
    if (path === "/api/lab" && req.method === "POST") {
      await payload(req);
      return json(201, await lab.start(s.id));
    }
    if (path === "/api/lab/advance" && req.method === "POST") {
      const b = await payload(req);
      await lab.advance(s.id, b.id, b.step);
      return json(200, { accepted: true });
    }
    const m = path.match(
      /^\/api\/(simulation|local|public)\/payments(?:\/([0-9a-f-]{36})(?:\/(approve|execute|reconcile|cancel))?)?$/,
    );
    if (!m) throw fault("Unknown route", 404);
    const [, env, id, cmd] = m,
      rail = rails[env];
    if (!rail || (env === "public" && !localHost(req))) {
      if (env === "public" && req.method === "GET" && id && !cmd) {
        const published = await publishedPayment();
        if (published?.id === id) return json(200, published);
      }
      throw fault("Public execution is disabled on this console", 403);
    }
    if (id && !uuid.test(id)) throw fault("Invalid payment ID");
    const endpoint = "/prototype/legs" + (id ? "/" + id : "");
    if (req.method === "GET" && id && !cmd) {
      if (env === "local") {
        const run = await pool.query(
          "SELECT * FROM rail_console_runs WHERE result->'request'->>'paymentId'=$1",
          [id],
        );
        if (run.rows[0])
          return json(
            200,
            evidencePayment(
              run.rows[0].result,
              run.rows[0].id,
              run.rows[0].started_at,
            ),
          );
      }
      try {
        return json(200, {
          ...(await upstream(rail, endpoint)),
          environment: env,
        });
      } catch (e) {
        if (env !== "local" || e.status !== 404) throw e;
        const { rows } = await pool.query(
          "SELECT data FROM rail_console_archive WHERE id=$1",
          [id],
        );
        if (!rows[0]) throw e;
        return json(200, { ...rows[0].data, environment: env, archived: true });
      }
    }
    if (req.method !== "POST") throw fault("Unknown route", 404);
    const b = await payload(req);
    let p;
    if (!id) {
      if (!uuid.test(b.requestId))
        throw fault("A stable request ID is required");
      const leg = "console-" + b.requestId;
      p = await upstream(rail, endpoint, "POST", "agent", paymentBody(b), {
        "x-route-leg": leg,
        "idempotency-key": leg,
        "x-instance-id": "browser-" + b.requestId,
      });
    } else if (cmd) {
      requireOperator(s);
      if (cmd === "reconcile" && env === "local")
        await rail.node.rpc("anvil_mine", ["0x50"]);
      p = await upstream(
        rail,
        endpoint + "/" + cmd,
        "POST",
        "operator",
        cmd === "approve" ? { approvalRef: b.approvalRef } : undefined,
      );
    } else throw fault("Unknown route", 404);
    await archive(p, env);
    return json(200, { ...p, environment: env });
  } catch (e) {
    json(e.status ?? 503, {
      error: e.status ? e.message : "Service unavailable",
    });
  }
});
server.listen(Number(stage), "127.0.0.1", () =>
  console.log("Rail Console ready on port " + stage),
);
async function shutdown() {
  server.close();
  lab.close();
  for (const close of cleanups.reverse()) await close();
  await pool.end();
  process.exit(0);
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
