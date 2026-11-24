import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import {
  createPublicClient,
  http,
  keccak256,
  encodeAbiParameters,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { chainId, token } from "../src/domain.js";

export async function sparePort() {
  const s = createServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}
export async function startAnvil(t: TestContext) {
  const port = await sparePort(),
    url = "http://127.0.0.1:" + port;
  const child = spawn(
    process.execPath,
    [
      "node_modules/@foundry-rs/anvil/bin.mjs",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--chain-id",
      String(chainId),
      "--accounts",
      "0",
    ],
    { stdio: "ignore" },
  );
  const exit = once(child, "exit");
  t.after(async () => {
    child.kill("SIGTERM");
    await exit;
  });
  const client = createPublicClient({
    transport: http(url, { retryCount: 0 }),
    cacheTime: 0,
  });
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      ready = (await client.getChainId()) === chainId;
    } catch {}
    if (ready) break;
    await delay(50);
  }
  assert.ok(ready, "Anvil started");
  const rpc = async (method: string, params: unknown[]) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const data = await res.json();
    assert.ok(!data.error, method + " failed");
    return data.result;
  };
  const runtime = (await readFile("test/fixture-runtime.hex", "utf8")).trim();
  const slot = (n: bigint) => toHex(n, { size: 32 });
  const storage = (key: Hex, n: bigint) =>
    rpc("anvil_setStorageAt", [token, key, slot(n)]);
  const balanceSlot = (a: Address) =>
    keccak256(
      encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [a, 0n]),
    );
  await rpc("anvil_setCode", [token, runtime]);
  return { url, client, rpc, slot, storage, balanceSlot };
}
