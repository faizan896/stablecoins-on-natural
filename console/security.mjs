import { createHash, randomBytes } from "node:crypto";
export const fault = (message, status = 400) =>
  Object.assign(new Error(message), { status });
const digest = (s) => createHash("sha256").update(s).digest("hex");
export async function session(req, res, pool) {
  const token = (req.headers.cookie ?? "").match(
    /(?:^|; *)rail_session=([a-f0-9]{64})(?:;|$)/,
  )?.[1];
  let row;
  if (token)
    row = (
      await pool.query(
        "SELECT *,operator_until>now() AS operator FROM rail_console_sessions WHERE id=$1 AND expires>now()",
        [digest(token)],
      )
    ).rows[0];
  if (row) return row;
  if (req.method !== "GET")
    throw fault("Session expired. Reload the console.", 403);
  const cookie = randomBytes(32).toString("hex");
  row = (
    await pool.query(
      "INSERT INTO rail_console_sessions(id,pair_code,csrf,expires) VALUES($1,$2,$3,now()+interval '8 hours') RETURNING *",
      [
        digest(cookie),
        randomBytes(6).toString("hex"),
        randomBytes(24).toString("hex"),
      ],
    )
  ).rows[0];
  const secure =
    req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted;
  res.setHeader(
    "Set-Cookie",
    "rail_session=" +
      cookie +
      "; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800" +
      (secure ? "; Secure" : ""),
  );
  return row;
}
export function guardMutation(req, s) {
  if (
    req.headers["sec-fetch-site"] === "cross-site" ||
    req.headers["x-rail-csrf"] !== s.csrf
  )
    throw fault("Invalid browser authorization", 403);
  if (req.headers["content-type"]?.split(";")[0] !== "application/json")
    throw fault("JSON required", 415);
}
export function requireOperator(s) {
  if (!s.operator) throw fault("Pair this browser as an operator first", 403);
}
export async function payload(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw fault("Request too large", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw fault("Invalid JSON");
  }
}
