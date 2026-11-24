import { keccak256, toHex, type Hex } from "viem";
import type { Pool } from "pg";
import {
  simSender,
  simRecipient,
  type Terms,
  type Transport,
  type Observation,
  type Signed,
} from "./domain.js";

type Transfer = { sender: string; recipient: string; units: string };
export class SimulatedChain implements Transport {
  readonly mode = "simulation";
  readonly source = simSender;
  readonly destination = simRecipient;
  private readonly transfers = new Map<Hex, Transfer>();
  constructor(private readonly database?: Pool) {}
  async quote() {
    const used = this.database
      ? BigInt(
          (
            await this.database.query(
              "SELECT COALESCE(SUM(units),0) used FROM simulated_transfers",
            )
          ).rows[0].used,
        )
      : [...this.transfers.values()].reduce(
          (sum, event) => sum + BigInt(event.units),
          0n,
        );
    return {
      liquidity: String(100000000n - used),
      estimatedFeeWei: "0",
      feeCapWei: "0",
    };
  }
  async prepare(terms: Terms, leg: string) {
    const raw = toHex(JSON.stringify({ leg, ...terms }));
    return { raw, hash: keccak256(raw), nonce: 0 };
  }
  async broadcast(raw: Hex) {
    const hash = keccak256(raw);
    const record = JSON.parse(Buffer.from(raw.slice(2), "hex").toString());
    const transfer = {
      sender: record.source,
      recipient: record.destination,
      units: record.units,
    };
    if (this.database)
      await this.database.query(
        "INSERT INTO simulated_transfers(hash,sender,recipient,units) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
        [hash, transfer.sender, transfer.recipient, transfer.units],
      );
    else this.transfers.set(hash, transfer);
    return hash;
  }
  async observe(tx: Signed, terms: Terms): Promise<Observation> {
    const record: Transfer | undefined = this.database
      ? (
          await this.database.query(
            "SELECT sender,recipient,units FROM simulated_transfers WHERE hash=$1",
            [tx.hash],
          )
        ).rows[0]
      : this.transfers.get(tx.hash);
    if (!record) return { kind: "pending", reason: "receipt_missing" };
    if (
      tx.hash !== keccak256(tx.raw) ||
      record.units !== terms.units ||
      record.recipient !== terms.destination ||
      record.sender !== terms.source
    )
      return { kind: "break", reason: "simulated_event_mismatch" };
    return {
      kind: "verified",
      block: "100",
      blockHash: keccak256(toHex("simulated-block")),
      logIndex: 0,
      feeWei: "0",
    };
  }
}
