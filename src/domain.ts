import { z } from "zod";
import {
  getAddress,
  isAddress,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";

export const token = getAddress("0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238");
export const chainId = 11155111;
export const walletId = "wal_" + "1".repeat(32);
export const agentId = "agt_" + "2".repeat(32);
export const simSender = getAddress("0x" + "1".repeat(40));
export const simRecipient = getAddress("0x" + "2".repeat(40));
export const hardLimit = 1000n; // cents, small independent test-only ceiling
export const inventory = 10000n; // cents, synthetic payer budget

export class Fault extends Error {
  constructor(
    readonly code: string,
    readonly status = 409,
  ) {
    super(code);
  }
}
export function requireThat(
  condition: unknown,
  code: string,
  status = 409,
): asserts condition {
  if (!condition) throw new Fault(code, status);
}
export function address(value: string): Address {
  requireThat(
    isAddress(value) && getAddress(value) !== zeroAddress,
    "invalid_address",
    400,
  );
  return getAddress(value);
}
export const ref = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const attributes = z
  .object({
    amount: z.number().int().positive().safe(),
    currency: z.literal("USD").default("USD"),
    walletId: z.literal(walletId),
    counterparty: z
      .object({
        type: z.literal("handle"),
        value: z.enum(["@contractor-ca", "@vendor-us", "@unverified"]),
      })
      .strict(),
  })
  .strict();
export const instruction = z
  .object({ data: z.object({ attributes }).strict() })
  .strict();
export type Instruction = z.infer<typeof instruction>;
export function mcpToCents(amount: string, currency: string): bigint {
  requireThat(
    currency === "USD" && /^(0|[1-9][0-9]{0,12})\.[0-9]{2}$/.test(amount),
    "invalid_mcp_amount",
    400,
  );
  const cents = BigInt(amount.replace(".", ""));
  requireThat(cents > 0n, "invalid_mcp_amount", 400);
  return cents;
}
export type Payee = Instruction["data"]["attributes"]["counterparty"]["value"];
type Check =
  | "identity"
  | "sanctions"
  | "addressRisk"
  | "monitoring"
  | "jurisdiction"
  | "travelRule"
  | "spendLimit";
type Verdict = "pass" | "deny" | "unknown" | "not_applicable";
export type PolicyDecision = {
  eligible: boolean;
  reason: string;
  checks: Record<Check, Verdict>;
};
export interface Compliance {
  assess(payee: Payee, cents: bigint): PolicyDecision;
}
export const fixturePolicy: Compliance = {
  assess(payee, cents) {
    // Synthetic verdicts; no external identity, analytics or sanctions provider.
    const checks: Record<Check, Verdict> = {
      identity: payee === "@unverified" ? "unknown" : "pass",
      sanctions: "pass",
      addressRisk: payee === "@vendor-us" ? "not_applicable" : "pass",
      monitoring: "pass",
      jurisdiction: "pass",
      travelRule: "not_applicable",
      spendLimit: cents <= hardLimit ? "pass" : "deny",
    };
    const eligible = Object.values(checks).every(
      (v) => v === "pass" || v === "not_applicable",
    );
    const reason = eligible
      ? "fixture_checks_only"
      : checks.identity === "unknown"
        ? "beneficiary_unverified"
        : "test_exposure_cap";
    return { eligible, reason, checks };
  },
};
export type Mode = "simulation" | "testnet";
export type Terms = {
  source: Address;
  destination: Address;
  units: string;
  feeCapWei: string;
};
export type Signed = { hash: Hex; raw: Hex; nonce: number };
export type Observation =
  | { kind: "pending"; reason: string }
  | { kind: "break"; reason: string }
  | { kind: "reverted"; block: string; blockHash: Hex }
  | {
      kind: "verified";
      block: string;
      blockHash: Hex;
      logIndex: number;
      feeWei: string;
    };
export interface Transport {
  mode: Mode;
  source: Address;
  destination: Address;
  quote(
    units: bigint,
  ): Promise<{ liquidity: string; estimatedFeeWei: string; feeCapWei: string }>;
  prepare(terms: Terms, leg: string): Promise<Signed>;
  broadcast(raw: Hex): Promise<Hex>;
  observe(tx: Signed, terms: Terms): Promise<Observation>;
}
export type Quote = {
  rail: "usdc" | "domestic_bank" | "none";
  reason: string;
  eligibility: string;
  mockChecks: PolicyDecision["checks"];
  expiresAt: string;
  asset: "USDC" | "USD";
  network: string | null;
  feeCapWei: string | null;
  liquidityUnits: string | null;
  estimatedFeeWei: string | null;
  settlementWindow: string;
  destination: Address | null;
  source: Address | null;
  units: string | null;
};
export function termsOf(q: Quote): Terms {
  requireThat(
    q.source && q.destination && q.units && q.feeCapWei !== null,
    "missing_terms",
  );
  return {
    source: q.source,
    destination: q.destination,
    units: q.units,
    feeCapWei: q.feeCapWei,
  };
}
export async function route(
  rail: Transport,
  policy: Compliance,
  payee: Payee,
  cents: bigint,
): Promise<Quote> {
  const check = policy.assess(payee, cents);
  const base: Quote = {
    rail: "none",
    reason: check.reason,
    eligibility: check.reason,
    mockChecks: check.checks,
    estimatedFeeWei: null,
    expiresAt: new Date(Date.now() + 300000).toISOString(),
    asset: "USD",
    network: null,
    feeCapWei: null,
    liquidityUnits: null,
    settlementWindow: "Bank quote required",
    source: null,
    destination: null,
    units: null,
  };
  if (!check.eligible) return base;
  if (payee === "@vendor-us")
    return {
      ...base,
      rail: "domestic_bank",
      reason: "US beneficiary requires USD in bank account",
    };
  const units = cents * 10000n;
  const q = await rail.quote(units);
  if (BigInt(q.liquidity) < units)
    return {
      ...base,
      reason: "insufficient_usdc",
      liquidityUnits: q.liquidity,
    };
  return {
    ...base,
    rail: "usdc",
    reason: "Canadian fixture accepts USDC directly; no fiat payout requested",
    asset: "USDC",
    network:
      rail.mode === "simulation" ? "simulated-sepolia" : "ethereum-sepolia",
    source: rail.source,
    destination: rail.destination,
    estimatedFeeWei: q.estimatedFeeWei,
    feeCapWei: q.feeCapWei,
    liquidityUnits: q.liquidity,
    units: String(units),
    settlementWindow:
      rail.mode === "simulation"
        ? "Next successful reconciliation (simulated)"
        : "After inclusion and finalized checkpoint; ordinarily minutes, unbounded during stalls",
  };
}
