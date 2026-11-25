# Engineering handoff

The browser demonstration recovered one 3.50 fixture-token transfer after the network mined it and the API lost the acknowledgement. Replaying the request after an API process kill returned the original payment ID. Two broadcasts had identical payload hashes. Twelve concurrent reconciliations produced one settlement posting.

| Local EVM observation | Recipient balance | Sender nonce | SQL settlement postings |
|---|---:|---:|---:|
| Before execution | 0.00 | 0 | 0 |
| Mined, acknowledgement lost | 3.50 | 1 | 0 |
| After restart and retries | 3.50 | 1 | 1 |

The Recovery Lab verifies the Transfer log, receipt, finalized local block, payload hashes, recipient balance and SQL row before showing the final result. Each new run uses a disposable Anvil node and isolated database schema. Read the original failure traces and exact duplicate-prevention assumptions in the [engineering review](engineering-review.md).

## Verification

| Layer | What ran |
|---|---|
| Clean setup | Fresh clone of the reviewed console, Node 22.23.5, npm lockfile install, new PostgreSQL 17.12 volume, Docker Compose health checks, TypeScript build and React production bundle. Both simulation scenarios returned byte-identical responses on replay. |
| Automated suite | 17 executed, 17 passed, zero failed or skipped. Includes the original 15 plus two integration tests for session scope, quote authorization, duplicate creates, local EVM execution, concurrent reconciliation, recovery ownership and archived evidence. [Clean TAP log](../evidence/console-suite.tap) |
| Browser | A fresh unpaired session requested a local EVM quote. Pairing enabled approval, execution and reconciliation. Explorer found the hash. The domestic handoff produced no transaction. A separate guided recovery run reached one Transfer and one settlement. |
| Security and dependencies | Full npm audit reported zero known vulnerabilities. Gitleaks scanned commit history. Two matches in earlier evidence were the exact issuer-published USDC contract address. The scan exception matches that single address. The shared app serves the console port through Devin authentication. Agent/operator bearer tokens and the testnet signer stay off the browser. |
| GitHub Actions | GitHub registered the workflow. The first job stopped before executing a step because of account billing or spending limits. The owner can rerun it after resolving the restriction. [Runner annotation](https://github.com/faizan896/stablecoins-on-natural/actions/runs/45507378021) |

## Execution boundaries

**Simulation.** Authorization, persistence and reconciliation run locally against PostgreSQL. The provider, balances and domestic bank decision are fixtures.

**Local EVM.** Anvil executes real signed EIP-1559 transactions against fixture bytecode. The test controls mining and finality. The issuer contract address is used only as a local fixture address in this mode.

**Public Sepolia.** One signed transfer moved 0.50 Circle test USDC in block 12,205,967. Etherscan reported success. Two RPCs agreed on the receipt and canonical block. At finalized block 12,205,993 the recipient held 500,000 units and the sender nonce was 1. Eight reconciliation replays left one posting, one consumed reservation and zero holds. The earlier over-budget quote was cancelled before signing. The signed transaction capped gas at 3,699,640 wei and paid 2,732,022 wei. All 18 local tests passed, including a regression for the optional per-gas ceiling. [Transaction](https://sepolia.etherscan.io/tx/0x121b0eb5b8dc7678d8b959cfae0d2129bec12ac1054fa7a374c43182dd2a92cd) · [Settlement and SQL evidence](../evidence/sepolia-settlement.json) · [Suite](../evidence/sepolia-suite.tap)

**Natural and providers.** Agent identity, screening, beneficiary enrollment, inventory, route selection and quote approval are fixture implementations. The prototype has no Natural sandbox credentials or private MMR, Temporal, Bridge, banking or production ledger integration. No fiat cash-out or customer funds availability is inferred from an onchain receipt.

## Questions for Natural engineering

1. Which immutable Route Leg and retry identities survive Temporal retries and provider handoffs? Which upstream reservation and approval fields may this leg rely on?
2. For an enrolled USDC beneficiary, which system owns address verification, signing policy and screening decisions, and which changes invalidate approval?
3. After a lost acknowledgement, which Bridge statement or chain evidence authorizes the ledger posting? Which system holds the reservation if the provider and chain disagree?

## Review and reproduce

Follow the [Mac launch commands](../README.md#open-the-engineering-console-on-your-mac), run Recovery Lab, then open the resulting payment in Explorer. The [architecture diagram](architecture.md), [leg interface](integration-boundaries.md) and [proposal](proposal.md) map the demonstration to the questions above.

For future Devin sessions, the suggested repository setup installs npm dependencies and records the verified build, test and console commands. Session-specific credentials are generated locally at runtime.
