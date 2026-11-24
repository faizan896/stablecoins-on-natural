import {
  ArrowUpRight,
  CheckCircle2,
  CircleDot,
  Network,
  SlidersHorizontal,
} from "lucide-react";
export const names = {
  simulation: "Simulation",
  local: "Local EVM",
  public: "Public testnet",
};
export const labels = {
  created: "Created",
  validating: "Validating",
  awaiting_authorization: "Awaiting approval",
  approved: "Approved",
  reserved: "Reserved",
  signed: "Signed",
  submitted: "Submitted",
  pending_confirmation: "Confirming",
  requires_reconciliation: "Under review",
  settled: "Settled",
  cancelled: "Cancelled",
  domestic_handoff: "Bank handoff",
  failed: "Failed",
};
export const fmt = (x) =>
  new Date(x).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
export const short = (s) => (s ? s.slice(0, 8) + "…" + s.slice(-6) : "—");
export const money = (c) => {
  const n = BigInt(c ?? 0);
  return "$" + String(n / 100n) + "." + String(n % 100n).padStart(2, "0");
};
export const units = (n) =>
  n == null
    ? "—"
    : (BigInt(n) / 1000000n).toString() +
      "." +
      String(BigInt(n) % 1000000n)
        .padStart(6, "0")
        .replace(/0{1,4}$/, "");
export const nav = (path) => {
  window.location.hash = path;
};
export async function request(path, { body, csrf } = {}) {
  const response = await fetch("/api/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers:
      body === undefined
        ? {}
        : { "content-type": "application/json", "x-rail-csrf": csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? "Request failed");
  return data;
}
export function Pill({ state }) {
  return (
    <span
      className={
        "pill " +
        (state === "settled"
          ? "green"
          : [
                "requires_reconciliation",
                "awaiting_authorization",
                "failed",
              ].includes(state)
            ? "amber"
            : "blue")
      }
    >
      <i />
      {labels[state] ?? state}
    </span>
  );
}
export function Env({ value }) {
  return (
    <span className={"env " + value}>
      <i />
      {names[value]}
    </span>
  );
}
export function Heading({ title, sub, action }) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {action}
    </div>
  );
}
export function KV({ name, children }) {
  return (
    <div className="kv">
      <dt>{name}</dt>
      <dd>{children ?? "—"}</dd>
    </div>
  );
}
export function Transactions({ rows }) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {[
              "Payment / beneficiary",
              "Environment",
              "Route",
              "Amount",
              "Status",
              "",
            ].map((s, i) => (
              <th key={i}>{s}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr
              key={p.id}
              onClick={() => nav("payment/" + p.environment + "/" + p.id)}
            >
              <td>
                <a
                  className="strong"
                  href={"#payment/" + p.environment + "/" + p.id}
                >
                  {p.payee}
                </a>
                <small className="mono">
                  {p.leg.length > 26 ? p.leg.slice(0, 25) + "…" : p.leg}
                </small>
              </td>
              <td>
                <Env value={p.environment} />
              </td>
              <td>
                {p.route === "usdc"
                  ? "USDC"
                  : p.route === "domestic_bank"
                    ? "Domestic bank"
                    : "Blocked"}
              </td>
              <td className="mono">{money(p.cents)}</td>
              <td>
                <Pill state={p.state} />
              </td>
              <td>
                <ArrowUpRight size={15} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && (
        <div className="empty">No payments match this view.</div>
      )}
    </div>
  );
}
export function NetworkMap() {
  return (
    <div aria-label="Payment API to EVM to database" className="network-map">
      {[
        [SlidersHorizontal, "API"],
        [Network, "EVM"],
        [CheckCircle2, "LEDGER"],
      ].map(([Icon, label]) => (
        <div key={label}>
          <span>
            <Icon size={21} />
          </span>
          <small>{label}</small>
        </div>
      ))}
    </div>
  );
}
