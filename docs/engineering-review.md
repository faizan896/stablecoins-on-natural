# Engineering review of the USDC settlement leg

**Verdict.** The revised adapter recovered one mined contractor payment after losing its provider acknowledgement and restarting. The tested retries produced one ERC-20 transfer and one local settlement posting. This supports an engineering comparison with Natural's existing rail. Production rollout still depends on custody, ledger and compliance integration.

## Executed

The original revision `1428aae` passed its 12 tests. The revised code `daad7a3` passed 15/15 with zero skips on Node 22.23.5 and PostgreSQL 17.12. Both runs started with fresh checkouts, npm installs, generated credentials and new database volumes. The final Compose image built without layer cache. Both services passed their health checks. Repeating the two-scenario simulation returned byte-identical responses. Review runs used loopback ports 3972 and 55440 alongside the original service. [Suite output](../evidence/tests.tap) · [Simulation output](../evidence/demo.json)

Eight concurrent HTTP creates with the same identifiers returned one payment ID. The fixture router selected USDC for a Canadian contractor. An operator approved the quoted 350 USD cents and the service reserved principal. A loopback RPC relay forwarded the signed transaction to Anvil, read its successful mined receipt, then closed the socket before returning the hash to the API. Direct RPC and SQL reads recorded these values.

| Checkpoint | Recipient units | Sender nonce | Settlement rows |
|---|---:|---:|---:|
| Before execution | 0 | 0 | 0 |
| Mined, acknowledgement lost | 3,500,000 | 1 | 0 |
| Restart and retries complete | 3,500,000 | 1 | 1 |

The API recorded `submission_unknown` and retained the hold. After SIGKILL and restart, replay returned the original ID and hash. Ordinary execution and cancellation each returned HTTP 409. A receipt lookup returned 503 at the RPC boundary. Explicit rebroadcast sent byte-identical input. After advancing the local finalized head, 12 concurrent reconciliations and eight additional execution calls left one Transfer log, one settled transition and one posting. The receipt matched the block hash, log index, base units and actual gas cost. [Request, trace, chain reads, receipt and SQL row](../evidence/recovery.json)

**Deduplication boundary.** These checks cover retries against intact PostgreSQL state using the original leg and idempotency identities. A new leg ID **and** a new retry key describe a new payment. Upstream invoice deduplication and disaster recovery are separate requirements.

## Defects reproduced and fixed

| Original behavior | Verified change |
|---|---|
| A delayed broadcast acknowledgement overwrote a transfer-event mismatch with `submitted`. | Broadcast completion can resolve a signed or submission-unknown leg. A concurrent reconciliation break retains its reason and hold. [Original failure](../evidence/late-ack-before.tap) |
| A receipt-read outage replaced a prior mismatch with `observation_unavailable`, a state eligible for rebroadcast. | An inconclusive read preserves the mismatch. The regression checks that rebroadcast stays blocked until authoritative evidence is available. [Original failure](../evidence/receipt-outage-before.tap) |

## Boundaries

| Scope | Review result |
|---|---|
| Executed locally | HTTP authentication and role checks, quote approval, reservations and cancellation, same-request concurrency, EIP-1559 signing and broadcast, event and balance checks, process restart, SQL settlement and re-audit. The suite also exercised a local rollback and missing or wrong-amount transfer logs. |
| Simulated | Payer inventory, recipient enrollment, compliance, USD-to-USDC terms, beneficiary preferences, domestic bank handoff and the ERC-20 contract. Anvil supplied block production and its finalized head. The domestic branch submitted zero bank orders. |
| Later public verification | A subsequent operator-authorized transfer of 0.50 test USDC exercised the deployed Circle testnet contract and consensus finality, with independent RPC and Etherscan checks. [Public evidence](../evidence/sepolia-settlement.json) |
| Untested externally | Managed custody, live provider statements, recovery from a public RPC acknowledgement loss, congestion handling, cash-out and bank settlement. |
| Requires Natural | Authenticate an actual agent and its grants, bind one internal MMR Route Leg to a stable payment identity, connect ledger reservations and postings, wire Temporal retries, and reconcile against Bridge statements and Natural's compliance decisions. No Natural sandbox or production transaction was executed. |

## Replay

From the repository root with Node 22+ and Docker Compose:

```sh
npm ci
npm run setup
docker compose up -d --build --wait
npm run build
npm test
npm run demo
RECOVERY_EVIDENCE=./my-recovery.json npm run demo:recovery
```

The recovery command creates its own database schema, API processes and loopback chain. Each run produces a fresh signer and hash. Compare the identities within a run and the counts across runs.
