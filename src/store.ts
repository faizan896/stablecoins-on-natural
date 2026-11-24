import { readFile } from "node:fs/promises";
import { Pool, type PoolClient } from "pg";
import type { Hex } from "viem";
import { requireThat, type Payee, type Quote } from "./domain.js";

export type State =
  | "created"
  | "validating"
  | "awaiting_authorization"
  | "approved"
  | "reserved"
  | "signed"
  | "submitted"
  | "pending_confirmation"
  | "requires_reconciliation"
  | "settled"
  | "failed"
  | "cancelled"
  | "domestic_handoff";
export interface Payment {
  id: string;
  leg: string;
  retry_key: string;
  fingerprint: string;
  agent: string;
  instance: string;
  wallet: string;
  payee: Payee;
  cents: string;
  state: State;
  quote: Quote;
  held: boolean;
  consumed: boolean;
  raw_tx: Hex | null;
  hash: Hex | null;
  nonce: string | null;
  reason: string | null;
  created_at: Date;
}
export class Store {
  constructor(readonly pool: Pool) {}
  async transaction<T>(fn: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      const result = await fn(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }
  async migrate(binding: string) {
    const sql = await readFile("sql/001_rail.sql", "utf8");
    await this.transaction(async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(9300124)");
      await db.query(sql);
      await db.query(
        "INSERT INTO rail_context(binding) VALUES ($1) ON CONFLICT DO NOTHING",
        [binding],
      );
      const { rows } = await db.query("SELECT binding FROM rail_context");
      requireThat(
        rows[0].binding === binding,
        "database_bound_to_another_rail",
      );
    });
  }
  async locked(db: PoolClient, id: string) {
    const { rows } = await db.query<Payment>(
      "SELECT * FROM payments WHERE id=$1 FOR UPDATE",
      [id],
    );
    requireThat(rows[0], "payment_unknown", 404);
    return rows[0];
  }
  async transition(
    db: PoolClient,
    p: Payment,
    next: State,
    reason: string | null = null,
  ) {
    if (p.state === next && p.reason === reason) return;
    await db.query("UPDATE payments SET state=$2,reason=$3 WHERE id=$1", [
      p.id,
      next,
      reason,
    ]);
    await db.query(
      "INSERT INTO events(payment_id,state,reason) VALUES ($1,$2,$3)",
      [p.id, next, reason],
    );
    p.state = next;
    p.reason = reason;
  }
  async view(id: string) {
    // A single MVCC snapshot also covers the last event and the receipt.
    const { rows } = await this.pool.query(
      `SELECT id,leg,retry_key AS "idempotencyKey",agent,instance,wallet,payee,cents,state,reason,
      quote,hash,held,consumed,created_at AS "createdAt",
      (SELECT jsonb_agg(jsonb_build_object('state',state,'reason',reason,'at',at) ORDER BY seq) FROM events WHERE payment_id=p.id) AS trace,
      (SELECT jsonb_build_object('hash',hash,'block',block_number::text,'blockHash',block_hash,'logIndex',log_index,'units',units::text,'feeWei',fee_wei::text,'recordedAt',recorded_at)
       FROM settlements WHERE payment_id=p.id) AS receipt
      FROM payments p WHERE id=$1`,
      [id],
    );
    requireThat(rows[0], "payment_unknown", 404);
    return rows[0];
  }
}
