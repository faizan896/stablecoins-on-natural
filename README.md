# Natural Stablecoin Rail — independent integration prototype

A single outbound settlement leg for a contractor who accepts USDC. An agent submits a USD-minor-unit instruction, an operator approves a specific quote, and the adapter returns a verifiable token-transfer receipt. A US bank beneficiary goes back to domestic routing before any signing takes place.

**What works.** The supplied simulation runs through HTTP and PostgreSQL without payment credentials. The Sepolia transport signs and broadcasts ERC-20 transfers and checks finalized receipts. Its execution path was tested on an isolated Anvil chain using a fixture token. Public Sepolia and Natural sandbox execution remain unverified. This is an independently developed contribution for technical review.

## Run the two scenarios

Use Node 22+, npm, Docker and Docker Compose. Start from this directory. Ports 3971 and 55439 bind to loopback.

~~~sh
npm run setup
docker compose up -d --build --wait
npm run demo
~~~

Setup generates local role credentials with owner-only permissions. The demo refuses to run against testnet. It uses built-in Node APIs, so there is no host dependency install for this path. The API can take a moment to start on the first build. A successful GET /health returns {"mode":"simulation"}.

| Scenario | Expected result |
|---|---|
| Canadian contractor, 350 cents, wants USDC | Operator approves 3,500,000 base units. Execution produces a hash. Reconciliation verifies the separate mock-network transfer, stores one receipt and consumes the local hold. Agent outcome is “Contractor token payment confirmed.” |
| US vendor, 350 cents, wants USD in a bank account | State is domestic_handoff, hash and receipt are null. Hand off to a bank-rail selector. No ACH or RTP order is placed. |

Run the demo again to replay the same economic legs. IDs, timestamps and hashes in the persisted result remain stable. A fresh database generates new IDs and timestamps. Stop containers with `docker compose down`. The named volume retains the payment history. [Captured responses](evidence/demo.json)

## Build and verify

~~~sh
npm ci
npm run setup
docker compose up -d --wait db
npm run build
npm test
~~~

The tests create and remove isolated PostgreSQL schemas. The EVM test starts a loopback Anvil node, generates a disposable signer, installs fixture bytecode in that node only, sends a signed transaction and checks the recipient balance. It also changes the local chain view to exercise a settlement break. No faucet or API key is needed. To run the Node API directly, start the database as above and run `npm start` with the Compose API stopped. [Captured test run](evidence/tests.tap)

## Review path

With dependencies and PostgreSQL running as above, run `npm run demo:recovery` to follow a single HTTP payment through approval, a mined ERC-20 transfer, lost RPC acknowledgement, API process kill, restart, rebroadcast and reconciliation. It starts a private Anvil node and disposable signer. The demo checks token balances, nonce, transfer logs and the PostgreSQL posting independently. Set `RECOVERY_EVIDENCE` to a local output filename to save the full trace and receipt as JSON.

| Question | Read |
|---|---|
| Does Natural expose a rail we can call? | [Public architecture research and source links](docs/natural-architecture-research.md) |
| Why this component and network? | [Weighted decision matrix](docs/technical-decisions.md) and [provider comparison](docs/provider-comparison.md) |
| Where would it plug in? | [Sequence diagram](docs/architecture.md) and [integration contract](docs/integration-boundaries.md) |
| What happens around a timeout, fork or duplicate? | [Failure and reconciliation](docs/failure-and-reconciliation.md) |
| How do we authorize an actual testnet transaction? | [Testnet runbook](docs/testnet.md) and [security assumptions](docs/security-and-compliance.md) |
| What remains and why invest? | [Readiness assessment](docs/production-readiness-gaps.md) and [technical proposal](docs/proposal.md) |

Source layout: src/domain.ts defines the fixture boundary, quote and ports. src/adapter.ts orchestrates the leg. src/store.ts and sql/001_rail.sql implement durable transitions. src/sepolia.ts implements signing and chain verification. src/simulation.ts models a separate durable network. src/http.ts exposes only local prototype commands. No Natural SDK, payment credential, workflow worker or public-chain connection is required to evaluate the simulation.
