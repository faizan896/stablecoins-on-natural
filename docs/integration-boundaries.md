# Proposed integration contract

**The handoff is one approved, funded outbound leg.** Natural's operator would have already resolved customer consent, agent identity, wallet grants, reservation, beneficiary enrollment, rail selection and controls. The prototype's first steps stand in for those upstream decisions so the leg can be exercised independently.

| Boundary | In this repository | Natural integration work |
|---|---|---|
| Initiation | Local authenticated agent fixture, one granted wallet and a strict subset of the public Pay body | Map a verified internal work item to a stable leg ID. Preserve party, agent, run, wallet, recipient, asset, network, approved terms, expiry and reservation. Never first send POST /payments and then independently execute the same invoice. |
| Authorization | Separate operator credential and digest of the quoted payment, including exact destination and maximum gas cost | Bind internal approval to these terms, recheck delegations/revocations and impose aggregate limits across all rails. A correlation ID supplies no authorization. |
| Reservation | Local Postgres hold against a 100 USD fixture inventory. Per-payment ceiling is 10 USD. These are demo controls. | Design matching USD and token inventory entries, gas budget, ownership and release authority with treasury. Connect to Natural's ledger transaction or compensating workflow. |
| Execution | AuthorizedLegPort and RailAdapter; Transport.prepare and broadcast; Signer.sign returns bytes only | A Temporal activity could call these commands with stable IDs and retry on a durable schedule. Confirm internal activity and ledger contracts. Substitute managed custody or Bridge if appropriate. |
| Monitoring | Transport.observe returns pending, break, finalized revert or verified evidence. Local command reconcile stores a receipt. | Schedule polling with backoff, alert on age, maintain a cursor, match provider statement IDs and post idempotently to Natural's clearing ledger. |
| Agent outcome | Payment outcome plus trace and receipt. Domestic returns a routing handoff. | Map each outcome to Natural's existing resource transitions and support tooling. Only the owner of the parent MMR can mark the entire movement complete. |

## Local HTTP contract

All paths below belong to this repository. Headers and the creation body intentionally exercise a subset of Natural's documented conventions. The status envelope, route-leg header, approval digest and lifecycle commands are proposed prototype interfaces. Every response is annotated with mode and naturalProcessing=false. The public health endpoint returns the mode only.

**Create.** POST /prototype/legs with an agent bearer token, Content-Type application/json, Idempotency-Key, X-Route-Leg and X-Instance-ID. Preserve both retry key and leg ID on a retry. These three caller references accept 1–80 alphanumeric, underscore or hyphen characters in this prototype. The single test agent and wallet are server-controlled. Amount is integer cents.

~~~json
{"data":{"attributes":{"walletId":"wal_11111111111111111111111111111111","currency":"USD","amount":350,"counterparty":{"type":"handle","value":"@contractor-ca"}}}}
~~~

With either @vendor-us or @unverified the same request demonstrates a domestic handoff or blocked beneficiary. Unknown fields, other wallets, non-USD currency and addresses in the body are rejected. Amounts on Natural's hosted payments MCP would be expressed as {"amount":"3.50","currency":"USD"}. The strict conversion helper is unit tested. This service does not host a payments MCP.

**Read.** GET /prototype/legs/{id} with either role returns the current committed state, human-readable outcome, source and destination references, chain hash, quote, trace and receipt. Identical creates return the current projection for that leg; Natural's own HTTP idempotency replays its recorded original response.

**Operator commands.** POST /prototype/legs/{id}/ followed by the command name. In testnet mode every POST additionally requires X-Rail-Mode: testnet.

| Command | Input | Successful response for a new eligible leg |
|---|---|---|
| approve | JSON {"approvalRef":"<from reviewed quote>"} | reserved, held=true |
| execute | Empty | submitted with a hash, receipt=null; uncertainty instead enters requires_reconciliation |
| reconcile | Empty | pending_confirmation, requires_reconciliation, failed or settled |
| rebroadcast | Empty | Sends only the exact saved bytes of an unresolved held leg |
| cancel | Empty | cancelled before signing. A pending authorization or an unexecuted reservation can be cancelled. |

Success uses HTTP 200. Business outcomes such as a denied fixture or domestic handoff are visible in the response state. Invalid shape or amount gives 400, missing credentials 401, wrong role 403, unknown resource 404, conflicts 409, oversized body 413, wrong media type 415 and dependency failure 503. No webhook ingress is implemented. [Complete example responses with trace and receipt](../evidence/demo.json)

## Sandbox boundary

Verified public sandbox base is https://api.sandbox.natural.com. An onboarded reviewer can separately inspect the intended wallet, identity and party grants in the published SDK. Do not use sandbox Pay as a reservation or approval for this rail. A sandbox payment creates an independent simulated Natural payment. No sandbox stablecoin Route Leg endpoint was identified. This repository makes zero Natural API calls. [Sandbox](https://docs.natural.com/api-reference/sandbox/overview) · [SDK guide](https://docs.natural.com/guides/platform/sdks)
