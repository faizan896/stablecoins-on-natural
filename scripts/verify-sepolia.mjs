// Read the adapter receipt and verify it against a second, read-only RPC.
import assert from "node:assert/strict";
import { createPublicClient, erc20Abi, http, parseEventLogs } from "viem";
import { sepolia } from "viem/chains";

const id = process.argv[2];
assert.match(id ?? "", /^[a-f0-9-]{36}$/, "Pass the payment UUID");
assert.equal(process.env.RAIL_MODE, "testnet");
const local = "http://127.0.0.1:" + Number(process.env.PORT);
const response = await fetch(local + "/prototype/legs/" + id, {
  headers: { authorization: "Bearer " + process.env.AGENT_TOKEN },
});
assert.equal(response.status, 200);
const payment = await response.json();
assert.equal(payment.state, "settled");
assert.equal(payment.mode, "testnet");
const { receipt, quote } = payment;
const rpcUrl = "https://rpc.sepolia.ethpandaops.io";
const rpc = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
assert.equal(await rpc.getChainId(), 11155111);
const mined = await rpc.getTransactionReceipt({ hash: receipt.hash });
assert.equal(mined.status, "success");
assert.equal(mined.transactionHash, payment.hash);
assert.equal(mined.from.toLowerCase(), quote.source.toLowerCase());
const token = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
assert.equal(mined.to.toLowerCase(), token.toLowerCase());
assert.equal(mined.blockNumber.toString(), receipt.block);
assert.equal(mined.blockHash, receipt.blockHash);
const canonical = await rpc.getBlock({ blockNumber: mined.blockNumber });
const finalized = await rpc.getBlock({ blockTag: "finalized" });
assert.equal(mined.blockHash, canonical.hash);
assert.ok(finalized.number >= mined.blockNumber);
const logs = parseEventLogs({
  abi: erc20Abi,
  eventName: "Transfer",
  logs: mined.logs.filter(
    (log) => log.address.toLowerCase() === token.toLowerCase(),
  ),
});
assert.equal(logs.length, 1);
const event = logs[0];
assert.equal(event.logIndex, receipt.logIndex);
assert.equal(event.args.from.toLowerCase(), quote.source.toLowerCase());
assert.equal(event.args.to.toLowerCase(), quote.destination.toLowerCase());
assert.equal(event.args.value.toString(), receipt.units);
assert.equal(receipt.units, quote.units);
assert.equal(
  (mined.gasUsed * mined.effectiveGasPrice).toString(),
  receipt.feeWei,
);
const balance = (blockNumber) =>
  rpc.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [quote.destination],
    blockNumber,
  });
const before = await balance(mined.blockNumber - 1n);
const after = await balance(mined.blockNumber);
// The demonstration uses a dedicated recipient with no concurrent transfers.
assert.equal(after - before, event.args.value);
console.log(
  JSON.stringify(
    {
      checkedAt: new Date().toISOString(),
      environment: "public_sepolia",
      rpc: rpcUrl,
      chainId: 11155111,
      tokenContract: token,
      explorer: "https://sepolia.etherscan.io/tx/" + payment.hash,
      canonicalBlock: canonical.number,
      canonicalHash: canonical.hash,
      finalizedHead: finalized.number,
      finalizedHash: finalized.hash,
      gasUsed: mined.gasUsed,
      effectiveGasPriceWei: mined.effectiveGasPrice,
      transfer: {
        from: event.args.from,
        to: event.args.to,
        units: event.args.value,
        logIndex: event.logIndex,
      },
      recipient: { priorBlockUnits: before, receiptBlockUnits: after },
      payment,
    },
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
    2,
  ),
);
