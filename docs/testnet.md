# Ethereum Sepolia operator runbook

Run `npm run sepolia:inspect` after setup to generate a dedicated local configuration and check public finalized balances. The signer, recipient and private configuration live outside the checkout under the user's local application data directory. The [funding snapshot](../evidence/sepolia-funding.json) contains public addresses, balances and a block reference. A faucet deposit can take several minutes to reach a finalized block.

The generated configuration uses port 3975. Use that port for BASE when following the commands below. Only on a private workstation, the console can be started with `CONSOLE_PUBLIC_LOCAL=YES CONSOLE_PUBLIC_CONFIG="$HOME/.local/share/natural-rail-sepolia/testnet.env" npm run console` after starting the separate testnet API. Keep this configuration off shared previews.

## Configure a dedicated test instance

Use a Linux or macOS host, Node 22+, npm, PostgreSQL and a trusted Ethereum Sepolia JSON-RPC provider that supports the finalized block tag. Only use a dedicated disposable EOA that no other process uses on any network. Do not reuse its key for assets of value.

1. Obtain test USDC for Ethereum Sepolia and Sepolia ETH for gas. Verify the issuer contract is 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 on chain 11155111. Testnet USDC has no financial value. Confirm the intended beneficiary separately. The prototype supports one pre-enrolled contractor. [Issuer addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) · [Circle faucet](https://faucet.circle.com) · [Test networks](https://ethereum.org/en/developers/docs/networks/)
2. Supply the test private key in a regular file outside the checkout, owned by the service user with mode 0600. Never place the key in a shell command, repository, browser storage or logs. Give the account sole use of this database and signing nonce stream.
3. Create a dedicated empty database. With the supplied local database already running, `docker compose exec -T db createdb -U rail rail_sepolia` creates it once. The service rejects a database initialized for another mode, signer or destination.
4. Prepare a private environment file outside the checkout with the settings below. Generate separate random local role tokens of at least 32 characters and restrict this file to its owner. For the local Compose database, use its rail credentials and replace the database name with rail_sepolia. Use a different port from the simulation.

~~~dotenv
RAIL_MODE=testnet
TESTNET_AUTHORIZATION=ALLOW_SEPOLIA_TEST_TOKENS
PORT=3972
BIND=127.0.0.1
DATABASE_URL=<dedicated PostgreSQL URL>
SEPOLIA_RPC_URL=<trusted Sepolia HTTPS endpoint>
SIGNER_KEY_FILE=<absolute owner-only path>
CONTRACTOR_ADDRESS=<verified test recipient>
AGENT_TOKEN=<local agent credential>
OPERATOR_TOKEN=<distinct local operator credential>
~~~

5. Run `npm ci && npm run build` and `node --env-file=/absolute/path/to/private.env dist/src/server.js`. Startup only initializes the service and database. It cannot initiate a transfer. GET /health must show testnet. The Compose API and demo script are deliberately configured for simulation.

An operator can optionally set `SEPOLIA_MAX_FEE_PER_GAS_WEI` to a positive integer in the private testnet process environment. When the RPC suggests more, the adapter uses the configured ceiling only if it covers the latest base fee plus the suggested tip. Both quote creation and signing apply this check. The buffered gas limit multiplied by the bid must fit the approved total in wei.

## Authorize one specific test transfer

The following illustrates separate commands for a human operator. Set AGENT_TOKEN and OPERATOR_TOKEN in the client environment using the secure mechanism appropriate to your host. BASE points only to the loopback test instance. The example proposes **0.50 test USDC**, paid from the configured signer to the enrolled contractor. Creating the quote reads the chain. Never submit a payment solely to discover a fee.

~~~sh
BASE=http://127.0.0.1:3972
curl -fsS "$BASE/prototype/legs" \
  -H "Authorization: Bearer $AGENT_TOKEN" -H 'Content-Type: application/json' \
  -H 'X-Rail-Mode: testnet' -H 'X-Route-Leg: test-invoice-001' \
  -H 'Idempotency-Key: test-invoice-001-create' -H 'X-Instance-ID: test-run-001' \
  -d '{"data":{"attributes":{"amount":50,"currency":"USD","walletId":"wal_11111111111111111111111111111111","counterparty":{"type":"handle","value":"@contractor-ca"}}}}'
~~~

Review state, payee, source, beneficiary address, amount (500000 micro-USDC), chain, feeCapWei, estimatedFeeWei and expiry. Gas is in test ETH wei. Liquidity is a point-in-time token balance. The five-minute quote fixes a ceiling on the signed transaction's gas budget. Inclusion and finality can take longer. Set ID and APPROVAL_REF to the returned fields from the reviewed quote.

~~~sh
curl -fsS "$BASE/prototype/legs/$ID/approve" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" -H 'X-Rail-Mode: testnet' \
  -H 'Content-Type: application/json' -d "{\"approvalRef\":\"$APPROVAL_REF\"}"
~~~

Only after the operator explicitly authorizes the external test transaction, execute this command once. After signing, cancellation is blocked.

~~~sh
curl -fsS -X POST "$BASE/prototype/legs/$ID/execute" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" -H 'X-Rail-Mode: testnet'
~~~

Repeat the following observation until settled or a reconciliation break is identified. The submission hash alone proves neither delivery nor finality. For an uncertain result, inspect before considering same-byte rebroadcast. Reconcile is read-only on the chain.

~~~sh
curl -fsS -X POST "$BASE/prototype/legs/$ID/reconcile" \
  -H "Authorization: Bearer $OPERATOR_TOKEN" -H 'X-Rail-Mode: testnet'
curl -fsS "$BASE/prototype/legs/$ID" -H "Authorization: Bearer $AGENT_TOKEN"
~~~

Verify the resulting hash independently against the Sepolia explorer and another trusted RPC. Match chain, contract, sender, beneficiary, units, receipt block, canonical hash, log index and finality. Save that evidence separately from the included Anvil run. Never delete the DB or rotate to a fresh signer as a recovery shortcut.

## Verify the completed run without sending a transaction

The dedicated database and loopback testnet API retain payment `c8e76fbb-15f1-4b3f-b3fc-f84aee069c5f`. On the operator workstation, the following read-only verifier compares its receipt and SQL posting with a second RPC. A reviewer can inspect the public transaction and archived evidence without the private configuration. [Etherscan](https://sepolia.etherscan.io/tx/0x121b0eb5b8dc7678d8b959cfae0d2129bec12ac1054fa7a374c43182dd2a92cd) · [Archived verifier output](../evidence/sepolia-settlement.json)

~~~sh
node --env-file="$HOME/.local/share/natural-rail-sepolia/testnet.env" scripts/verify-sepolia.mjs c8e76fbb-15f1-4b3f-b3fc-f84aee069c5f
~~~
