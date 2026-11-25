import { open } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute } from "node:path";
import {
  createPublicClient,
  decodeEventLog,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
  type TransactionSerializableEIP1559,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import {
  address,
  chainId,
  requireThat,
  token,
  type Transport,
  type Terms,
  type Signed,
  type Observation,
} from "./domain.js";

export interface Signer {
  address: Address;
  sign(request: TransactionSerializableEIP1559): Promise<Hex>;
}
export async function fileSigner(path: string): Promise<Signer> {
  requireThat(isAbsolute(path), "absolute_signer_path_required");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = await file.stat();
    requireThat(
      st.isFile() &&
        (st.mode & 0o077) === 0 &&
        st.size < 100 &&
        st.uid === process.getuid?.(),
      "unsafe_signer_file",
    );
    const key = (await file.readFile("utf8")).trim();
    requireThat(/^0x[0-9a-fA-F]{64}$/.test(key), "invalid_test_key");
    const account = privateKeyToAccount(key as Hex);
    return {
      address: account.address,
      sign: (tx) => account.signTransaction(tx),
    };
  } finally {
    await file.close();
  }
}

export class SepoliaChain implements Transport {
  readonly mode = "testnet";
  readonly source: Address;
  readonly destination: Address;
  private readonly rpc;
  private readonly maxFeePerGas?: bigint;
  constructor(
    url: string,
    private readonly signer: Signer,
    destination: string,
    maxFeePerGasWei?: string,
  ) {
    if (maxFeePerGasWei !== undefined) {
      requireThat(
        /^[1-9][0-9]{0,18}$/.test(maxFeePerGasWei),
        "invalid_fee_ceiling",
      );
      this.maxFeePerGas = BigInt(maxFeePerGasWei);
    }
    const endpoint = new URL(url);
    requireThat(
      endpoint.protocol === "https:" ||
        (endpoint.protocol === "http:" &&
          ["127.0.0.1", "localhost"].includes(endpoint.hostname)),
      "rpc_tls_required",
    );
    this.source = address(signer.address);
    this.destination = address(destination);
    requireThat(
      this.destination !== this.source && this.destination !== token,
      "invalid_beneficiary",
    );
    this.rpc = createPublicClient({
      chain: sepolia,
      transport: http(url, { retryCount: 0, timeout: 10000 }),
      cacheTime: 0,
    });
  }
  private async network() {
    requireThat((await this.rpc.getChainId()) === chainId, "wrong_network");
  }
  private async estimate(units: bigint) {
    await this.network();
    const [decimals, liquidity] = await Promise.all([
      this.rpc.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "decimals",
      }),
      this.rpc.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [this.source],
      }),
    ]);
    requireThat(decimals === 6, "unexpected_decimals");
    requireThat(liquidity >= units, "insufficient_usdc");
    const call = {
      address: token,
      abi: erc20Abi,
      functionName: "transfer",
      args: [this.destination, units],
      account: this.source,
    } as const;
    const [simulation, estimate, suggested, eth, gasPrice] = await Promise.all([
      this.rpc.simulateContract(call),
      this.rpc.estimateContractGas(call),
      this.rpc.estimateFeesPerGas(),
      this.rpc.getBalance({ address: this.source }),
      this.rpc.getGasPrice(),
    ]);
    requireThat(simulation.result === true, "transfer_restricted");
    const gas = (estimate * 120n + 99n) / 100n;
    requireThat(
      gas <= 200000n && gas * suggested.maxFeePerGas <= 10000000000000000n,
      "test_fee_cap_exceeded",
    );
    const fees = { ...suggested };
    if (
      this.maxFeePerGas !== undefined &&
      suggested.maxFeePerGas > this.maxFeePerGas
    ) {
      const { baseFeePerGas } = await this.rpc.getBlock({ blockTag: "latest" });
      requireThat(
        baseFeePerGas !== null &&
          baseFeePerGas + fees.maxPriorityFeePerGas <= this.maxFeePerGas,
        "network_fee_above_operator_ceiling",
      );
      fees.maxFeePerGas = this.maxFeePerGas;
    }
    const cap = gas * fees.maxFeePerGas;
    requireThat(eth >= cap, "insufficient_gas");
    return {
      gas,
      fees,
      cap,
      liquidity,
      estimatedFee:
        estimate *
        (gasPrice < fees.maxFeePerGas ? gasPrice : fees.maxFeePerGas),
    };
  }
  async quote(units: bigint) {
    const result = await this.estimate(units);
    return {
      liquidity: String(result.liquidity),
      estimatedFeeWei: String(result.estimatedFee),
      feeCapWei: String(result.cap),
    };
  }
  async prepare(terms: Terms): Promise<Signed> {
    requireThat(
      terms.destination === this.destination && terms.source === this.source,
      "beneficiary_or_signer_changed",
    );
    const units = BigInt(terms.units);
    const { gas, fees, cap } = await this.estimate(units);
    requireThat(cap <= BigInt(terms.feeCapWei), "quoted_fee_exceeded");
    const [nonce, confirmed] = await Promise.all(
      ["pending", "latest"].map((tag) =>
        this.rpc.getTransactionCount({
          address: this.source,
          blockTag: tag as "pending" | "latest",
        }),
      ),
    );
    requireThat(
      nonce !== undefined && nonce === confirmed,
      "signer_has_pending_transaction",
    );
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [this.destination, units],
    });
    const request = {
      type: "eip1559",
      chainId,
      nonce,
      gas,
      maxFeePerGas: fees.maxFeePerGas,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      to: token,
      data,
      value: 0n,
    } as const;
    const raw = await this.signer.sign(request);
    requireThat(isFeeMarketTransaction(raw), "unexpected_transaction_type");
    const decoded = parseTransaction(raw);
    requireThat(
      decoded.type === "eip1559" &&
        decoded.chainId === chainId &&
        decoded.nonce === nonce &&
        decoded.to &&
        getAddress(decoded.to) === token &&
        decoded.data === data &&
        (decoded.value ?? 0n) === 0n &&
        decoded.gas === gas &&
        decoded.maxFeePerGas === fees.maxFeePerGas &&
        decoded.maxPriorityFeePerGas === fees.maxPriorityFeePerGas &&
        (await recoverTransactionAddress({ serializedTransaction: raw })) ===
          this.source,
      "signed_intent_mismatch",
    );
    return { raw, hash: keccak256(raw), nonce };
  }
  async broadcast(raw: Hex) {
    await this.network();
    return this.rpc.sendRawTransaction({ serializedTransaction: raw });
  }
  async observe(tx: Signed, terms: Terms): Promise<Observation> {
    await this.network();
    const receipt = await this.rpc
      .getTransactionReceipt({ hash: tx.hash })
      .catch((error) => {
        if (error instanceof TransactionReceiptNotFoundError) return null;
        throw error;
      });
    if (!receipt) {
      const count = await this.rpc.getTransactionCount({
        address: this.source,
        blockTag: "finalized",
      });
      return count > tx.nonce
        ? { kind: "break", reason: "finalized_nonce_consumed_without_receipt" }
        : { kind: "pending", reason: "receipt_missing" };
    }
    const finalized = await this.rpc.getBlock({ blockTag: "finalized" });
    const canonical = await this.rpc.getBlock({
      blockNumber: receipt.blockNumber,
    });
    if (canonical.hash !== receipt.blockHash)
      return { kind: "break", reason: "noncanonical_receipt" };
    if (receipt.blockNumber > finalized.number)
      return { kind: "pending", reason: "awaiting_finality" };
    if (
      receipt.transactionHash !== tx.hash ||
      receipt.from.toLowerCase() !== terms.source.toLowerCase() ||
      receipt.to?.toLowerCase() !== token.toLowerCase()
    )
      return { kind: "break", reason: "receipt_identity_mismatch" };
    const anchor = {
      block: String(receipt.blockNumber),
      blockHash: receipt.blockHash,
    };
    if (receipt.status === "reverted") return { kind: "reverted", ...anchor };
    if (receipt.status !== "success")
      return { kind: "break", reason: "unrecognized_receipt_status" };
    const logs = receipt.logs.filter(
      (log) =>
        log.address.toLowerCase() === token.toLowerCase() &&
        log.topics[0] ===
          "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
    );
    if (logs.length !== 1)
      return { kind: "break", reason: "transfer_event_count" };
    const log = logs[0]!;
    const event = decodeEventLog({
      abi: erc20Abi,
      eventName: "Transfer",
      topics: log.topics,
      data: log.data,
    });
    if (
      log.removed ||
      log.transactionHash !== tx.hash ||
      log.blockHash !== receipt.blockHash ||
      event.args.from.toLowerCase() !== terms.source.toLowerCase() ||
      event.args.to.toLowerCase() !== terms.destination.toLowerCase() ||
      event.args.value !== BigInt(terms.units)
    )
      return { kind: "break", reason: "transfer_event_mismatch" };
    return {
      kind: "verified",
      ...anchor,
      logIndex: log.logIndex,
      feeWei: String(receipt.gasUsed * receipt.effectiveGasPrice),
    };
  }
}

function isFeeMarketTransaction(bytes: Hex): bytes is `0x02${string}` {
  return bytes.startsWith("0x02");
}
