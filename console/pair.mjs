import { Pool } from "pg";
const code = process.argv[2] ?? "";
if (!/^[a-f0-9]{12}$/.test(code))
  throw Error("Use the pairing code shown in the browser.");
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const result = await pool.query(
    "UPDATE rail_console_sessions SET operator_until=now()+interval '2 hours' WHERE pair_code=$1 AND expires>now()",
    [code],
  );
  if (result.rowCount !== 1) throw Error("Pairing code expired or unknown.");
  console.log("Paired this browser as a fixture operator for two hours.");
} finally {
  await pool.end();
}
