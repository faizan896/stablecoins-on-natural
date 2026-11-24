# Recovery and settlement

## Durable boundaries

| States | Money effect | Recovery |
|---|---|---|
| created → validating → awaiting_authorization | Trace and expiring quote only | Approve quoted terms or cancel. Domestic handoff and policy failure are terminal for this leg. |
| approved → reserved | One local hold under the inventory lock | Recheck approval terms and policy at signing. A preflight failure can be retried before expiry. Cancellation releases the hold. |
| signed | Immutable signed bytes, hash and nonce committed before external I/O | First broadcast may or may not have happened. Inspect the hash. Repeat only the identical bytes. Cancellation is now blocked. |
| submitted → pending_confirmation | Hold stays locked while a receipt is missing or not yet finalized | Poll reconcile. A delayed/missing receipt alone cannot release principal. The simulator can settle on the first poll. |
| requires_reconciliation | Ambiguous submission, RPC outage, missing event, spent nonce, mismatch or later audit break | Keep prior hold or consumption. Inspect trusted RPC and provider records. Reconcile again after recovery. Never construct a second payment for an unknown outcome. |
| settled | Canonical finalized successful receipt with exactly one matching token Transfer. One local settlement row consumes the hold. | Re-audit against saved evidence. A later break marks the leg for review and retains its posting. No automatic re-credit, debit or reversal. |
| failed / cancelled | Finalized EVM revert releases principal; pre-sign cancellation releases the local hold | Gas spent on a revert is a separate treasury cost. A new business payment requires a new decision. |

## Failure cases and operator actions

* **Duplicates and concurrency.** Unique leg, request key, hash and settlement coordinates plus row/advisory locks serialize create/replay, reserve, sign and post. Same key with changed intent is rejected. Reconciliation and posting share a transaction. A new leg ID and new key denote a *new* instruction; Natural must guarantee one economic ID per intended leg.
* **Timeout or process death.** Restart with the same DB, network and exclusive signer. Read the leg by ID. A signed or uncertain leg may already be onchain. Reconcile first, then explicitly rebroadcast the saved payload if appropriate. The hash and nonce cannot change. A new fee quote or fee bump after signing is unsupported.
* **Congestion, replacement and reorg.** Pending receipts wait indefinitely without consuming a hold. A finalized nonce higher than the signed nonce without its receipt raises a break. A noncanonical block hash, wrong/absent/multiple transfer events, wrong source, destination or units also raises a break. The RPC must serve finalized blocks. Unsupported finality or RPC failure keeps the leg unresolved.
* **Custody and policy issues.** Wrong chain, invalid beneficiary, unsupported asset, wrong decimals, insufficient token or gas, simulated contract restriction or signing denial stop preparation. Only the pinned contract can be called. A fee rise beyond the approved cap requires fresh authorization. Before signing, cancel the unused leg and obtain a fresh quote with a new leg identity. After signing, never use this procedure.
* **Partial execution.** One ERC-20 transfer is atomic. No swaps, bridging, batched delivery, customer credit, downstream cash-out or fiat-side compensation are implemented. Observing an unexpected receipt never causes a make-up payment.
* **Callbacks.** Duplicate, reordered or malicious webhook deliveries have no ingest route. Polling is authoritative. Future inbox consumers must authenticate raw payloads, validate the expected provider/account, persist unique event IDs and reconcile against authoritative reads before posting.
* **Ledger or provider breaks.** The rail compares principal against the stored quote, expected transfer, receipt and previously posted coordinates. A posting collision or principal mismatch becomes a review case. With no provider statement feed this checks outbound token delivery only. Full reconciliation needs independent reverse completeness checks for unexpected wallet activity, fees, custody balances and provider statements. Model statement line IDs, asset, chain, tx hash or batch ID, principal, fee and cutoff date. Match in both directions, reconcile batch totals to custody balances and send exceptions to an owner.
* **Storage loss.** A fresh database cannot prove a leg was never sent. Stop execution after any suspected data loss or signer reuse. Restore and reconcile historical signed hashes, nonces and custody activity before resuming. This prototype does not automate disaster recovery.

## Inspect a break

GET the local leg and retain its leg ID, hash, nonce from the operator database, source, destination, contract and units. Compare the receipt to the canonical block at its height and the finalized head. Inspect the contract logs and any provider statement independently. Use reconcile to repeat observation. In the absence of a conclusive result, leave the reservation locked. Same-byte rebroadcast can reintroduce an otherwise dropped signed transaction. A finalized transfer cannot be recalled; a refund is a separate authorized payment.

The agent's outcome describes delivery of tokens to an address. Control of the beneficiary key, availability at a custodian, fiat withdrawal and Natural wallet balances each require separate evidence.
