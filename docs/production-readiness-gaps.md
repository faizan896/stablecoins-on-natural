# Engineering review and pilot gates

**Verdict.** Worth a technical review as a fault-recovery implementation and acceptance suite. Natural should first establish whether its private Bridge integration already satisfies those cases. A public client cannot attach this leg to a Natural payment today using any documented interface found in this investigation.

| Review question | Assessment |
|---|---|
| Unmet problem? | Unknown inside Natural. External teams lack a documented stablecoin leg contract. Durable intent, evidence checks and failure tests are concrete artifacts for comparison. |
| Architectural consistency? | A proposed asynchronous outbound leg fits the MMR/Route Leg model described by Natural. No private Temporal or ledger integration has been verified. |
| Reasonable assumptions? | Single organization, exclusive signer, funded token inventory, one enrolled buyer/beneficiary path, recipient requests USDC. Cross-border geography is fixture metadata. |
| Functional? | Two HTTP scenarios and database-backed state. An isolated EVM test signs and mines a transaction and checks the receiving balance. |
| Reproducible? | Node 22, locked npm dependencies, Compose PostgreSQL 17, local role generation, test schemas, stable replay IDs. Demo output and TAP are checked in. |
| Responsible money handling? | Exact units, approved terms, persistent signed bytes, no auto-replacement, fail-closed ambiguity, canonical-finalized check and one posting. No fiat liquidity, real accounting or restore rehearsal. |
| Identity and compliance? | Mock roles, known wallet and beneficiary, traceable run and explicit policy extension. No regulatory screening, actual customer consent, Travel Rule handling or license. |
| Complexity? | One signer and one unresolved signed leg. No UI, new identity protocol, routing optimizer, webhook worker or x402 dependency. Locks held during bounded RPC operations limit throughput. |
| Reusable parts? | State and recovery scenarios, token verifier, fee/amount handling, fault injections and boundary contract. Replace fixture auth, treasury model, signer and deployment/storage controls. |
| Serious technical conversation? | Yes, if a Natural engineer can map one private leg and its custody statement to the test cases. If Bridge already covers execution, use the suite to test their existing implementation. |

## Capability ledger

| Category | Scope |
|---|---|
| Implemented | TypeScript HTTP service, independent role tokens, strict inputs, PostgreSQL migrations, state machine, policy port, quotes, durable holds and hashed intents, exact retry, on-demand reconciliation, receipts, local replay and tests. |
| Simulated locally | Natural-like Pay input, customer/agent/beneficiary grants, USD budget, compliance verdicts, domestic handoff, token liquidity and network events. Separate table models the local chain. |
| EVM-demonstrated | EIP-1559 signing, submission through JSON-RPC, contract execution, actual local recipient balance, canonical receipt and transfer-log verification, missing/mismatched log and rollback detection on a local Anvil node. Fixture runtime compiled from test/FixtureUSDC.sol using solc 0.8.30, Cancun EVM, default optimizer off. |
| Public testnet | One 0.50 test-USDC transfer finalized on Ethereum Sepolia. Independent RPC reads verified the receipt and recipient balance. The prototype recorded one settlement. [Evidence](../evidence/sepolia-settlement.json) |
| Natural private systems | Atomic reservation/consumption, delegation revalidation, MMR identity, Temporal schedule, rail ranking, customer transaction projection and event emission. |
| Provider agreements | Treasury sourcing, managed custody, independent statements, on/off-ramps, corridor/asset eligibility, pricing, dispute responsibilities and operational SLAs. |
| Compliance approval | Named counterparties/jurisdictions, licensing, sanctions and address screening, KYB/KYC, transaction monitoring, Travel Rule requirements, privacy, record retention and escalation. |

## Conditions for a funded pilot

1. Map one real provider transfer to one durable Natural leg ID, including recovery after acceptance with a lost reply. Establish a single economic idempotency owner across retries, migrations and restores.
2. Obtain product, risk, legal and treasury approval for one corridor, asset and custody arrangement. Agree who owns gas, principal, loss, off-ramp spreads and failed-recipient support.
3. Replace local keys with policy-controlled custody. Segregate test and production chain identities, restrict network egress, encrypt signed payloads and backups, add per-tenant access and operational access logging.
4. Define conservation across held USD, owned USDC, gas payable and customer availability. Match independent provider statements and daily balances in both directions. Rehearse lost acknowledgements, RPC divergence, signer outages, provider freeze and database restore.
5. Run a funded no-value public test, then shadow-route eligible existing payments without signing. Compare end-to-end cost, time until the recipient can use funds, completion rate, breaks and resolution time against actual bank/provider quotes. Set a pilot ceiling and stop conditions with Natural before enabling any value flow.
