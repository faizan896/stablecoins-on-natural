# Engineering handoff for Natural

The review covers one outbound USDC Route Leg. In the proposed integration, Natural authorizes and reserves the principal, the rail records execution intent and returns a finalized receipt, and Natural decides when to post to its ledger and complete the parent Money Movement Request. The prototype exercises the rail and a local SQL posting. [Component and sequence diagrams](architecture.md) · [Method and field mapping](integration-boundaries.md)

## Two payments to inspect

**Ethereum Sepolia · 0.50 test USDC.** Follow the payment trace from approval and reservation through signing, submission and settlement. At block 12,205,967 the deployed Circle contract emitted one matching Transfer. The recipient went from 0 to 500,000 base units. The finalized check at block 12,205,993 and eight concurrent reconciliations yielded one consumed reservation, zero holds and one SQL posting. The signed fee cap was 3,699,640 wei and the actual fee was 2,732,022 wei. The earlier over-budget quote was cancelled unsigned. [Etherscan](https://sepolia.etherscan.io/tx/0x121b0eb5b8dc7678d8b959cfae0d2129bec12ac1054fa7a374c43182dd2a92cd) · [Trace, receipt, balances and SQL counts](../evidence/sepolia-settlement.json)

**Local Anvil · 3.50 fixture tokens.** The node mined the transfer, then a fault-injecting proxy dropped the acknowledgement. After an API process kill and restart, replay returned the original payment ID. The rebroadcast used the saved bytes. Twelve concurrent reconciliations produced one settlement posting. [Request, signed payload hashes and receipt](../evidence/recovery.json)

| Local EVM observation | Recipient balance | Sender nonce | SQL settlement postings |
|---|---:|---:|---:|
| Before execution | 0.00 | 0 | 0 |
| Mined, acknowledgement lost | 3.50 | 1 | 0 |
| After restart and retries | 3.50 | 1 | 1 |

The interval with one mined transfer and zero postings is the recovery case. Keep the hold and look up the stored hash. The payment row lock, primary key on settlement payment ID and unique transaction-hash/log-index pair protect the posting. This guarantee depends on intact PostgreSQL state, the original economic leg identity and exclusive use of the signer. A new leg ID plus a new retry key can authorize another payment against the same invoice. [Schema](../sql/001_rail.sql) · [Recovery regressions](engineering-review.md)

## Verification

| Layer | What ran |
|---|---|
| Clean setup | Fresh clone of the reviewed console, Node 22.23.5, npm lockfile install, new PostgreSQL 17.12 volume, Docker Compose health checks, TypeScript build and React production bundle. Both simulation scenarios returned byte-identical responses on replay. |
| Automated suite | The console revision passed 17 tests. The Sepolia revision added a fee-ceiling regression. All 18 passed locally, including after the fee-check ordering fix at `12dd270`. The external review rebuilt the project and reran all 13 simulation-only tests. [Recorded 18-test run](../evidence/sepolia-suite.tap) · [Reproduction commands](../README.md#build-and-verify) |
| Read-only review | The companion browser recording uses the completed local recovery record, the Sepolia payment timeline and Etherscan. The independent verifier reread the public transaction, canonical block, matching event, recipient balance delta and one SQL posting. Acknowledgement loss was injected only on the local EVM. |
| Secrets and dependencies | Gitleaks 8.28.0 reported zero findings across reachable Git history and the PR diff. Its repository exception covers only Circle's published contract address. Full npm audit reported zero known vulnerabilities. The public settlement archive omits the retry key, approval reference, bearer credentials and signed bytes. |
| GitHub Actions | GitHub's runner recorded zero steps for the reviewed code revision. The check annotation attributes the failure to account billing or the Actions spending limit. Restore runner access and rerun the workflow before relying on hosted CI. [Affected run](https://github.com/faizan896/stablecoins-on-natural/actions/runs/45519158617) |

## Execution boundaries

**Simulation.** Authorization, persistence and reconciliation run locally against PostgreSQL. The provider, balances and domestic bank decision are fixtures.

**Local EVM.** Anvil executes real signed EIP-1559 transactions against fixture bytecode. The test controls mining and finality. The issuer contract address is used only as a local fixture address in this mode.

**Public Sepolia.** The shared console reads a sanitized settlement archive. Live testnet operations require a separately configured loopback service, a dedicated signer and operator authorization for execution. The fee-cap change checks the selected bid against the total gas budget and checks the decoded signed fields against the approved request.

**Natural and providers.** Agent identity, screening, beneficiary enrollment, inventory, route selection and quote approval are fixture implementations. The prototype has no Natural sandbox credentials or private MMR, Temporal, Bridge, banking or production ledger integration. No fiat cash-out or customer funds availability is inferred from an onchain receipt.

## Security and integration risks

- **Duplicate payment across rails.** Submitting public Pay and independently dispatching this leg for the same invoice creates two execution paths. One upstream owner must assign the stable leg ID, reserve funds across rails and prevent rerouting an unresolved submission.
- **Custody and recovery.** Stored signed bytes can be broadcast by anyone who obtains them. The local database, its backups and the signer form one trust boundary. A provider that signs and sends in one call needs its own durable idempotency and lookup contract before this recovery design can be reused.
- **Console access.** Operator pairing gates approval and execution. The shared preview exposes fixture payment history to its authorized viewers. Keep private testnet configuration off any proxied console and use tenant-scoped authorization before introducing customer records.
- **Settlement authority.** A finalized Transfer establishes token delivery. Natural and its provider must agree on the evidence for a clearing entry, customer funds availability and responsibility for exceptions. [Security controls and pilot requirements](security-and-compliance.md)

## What Natural would need to provide

1. **Workflow contract.** A sample authorized MMR/Route Leg, immutable leg and retry IDs, retry ownership, and rules for updating the parent payment.
2. **Authorization and beneficiary controls.** Service identity, wallet grants, approval expiry and revocation, verified beneficiary address/network and screening decision.
3. **Treasury and ledger contract.** Reservation ID, principal units, token inventory, gas budget, and idempotent posting and release rules across rails.
4. **Custody and provider evidence.** A managed signer or Bridge sandbox contract, lookup by durable submission ID, finality criteria and a representative settlement statement.
5. **Operations owner.** A reconciliation queue or workflow, timeout and escalation policy, and the team authorized to resolve provider/chain disagreements.

The [test commands](../README.md#build-and-verify) distinguish the 13 simulation tests from the full 18-test suite, which includes local EVM execution. The [engineering review](engineering-review.md) gives the exact recovery replay and recorded failure traces.
