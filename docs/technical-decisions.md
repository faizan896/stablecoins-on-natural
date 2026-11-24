# Selecting the MVP

**Choose A with a two-branch eligibility rule.** These are engineering judgments informed by the research report. Scores range from 1 (poor fit or higher burden) to 5. Weighted totals divide the sum of weight × score by 100.

| Criterion | Weight | A · leg | B · gateway | C · router |
|---|---:|---:|---:|---:|
| Multi-rail roadmap | 12 | 5 | 3 | 5 |
| MMR and wallet fit | 16 | 5 | 2 | 4 |
| Feasible from public interfaces | 12 | 4 | 3 | 2 |
| Independent demonstrability | 12 | 5 | 4 | 3 |
| Low private integration complexity | 10 | 3 | 2 | 2 |
| Commercial utility | 10 | 4 | 3 | 4 |
| Low regulatory and security burden | 8 | 2 | 2 | 3 |
| Low duplication risk | 10 | 3 | 1 | 2 |
| Low adoption effort | 10 | 4 | 2 | 2 |
| Weighted total / 5 | 100 | **4.04** | **2.48** | **3.08** |

A has a testable boundary even if Natural already has execution through Bridge. Its recovery tests can be used independently. B would need agent identity, authentication, permissions and another developer surface. C requires corridor quotes, bank reachability, contractual pricing and real liquidity inventory that public APIs cannot supply. Routing here is limited to two identified beneficiaries and their expressed payout requirements.

Use Ethereum Sepolia (11155111) and Circle's test USDC. One L1 avoids L2 sequencer and L1-data-fee assumptions in this experiment. The issuer's address is pinned, decimals are read, gas is denominated in test ETH, and only a canonical receipt covered by the RPC finalized head can settle. Gas caps limit test exposure. Public RPC availability and finality latency vary. A production L2 or managed transfer route would need its own evidence model. [Circle contracts](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [Ethereum networks](https://ethereum.org/en/developers/docs/networks/) · [Finality](https://ethereum.org/en/developers/docs/consensus-mechanisms/pos/gasper/)

Use a pull-driven state machine. The operator or a future Temporal activity drives the same durable commands after a restart. Postgres owns uniqueness, row locking, holds and evidence. One exclusive test signer and one unresolved signed leg at a time trade throughput for a small verifiable nonce policy. No webhooks, recipient credit, fiat conversion, custody transfer between Natural wallets, public API mutation or automatic repricing are needed for this MVP.
