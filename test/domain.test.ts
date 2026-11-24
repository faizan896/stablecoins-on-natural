import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fixturePolicy,
  instruction,
  mcpToCents,
  route,
  walletId,
} from "../src/domain.js";
import { SimulatedChain } from "../src/simulation.js";
import { pay } from "./helpers.js";
test("Exact boundary conversions preserve cents and six-decimal USDC", async () => {
  assert.equal(mcpToCents("10.50", "USD"), 1050n);
  for (const value of ["10", "1e2", "0.001", "-0.01", "0.00", "01.00", "1050"])
    assert.throws(() => mcpToCents(value, "USD"));
  assert.throws(() => mcpToCents("10.50", "EUR"));
  const q = await route(
    new SimulatedChain(),
    fixturePolicy,
    "@contractor-ca",
    350n,
  );
  assert.equal(q.units, "3500000");
  assert.equal(q.feeCapWei, "0");
  for (const amount of ["3.50", 1.25, 0, -10, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() =>
      instruction.parse({
        data: { attributes: { ...pay().data.attributes, amount } },
      }),
    );
  }
});
test("Fixture identity, beneficiary and source cannot be overridden", () => {
  const attrs = pay().data.attributes;
  for (const x of [
    { agentId: "other" },
    { destination: "0x123" },
    { walletId: walletId + "0" },
    { customerPartyId: "other" },
    { network: 1 },
    { currency: "EUR" },
  ]) {
    assert.throws(() =>
      instruction.parse({ data: { attributes: { ...attrs, ...x } } }),
    );
  }
});
test("Domestic and denied routes never ask for a chain quote", async () => {
  const c = new SimulatedChain();
  c.quote = async () => {
    throw new Error("unexpected chain access");
  };
  assert.equal(
    (await route(c, fixturePolicy, "@vendor-us", 10n)).rail,
    "domestic_bank",
  );
  assert.equal(
    (await route(c, fixturePolicy, "@unverified", 10n)).rail,
    "none",
  );
  assert.equal(
    (await route(c, fixturePolicy, "@contractor-ca", 1001n)).reason,
    "test_exposure_cap",
  );
});
