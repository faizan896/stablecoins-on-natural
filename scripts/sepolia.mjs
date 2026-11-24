// Private test instance. Only public addresses and balances leave this script.
import { mkdir, writeFile, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { parseEnv } from "node:util";
import {
  createPublicClient,
  erc20Abi,
  http,
  formatEther,
  formatUnits,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
const dir = join(homedir(), ".local", "share", "natural-rail-sepolia");
await mkdir(dir, { recursive: true, mode: 0o700 });
if ((await stat(dir)).mode & 0o077)
  throw Error("Testnet directory must be owner-only");
async function dedicated(name) {
  const path = join(dir, name);
  try {
    await writeFile(path, generatePrivateKey(), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  if ((await stat(path)).mode & 0o077)
    throw Error("Unsafe test key permissions");
  return privateKeyToAccount((await readFile(path, "utf8")).trim()).address;
}
const source = await dedicated("sender.key"),
  destination = await dedicated("recipient.key");
const database = new URL(process.env.DATABASE_URL);
database.pathname = "/rail_sepolia";
const path = join(dir, "testnet.env");
try {
  await writeFile(
    path,
    [
      "RAIL_MODE=testnet",
      "TESTNET_AUTHORIZATION=ALLOW_SEPOLIA_TEST_TOKENS",
      "BIND=127.0.0.1",
      "PORT=3975",
      "DATABASE_URL=" + database,
      "SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com",
      "SIGNER_KEY_FILE=" + join(dir, "sender.key"),
      "CONTRACTOR_ADDRESS=" + destination,
      "AGENT_TOKEN=" + randomBytes(32).toString("hex"),
      "OPERATOR_TOKEN=" + randomBytes(32).toString("hex"),
      "",
    ].join("\n"),
    { flag: "wx", mode: 0o600 },
  );
} catch (e) {
  if (e.code !== "EEXIST") throw e;
}
const config = parseEnv(await readFile(path, "utf8"));
const client = createPublicClient({
  chain: sepolia,
  transport: http(config.SEPOLIA_RPC_URL, { timeout: 12000, retryCount: 1 }),
});
const chainId = await client.getChainId();
if (chainId !== 11155111) throw Error("Wrong chain");
const contract = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
const block = await client.getBlock({ blockTag: "finalized" });
const balance = (owner, blockNumber = block.number) =>
  client.readContract({
    address: contract,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
    blockNumber,
  });
const [wei, units, recipientUnits, decimals] = await Promise.all([
  client.getBalance({ address: source, blockNumber: block.number }),
  balance(source),
  balance(destination),
  client.readContract({
    address: contract,
    abi: erc20Abi,
    functionName: "decimals",
  }),
]);
if (decimals !== 6) throw Error("Unexpected token decimals");
const tip = await client.getBlock({ blockTag: "latest" });
const [tipWei, tipUnits] = await Promise.all([
  client.getBalance({ address: source, blockNumber: tip.number }),
  balance(source, tip.number),
]);
const data = {
  environment: "public_sepolia",
  checkedAt: new Date().toISOString(),
  chainId,
  contract,
  source,
  destination,
  decimals,
  finalizedBlock: String(block.number),
  blockHash: block.hash,
  eth: formatEther(wei),
  usdc: formatUnits(units, 6),
  recipientUnits: String(recipientUnits),
  proposedUnits: "500000",
  latest: {
    block: String(tip.number),
    hash: tip.hash,
    eth: formatEther(tipWei),
    usdc: formatUnits(tipUnits, 6),
  },
  funding:
    tipUnits < 500000n || tipWei === 0n
      ? "funding_required"
      : units < 500000n || wei === 0n
        ? "deposit_awaiting_finality"
        : "funded_check_fee_quote",
};
await writeFile(
  join(dir, "funding.json"),
  JSON.stringify(data, null, 2) + "\n",
  { mode: 0o600 },
);
console.log(JSON.stringify(data, null, 2));
