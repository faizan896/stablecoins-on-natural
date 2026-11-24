# One outbound USDC Route Leg

~~~mermaid
flowchart LR
  Browser[React console] --> Gateway[Session and CSRF checks]
  Pair[Local operator pairing CLI] --> Sessions[(PostgreSQL sessions)]
  Sessions --> Gateway
  Gateway -->|fixture agent or paired operator| Sim[Simulation API]
  Gateway -->|fixture agent or paired operator| Local[Local EVM API]
  Sim --> PG[(PostgreSQL state and simulated transfers)]
  Local --> Anvil[Isolated Anvil and fixture ERC-20]
  Local --> LocalDB[(Isolated PostgreSQL schema)]
  Gateway -->|fixed checkpoints| Lab[Recovery test harness]
  Lab --> Children[Disposable API processes and fault-injecting RPC proxy]
  Children --> TestChain[Dedicated Anvil and schema]
  Lab --> Archive[(Recovery evidence archive)]
  Operator[Separate loopback testnet operator] --> PublicAPI[Dedicated testnet API and DB]
  PublicAPI -->|pinned chain and token| Sepolia[Ethereum Sepolia RPC]
  Gateway -->|read only| Evidence[Published public-chain evidence]
~~~

A local compatibility boundary accepts the documented subset of a Pay-shaped instruction and attribution headers. An authenticated simulator fixture selects the payer and resolves a pre-enrolled counterparty. A future internal Natural caller would instead send an authorized, reserved leg with a stable identifier. No Natural payment is created during this flow.

~~~mermaid
sequenceDiagram
 participant A as Agent fixture
 participant O as Local orchestrator
 participant D as PostgreSQL
 participant H as Operator
 participant E as Execution adapter
 participant C as Sepolia or simulator
 A->>O: Amount, payee, run, economic leg ID and retry key
 O->>O: Check wallet grant, policy and payee preference
 O->>D: Store quote or domestic handoff
 H->>O: Approve quoted intent
 O->>D: Lock inventory and reserve principal
 H->>O: Execute authorized leg
 O->>E: Recheck terms, prepare and sign
 O->>D: Commit hash, signed bytes, nonce before sending
 O->>C: Send identical bytes
 O->>D: Record submission or uncertainty
 H->>O: Reconcile, repeat as needed
 O->>C: Read receipt, canonical block and finalized head
 O->>D: Atomically consume hold and store unique settlement evidence
 A->>O: Read payment outcome and receipt
~~~

The simulator models only authorized USD payments to known beneficiaries. The Canadian contractor requests USDC directly. The US contractor requests USD in a bank account and is handed back for domestic routing. Neither fixture offers a live bank quote. Chain observation, settlement record, custody and customer funds availability are independent concepts. A local reserve controls the experiment's payment capacity. Only Natural could map an observation back to its clearing accounts, fees, reserve and available balance.
