# Extending Natural's Money Movement Platform With Stablecoin Settlement

**Engineering proposal for Natural · independent prototype**

A contractor who invoices in dollars and already accepts USDC presents a narrow test for Direct. The agent knows whom to pay and how much. Natural can retain the identity, spending decision, wallet and transaction history while a single leg takes responsibility for delivering the agreed token units and explaining the outcome. A contractor who wants local bank funds presents a different case: treasury conversion, payout coverage and withdrawal costs belong in that quote.

## Why this boundary

Natural describes MMRs composed of Route Legs, with durable intent recorded before external calls. Its Wallet announcement describes fiat and stablecoin interoperability, its Direct roadmap names future stablecoin payouts, and its subprocessor list names Bridge for USDC. Only Natural knows which execution and recovery cases its existing provider work already handles. A useful first review is to replay the lost-acknowledgement test against that implementation. [Engineering account](https://www.natural.com/blog/rigor-over-rigidity) · [Wallet](https://www.natural.com/blog/introducing-natural) · [Direct](https://www.natural.com/blog/direct) · [Subprocessors](https://www.natural.com/privacy/subprocessors)

## What engineers can run

Start the [engineering console](../README.md#open-the-engineering-console-on-your-mac) and open the Recovery Lab. Inspect the recipient balance after mining, when the payment still shows an uncertain submission and the ledger has zero postings. Restart the API, replay the request, rebroadcast and reconcile. Compare the two hashes, recipient balance and posting count. These are the same checks we propose running against the internal Route Leg implementation.

From the repository root, run `npm run setup`, `docker compose up -d --build --wait`, then `npm run demo`. One fixture agent pays a Canadian contractor 3.50 test units under an operator-approved quote. The adapter reserves principal, persists signed intent, records submission and checks independent settlement evidence. A US beneficiary requesting dollars in a bank account returns a domestic handoff. Running the same demo again reads the same two records.

The Sepolia transport pins Circle's USDC contract and checks signer, chain, decimals, balance, gas, receipt, canonical block and Transfer log. The isolated EVM test moves tokens and verifies the recipient balance. A successful receipt without the expected transfer goes to review. The database prevents a second posting. Natural sandbox, public Sepolia execution, fiat funding and off-ramp availability are outside the captured run. [Evidence](../evidence/tests.tap) · [Runbook](testnet.md)

## Where commercial value may exist

* **Agent-to-business.** A platform paying opted-in overseas contractors can quote token delivery directly when both sides already have the required custody and liquidity. Measure total cost per successful payout, including conversion, gas, provider fees, liquidity carry, screening and exception handling. Saving a bank hop has value only if those costs and delivery time improve the recipient's outcome.
* **Agent-to-agent.** A buyer's agent can pay a supplier represented by another agent, while both parties remain identified and the supplier declares an eligible settlement destination. This could extend platform volume to suppliers outside a bank rail's reach. Demand, customer permissions and willingness to hold USDC need validation.
* **Domestic payments.** A US payee with a reachable USD account may prefer ACH or realtime delivery. Avoiding a second asset, FX spread and cash-out can outweigh onchain speed. The prototype hands this case back to the bank router without asserting a live price or arrival time. [Natural's six-month review](https://www.natural.com/blog/six-months-in-agentic-payments)

The adoption hypothesis is that a new eligible payout destination through the existing agent contract reduces integration work for current developers. Test incremental eligible recipients, activated integrations and completed payments against a shadow-routed cohort. The prototype supplies no revenue forecast, production cost benchmark or claim of incremental volume.

## Requested engineering decision

Select one already-approved corridor and identify its custody owner, beneficiary verification method and provider statement. Map one private work item to the proposed leg contract, retain Natural's reservation and approval semantics, and compare the supplied retry/finality tests with the existing Bridge path. A passing public testnet exercise and a statement-to-ledger reconciliation should precede a capped pilot. If execution already exists, the reconciliation verifier and fault suite can be evaluated separately. [Handoff contract](integration-boundaries.md) · [Pilot gates](production-readiness-gaps.md)
