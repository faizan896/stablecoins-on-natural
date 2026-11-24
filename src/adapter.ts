import { createHash, randomUUID } from "node:crypto";
import { keccak256 } from "viem";
import {
  Fault,
  agentId,
  chainId,
  token,
  fixturePolicy,
  inventory,
  requireThat,
  route,
  termsOf,
  type Compliance,
  type Instruction,
  type Signed,
  type Transport,
} from "./domain.js";
import { Store, type Payment } from "./store.js";

const digest = (...values: unknown[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
function approvalRef(
  p: Pick<Payment, "id" | "cents" | "quote" | "wallet" | "payee">,
) {
  const q = p.quote;
  return digest(
    p.id,
    p.cents,
    p.wallet,
    p.payee,
    q.rail,
    q.source,
    q.destination,
    q.units,
    q.asset,
    q.network,
    q.feeCapWei,
    q.expiresAt,
  );
}
function signed(p: Payment): Signed {
  requireThat(
    p.raw_tx && p.hash && p.nonce !== null && keccak256(p.raw_tx) === p.hash,
    "invalid_durable_intent",
  );
  return { raw: p.raw_tx, hash: p.hash, nonce: Number(p.nonce) };
}
function hasReconciliationBreak(p: Payment) {
  return (
    p.state === "requires_reconciliation" &&
    p.reason !== "submission_unknown" &&
    p.reason !== "observation_unavailable"
  );
}
export interface AuthorizedLegPort {
  create(
    body: Instruction,
    leg: string,
    key: string,
    instance: string,
  ): Promise<string>;
  approve(id: string, reference: string): Promise<void>;
  execute(id: string): Promise<void>;
  reconcile(id: string): Promise<void>;
}
export class RailAdapter implements AuthorizedLegPort {
  constructor(
    readonly store: Store,
    readonly chain: Transport,
    private readonly policy: Compliance = fixturePolicy,
  ) {}
  initialize() {
    return this.store.migrate(
      digest(
        "rail-v1",
        this.chain.mode,
        this.chain.source,
        this.chain.destination,
      ),
    );
  }
  async create(body: Instruction, leg: string, key: string, instance: string) {
    const { walletId, counterparty, amount, currency } = body.data.attributes;
    const fingerprint = digest(
      agentId,
      instance,
      leg,
      walletId,
      currency,
      amount,
      counterparty.value,
    );
    return this.store.transaction(async (db) => {
      // Serialize create/replay decisions in this small single-tenant prototype.
      await db.query("SELECT pg_advisory_xact_lock(9300125)");
      const { rows } = await db.query<Payment>(
        "SELECT * FROM payments WHERE retry_key=$1 OR leg=$2",
        [key, leg],
      );
      if (rows[0]) {
        requireThat(
          rows.length === 1 &&
            rows[0].fingerprint === fingerprint &&
            rows[0].retry_key === key,
          "idempotency_conflict",
        );
        return rows[0].id;
      }
      const q = await route(
        this.chain,
        this.policy,
        counterparty.value,
        BigInt(amount),
      );
      const id = randomUUID();
      await db.query(
        `INSERT INTO payments(id,leg,retry_key,fingerprint,agent,instance,wallet,payee,cents,state,quote)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'created',$10)`,
        [
          id,
          leg,
          key,
          fingerprint,
          agentId,
          instance,
          walletId,
          counterparty.value,
          amount,
          q,
        ],
      );
      const p = await this.store.locked(db, id);
      await db.query(
        "INSERT INTO events(payment_id,state) VALUES ($1,'created')",
        [id],
      );
      await this.store.transition(db, p, "validating");
      const next =
        q.rail === "usdc"
          ? "awaiting_authorization"
          : q.rail === "domestic_bank"
            ? "domestic_handoff"
            : "failed";
      await this.store.transition(db, p, next, q.reason);
      return id;
    });
  }
  private checkTerms(p: Payment) {
    requireThat(Date.parse(p.quote.expiresAt) > Date.now(), "quote_expired");
    requireThat(
      this.policy.assess(p.payee, BigInt(p.cents)).eligible,
      "policy_denied",
    );
    requireThat(
      p.quote.source === this.chain.source &&
        p.quote.destination === this.chain.destination &&
        p.quote.units === String(BigInt(p.cents) * 10000n),
      "bound_terms_mismatch",
    );
  }
  async approve(id: string, reference: string) {
    await this.store.transaction(async (db) => {
      const p = await this.store.locked(db, id);
      requireThat(approvalRef(p) === reference, "stale_or_wrong_approval");
      if (p.state === "reserved") return;
      requireThat(
        p.state === "awaiting_authorization",
        "not_awaiting_approval",
      );
      this.checkTerms(p);
      await db.query("SELECT pg_advisory_xact_lock(9300126)");
      const { rows } = await db.query(
        "SELECT COALESCE(SUM(cents),0) used FROM payments WHERE held OR consumed",
      );
      requireThat(
        BigInt(rows[0].used) + BigInt(p.cents) <= inventory,
        "payer_inventory_exhausted",
      );
      await this.store.transition(
        db,
        p,
        "approved",
        "operator_approved_quoted_terms",
      );
      await db.query("UPDATE payments SET held=true WHERE id=$1", [id]);
      await this.store.transition(db, p, "reserved");
    });
  }
  async cancel(id: string) {
    await this.store.transaction(async (db) => {
      const p = await this.store.locked(db, id);
      if (p.state === "cancelled") return;
      requireThat(
        !p.hash && ["awaiting_authorization", "reserved"].includes(p.state),
        "past_cancellation_boundary",
      );
      await db.query("UPDATE payments SET held=false WHERE id=$1", [id]);
      await this.store.transition(
        db,
        p,
        "cancelled",
        "released_before_signing",
      );
    });
  }
  async execute(id: string) {
    const tx = await this.store.transaction(async (db) => {
      const p = await this.store.locked(db, id);
      if (["submitted", "pending_confirmation", "settled"].includes(p.state))
        return null;
      // After an uncertain submission only explicit rebroadcast of the durable bytes is allowed.
      requireThat(
        p.state === "reserved" || p.state === "signed",
        "execution_not_allowed",
      );
      if (p.state === "signed") return signed(p);
      this.checkTerms(p);
      requireThat(p.held, "missing_reservation");
      await db.query("SELECT pg_advisory_xact_lock(9300127)");
      const unresolved = await db.query(
        "SELECT 1 FROM payments WHERE hash IS NOT NULL AND state NOT IN ('settled','failed') LIMIT 1",
      );
      requireThat(!unresolved.rowCount, "signer_has_unresolved_leg");
      let prepared: Signed;
      try {
        prepared = await this.chain.prepare(termsOf(p.quote), p.leg);
      } catch (error) {
        const fault =
          error instanceof Fault
            ? error
            : new Fault("signing_or_preflight_unavailable", 503);
        await this.store.transition(db, p, "reserved", fault.code);
        return fault;
      }
      requireThat(
        keccak256(prepared.raw) === prepared.hash,
        "invalid_signed_hash",
      );
      // A slow external signer cannot extend a quote's validity.
      this.checkTerms(p);
      await db.query(
        "UPDATE payments SET raw_tx=$2,hash=$3,nonce=$4 WHERE id=$1",
        [id, prepared.raw, prepared.hash, prepared.nonce],
      );
      await this.store.transition(db, p, "signed", "intent_persisted");
      return prepared;
    });
    if (tx instanceof Fault) throw tx;
    if (tx) await this.submit(id, tx);
  }
  async rebroadcast(id: string) {
    const tx = await this.store.transaction(async (db) => {
      const p = await this.store.locked(db, id);
      requireThat(!hasReconciliationBreak(p), "retry_not_allowed");
      requireThat(
        p.quote.units === String(BigInt(p.cents) * 10000n),
        "principal_mismatch",
      );
      requireThat(
        !p.consumed &&
          p.held &&
          [
            "signed",
            "submitted",
            "pending_confirmation",
            "requires_reconciliation",
          ].includes(p.state),
        "retry_not_allowed",
      );
      return signed(p);
    });
    await this.submit(id, tx);
  }
  private async submit(id: string, tx: Signed) {
    let accepted = false;
    try {
      accepted = (await this.chain.broadcast(tx.raw)) === tx.hash;
    } catch {
      /* outcome unknown */
    }
    await this.store.transaction(async (db) => {
      const p = await this.store.locked(db, id);
      // A broadcast response can resolve submission uncertainty. Once a receipt
      // observation takes ownership of the state, only reconciliation may advance it.
      const awaitingAck =
        p.state === "signed" ||
        (p.state === "requires_reconciliation" &&
          p.reason === "submission_unknown");
      if (!awaitingAck || p.hash !== tx.hash || p.consumed || !p.held) return;
      await this.store.transition(
        db,
        p,
        accepted ? "submitted" : "requires_reconciliation",
        accepted ? null : "submission_unknown",
      );
    });
  }
  async reconcile(id: string) {
    await this.store.transaction(async (db) => {
      const p = await this.store.locked(db, id);
      requireThat(p.hash && (p.held || p.consumed), "no_submitted_principal");
      if (p.quote.units !== String(BigInt(p.cents) * 10000n)) {
        await this.store.transition(
          db,
          p,
          "requires_reconciliation",
          "principal_mismatch",
        );
        return;
      }
      const tx = signed(p);
      let observed;
      try {
        observed = await this.chain.observe(tx, termsOf(p.quote));
      } catch {
        observed = {
          kind: "break",
          reason: "observation_unavailable",
        } as const;
      }
      if (p.consumed) {
        const { rows } = await db.query(
          "SELECT * FROM settlements WHERE payment_id=$1",
          [id],
        );
        const saved = rows[0];
        const agrees =
          observed.kind === "verified" &&
          saved?.block_hash === observed.blockHash &&
          saved.hash === tx.hash &&
          saved.block_number === observed.block &&
          saved.log_index === observed.logIndex &&
          saved.units === p.quote.units &&
          saved.fee_wei === observed.feeWei;
        await this.store.transition(
          db,
          p,
          agrees ? "settled" : "requires_reconciliation",
          agrees ? null : "posted_evidence_requires_review",
        );
        return;
      }
      // Missing evidence cannot resolve a previously observed mismatch or
      // reopen the same-byte rebroadcast gate. Keep the original break visible.
      if (
        hasReconciliationBreak(p) &&
        (observed.kind === "pending" ||
          (observed.kind === "break" &&
            observed.reason === "observation_unavailable"))
      )
        return;
      if (observed.kind === "pending") {
        await this.store.transition(
          db,
          p,
          "pending_confirmation",
          observed.reason,
        );
        return;
      }
      if (observed.kind === "break") {
        await this.store.transition(
          db,
          p,
          "requires_reconciliation",
          observed.reason,
        );
        return;
      }
      if (observed.kind === "reverted") {
        await db.query("UPDATE payments SET held=false WHERE id=$1", [id]);
        await this.store.transition(
          db,
          p,
          "failed",
          "finalized_revert_block_" + observed.block,
        );
        return;
      }
      requireThat(p.held, "reservation_mismatch");
      const posted = await db.query(
        `INSERT INTO settlements(payment_id,hash,log_index,block_number,block_hash,units,fee_wei)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [
          id,
          tx.hash,
          observed.logIndex,
          observed.block,
          observed.blockHash,
          p.quote.units,
          observed.feeWei,
        ],
      );
      if (!posted.rowCount) {
        await this.store.transition(
          db,
          p,
          "requires_reconciliation",
          "settlement_evidence_already_posted",
        );
        return;
      }
      await db.query(
        "UPDATE payments SET held=false,consumed=true WHERE id=$1",
        [id],
      );
      await this.store.transition(db, p, "settled");
    });
  }
  async read(id: string) {
    const p = await this.store.view(id);
    const outcome: Record<string, string> = {
      awaiting_authorization: "Approval required",
      domestic_handoff: "Use a domestic bank payment",
      failed: "Payment failed",
      settled: "Contractor token payment confirmed",
      cancelled: "Payment cancelled",
      requires_reconciliation: "Payment under review",
    };
    return {
      ...p,
      receipt: p.receipt
        ? {
            ...p.receipt,
            asset: p.quote.asset,
            network: p.quote.network,
            chainId: this.chain.mode === "testnet" ? chainId : null,
            tokenContract: this.chain.mode === "testnet" ? token : null,
            source: p.quote.source,
            destination: p.quote.destination,
          }
        : null,
      mode: this.chain.mode,
      approvalRef: approvalRef(p),
      outcome: outcome[p.state] ?? "Payment in progress",
      spendableBalance: "not_assessed",
      naturalProcessing: false,
    };
  }
}
