import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Box,
  Check,
  ChevronRight,
  CircleHelp,
  CirclePlus,
  Clock3,
  Database,
  FlaskConical,
  GitBranch,
  Layers3,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  Network,
  PanelsTopLeft,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Search,
  Server,
  ShieldCheck,
  Terminal,
  Wallet,
  X,
} from "lucide-react";
import {
  Env,
  Heading,
  KV,
  NetworkMap,
  Pill,
  Transactions,
  fmt,
  labels,
  money,
  names,
  nav,
  request,
  short,
  units,
} from "./shared";
import { Lab } from "./lab";
import "./style.css";
const links = [
  ["overview", "Overview", LayoutDashboard],
  ["create", "Create payment", CirclePlus],
  ["lab", "Recovery lab", FlaskConical],
  ["explorer", "Explorer", Layers3],
];
function App() {
  const [route, setRoute] = useState(location.hash.slice(1) || "overview"),
    [data, set] = useState(null),
    [error, err] = useState(""),
    [menu, toggle] = useState(false),
    [pair, pairing] = useState(false);
  const load = useCallback(async () => {
    try {
      const d = await request("overview");
      set(d);
      err("");
    } catch (e) {
      err(e.message);
    }
  }, []);
  useEffect(() => {
    load();
    const i = setInterval(load, 5000);
    const fn = () => {
      setRoute(location.hash.slice(1) || "overview");
      toggle(false);
      scrollTo(0, 0);
    };
    window.addEventListener("hashchange", fn);
    return () => {
      clearInterval(i);
      window.removeEventListener("hashchange", fn);
    };
  }, [load]);
  const [view, environment, id] = route.split("/");
  const section =
    links.find((x) => x[0] === view)?.[1] ??
    (view === "payment" ? "Payment details" : "Environments");
  return (
    <div className="shell">
      <aside className={menu ? "sidebar open" : "sidebar"}>
        <div className="brand">
          <span className="brandmark">
            <Route size={23} />
          </span>
          <div>
            Rail Console<small>Engineering workspace</small>
          </div>
        </div>
        <div className="side-label">WORKSPACE</div>
        <nav>
          {links.map(([key, name, Icon]) => (
            <a
              className={
                view === key || (key === "explorer" && view === "payment")
                  ? "active"
                  : ""
              }
              href={"#" + key}
              key={key}
            >
              <Icon size={18} />
              {name}
            </a>
          ))}
        </nav>
        <div className="side-label">ENVIRONMENTS</div>
        <nav>
          {Object.entries(names).map(([key, name]) => (
            <a
              href={"#environment/" + key}
              key={key}
              className={
                view === "environment" && environment === key ? "active" : ""
              }
            >
              <i className={"env-dot " + key} />
              {name}
            </a>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="proto">
            <GitBranch size={15} />
            Independent prototype
          </div>
          <button onClick={() => pairing(true)}>
            <span className="avatar">
              <Terminal size={17} />
            </span>
            <div>
              {data?.operator ? "Fixture operator" : "Fixture agent"}
              <small>
                {data?.operator ? "Browser paired" : "Operator pairing"}
              </small>
            </div>
            <ChevronRight size={15} />
          </button>
        </div>
      </aside>
      <main>
        <header>
          <button
            className="hamb"
            onClick={() => toggle(!menu)}
            aria-label="Toggle navigation"
          >
            <Menu />
          </button>
          <span>Workspace</span>
          <ChevronRight size={14} />
          <strong>{section}</strong>
          <span className={"live " + (error ? "down" : "")}>
            <i />
            {error ? "Service issue" : data ? "Connected" : "Connecting"}
          </span>
        </header>
        <div className="content">
          {error && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          {!data ? (
            <div className="empty">Connecting to the settlement service…</div>
          ) : view === "overview" ? (
            <Overview d={data} />
          ) : view === "create" ? (
            <Create d={data} refresh={load} initial={environment} />
          ) : view === "lab" ? (
            <Lab overview={data} refresh={load} />
          ) : view === "explorer" ? (
            <Explorer d={data} />
          ) : view === "payment" ? (
            <Payment
              key={id}
              d={data}
              env={environment}
              id={id}
              refresh={load}
              pair={() => pairing(true)}
            />
          ) : (
            <Environment env={environment} d={data} />
          )}
        </div>
      </main>
      {pair && (
        <div className="shade">
          <div className="dialog" role="dialog" aria-label="Operator pairing">
            <button
              className="dismiss"
              onClick={() => pairing(false)}
              aria-label="Close"
            >
              <X size={18} />
            </button>
            <LockKeyhole />
            <h2>Operator pairing</h2>
            <p>
              Run this command in the project terminal to authorize this browser
              for two hours.
            </p>
            <code>npm run console:pair -- {data?.pairCode}</code>
            <button
              onClick={async () => {
                await load();
                pairing(false);
              }}
            >
              Check pairing
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
function Overview({ d }) {
  const settled = d.payments.filter((p) => p.state === "settled"),
    review = d.payments.filter((p) => p.state === "requires_reconciliation");
  const stats = [
    [
      "Payment requests",
      d.payments.length,
      "Recorded across environments",
      Layers3,
    ],
    [
      "Settled payments",
      settled.length,
      "Confirmed by reconciliation",
      ShieldCheck,
    ],
    ["Under review", review.length, "Awaiting evidence", Activity],
  ];
  return (
    <>
      <Heading
        title="Settlement overview"
        sub="Payment activity and rail health across your test environments."
        action={
          <button onClick={() => nav("create")}>
            <Plus size={16} />
            Create payment
          </button>
        }
      />
      <div className="metrics">
        {stats.map(([name, value, desc, Icon]) => (
          <section key={name}>
            <div>
              {name}
              <Icon size={17} />
            </div>
            <strong>{value}</strong>
            <small>{desc}</small>
          </section>
        ))}
      </div>
      <div className="feature">
        <div>
          <div className="feature-label">
            <FlaskConical size={14} />
            RECOVERY LAB
          </div>
          <h2>Trace a lost acknowledgement</h2>
          <p>
            Mine a transfer, restart the API, and verify a single settlement.
          </p>
          <button className="light" onClick={() => nav("lab")}>
            Open recovery lab <ArrowRight size={15} />
          </button>
        </div>
        <NetworkMap />
      </div>
      <section className="panel">
        <div className="panel-title">
          <Layers3 />
          Recent payments
          <button className="link" onClick={() => nav("explorer")}>
            View all <ArrowRight size={14} />
          </button>
        </div>
        <Transactions rows={d.payments.slice(0, 5)} />
      </section>
      <div className="columns">
        <section className="panel">
          <div className="panel-title">
            <Radio />
            Service health
          </div>
          <dl className="pad">
            {[
              ["Simulation API", d.services.simulation],
              ["Local EVM API", d.services.local],
              ["PostgreSQL", d.services.postgres],
            ].map(([name, ok]) => (
              <KV key={name} name={name}>
                <span className={"status " + (ok ? "good" : "")}>
                  {ok ? "Online" : "Unavailable"}
                </span>
              </KV>
            ))}
          </dl>
        </section>
        <section className="panel">
          <div className="panel-title">
            <GitBranch />
            Route selections
          </div>
          <dl className="pad">
            {[
              ["USDC settlement", "usdc"],
              ["Domestic bank handoff", "domestic_bank"],
              ["Blocked", "none"],
            ].map(([label, key]) => (
              <KV key={key} name={label}>
                {d.payments.filter((p) => p.route === key).length}
              </KV>
            ))}
          </dl>
        </section>
      </div>
    </>
  );
}
function Explorer({ d }) {
  const [filter, set] = useState("all"),
    [query, q] = useState("");
  return (
    <>
      <Heading
        title="Transaction explorer"
        sub="Inspect recorded payment instructions and settlement evidence."
      />
      <section className="panel">
        <div className="toolbar">
          <label className="search">
            <Search size={16} />
            <input
              placeholder="Search ID, leg or beneficiary"
              value={query}
              onChange={(e) => q(e.target.value)}
            />
          </label>
          <select
            aria-label="Filter environment"
            value={filter}
            onChange={(e) => set(e.target.value)}
          >
            <option value="all">All environments</option>
            {Object.entries(names).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <Transactions
          rows={d.payments.filter(
            (p) =>
              (filter === "all" || p.environment === filter) &&
              [p.id, p.leg, p.payee, p.hash]
                .join(" ")
                .toLowerCase()
                .includes(query.toLowerCase()),
          )}
        />
      </section>
    </>
  );
}
function Create({ d, refresh, initial }) {
  const [env, setenv] = useState(names[initial] ? initial : "simulation"),
    [payee, setpayee] = useState("@contractor-ca"),
    [amount, setamount] = useState("3.50"),
    [busy, wait] = useState(false),
    [error, err] = useState("");
  const stable = useRef(crypto.randomUUID());
  async function quote(e) {
    e.preventDefault();
    wait(true);
    err("");
    try {
      if (!/^\d+(\.\d{1,2})?$/.test(amount))
        throw Error("Enter an amount in dollars and cents");
      const [whole, cents = ""] = amount.split(".");
      const p = await request(env + "/payments", {
        csrf: d.csrf,
        body: {
          agent: d.agent,
          requestId: stable.current,
          beneficiary: payee,
          amount: whole + "." + cents.padEnd(2, "0"),
        },
      });
      await refresh();
      nav("payment/" + env + "/" + p.id);
    } catch (e) {
      err(e.message);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Heading
        title="Create payment"
        sub="Request a quote for a fixture beneficiary before authorizing a transfer."
      />
      <div className="columns wide">
        <form
          className="panel form"
          onSubmit={quote}
          onChange={() => {
            stable.current = crypto.randomUUID();
          }}
        >
          <div className="panel-title">
            <Route />
            Payment instruction
          </div>
          <div className="pad">
            <label>
              Environment
              <select value={env} onChange={(e) => setenv(e.target.value)}>
                {Object.entries(names).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Fixture agent
              <select>
                <option>Contractor payment agent</option>
              </select>
            </label>
            <label>
              Beneficiary
              <select value={payee} onChange={(e) => setpayee(e.target.value)}>
                <option value="@contractor-ca">
                  Canadian contractor · USDC
                </option>
                <option value="@vendor-us">US vendor · Bank USD</option>
                <option value="@unverified">Unverified beneficiary</option>
              </select>
            </label>
            <label>
              Payment amount (USD)
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setamount(e.target.value)}
                required
              />
            </label>
            {error && (
              <div role="alert" className="error">
                {error}
              </div>
            )}
            {env === "public" && !d.services.public ? (
              <p>
                Public execution is disabled. Check funding in the Public
                testnet view.
              </p>
            ) : null}
            <button disabled={busy || !d.services[env]}>
              {busy ? "Requesting…" : "Request quote"}
              <ArrowRight size={16} />
            </button>
          </div>
        </form>
        <section className="panel compact">
          <div className="panel-title">
            <ShieldCheck />
            Execution controls
          </div>
          <dl className="pad">
            <KV name="Grant">One fixture wallet</KV>
            <KV name="Payment limit">$10.00</KV>
            <KV name="Authorization">Paired operator</KV>
            <KV name="Environment">
              <Env value={env} />
            </KV>
          </dl>
        </section>
      </div>
    </>
  );
}
function Payment({ d, env, id, refresh, pair }) {
  const [p, set] = useState(null),
    [error, err] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    let live = true;
    request(env + "/payments/" + id)
      .then((v) => live && set(v))
      .catch((e) => live && err(e.message));
    return () => {
      live = false;
    };
  }, [env, id, d.at]);
  async function act(cmd) {
    wait(true);
    err("");
    try {
      set(
        await request(env + "/payments/" + id + "/" + cmd, {
          csrf: d.csrf,
          body: cmd === "approve" ? { approvalRef: p.approvalRef } : {},
        }),
      );
      await refresh();
    } catch (e) {
      err(e.message);
    } finally {
      wait(false);
    }
  }
  if (!p) return <div className="empty">{error || "Loading payment…"}</div>;
  const cmd =
    p.state === "awaiting_authorization"
      ? "approve"
      : p.state === "reserved"
        ? "execute"
        : p.hash && p.state !== "failed"
          ? "reconcile"
          : null;
  return (
    <>
      <Heading
        title="Payment lifecycle"
        sub={p.leg}
        action={<Env value={env} />}
      />
      <section className="payment-head">
        <div>
          <small>{p.payee}</small>
          <h2>
            {money(p.cents)} <span>USD</span>
          </h2>
          <Pill state={p.state} />
        </div>
        <div className="action-wrap">
          {cmd &&
            !p.archived &&
            (d.operator ? (
              <button disabled={busy} onClick={() => act(cmd)}>
                {
                  {
                    approve: "Approve quote",
                    execute: "Execute payment",
                    reconcile:
                      p.state === "settled"
                        ? "Recheck receipt"
                        : "Reconcile payment",
                  }[cmd]
                }
                <ArrowRight size={15} />
              </button>
            ) : (
              <button onClick={pair}>
                <LockKeyhole size={15} />
                Pair operator
              </button>
            ))}
          <small>
            {p.archived
              ? env === "public"
                ? "Verified public testnet receipt"
                : "Archived local evidence"
              : p.outcome}
          </small>
        </div>
      </section>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <div className="columns">
        <section className="panel">
          <div className="panel-title">
            <Activity />
            Lifecycle events
          </div>
          <ol className="steps">
            {p.trace.map((t, i) => (
              <li className="complete" key={i}>
                <b>
                  <Check size={13} />
                </b>
                <div>
                  <strong>{labels[t.state] ?? t.state}</strong>
                  <small>
                    {t.reason?.replaceAll("_", " ") ?? "Transition recorded"}
                  </small>
                </div>
                <time>{fmt(t.at)}</time>
              </li>
            ))}
          </ol>
        </section>
        <div>
          <section className="panel">
            <div className="panel-title">
              <GitBranch />
              Route decision
            </div>
            <dl className="pad">
              <KV name="Selected rail">{p.quote.rail}</KV>
              <KV name="Decision">{p.quote.reason}</KV>
              <KV name="Token units">{p.quote.units}</KV>
              <KV name="Fee ceiling (wei)">{p.quote.feeCapWei}</KV>
              <KV name="Quote expiry">{p.quote.expiresAt}</KV>
            </dl>
          </section>
          <section className="panel">
            <div className="panel-title">
              <Database />
              Settlement evidence
            </div>
            <dl className="pad">
              <KV name="Transaction">{p.hash}</KV>
              <KV name="Receipt block">{p.receipt?.block}</KV>
              <KV name="Transfer log">{p.receipt?.logIndex}</KV>
              <KV name="Actual gas (wei)">{p.receipt?.feeWei}</KV>
              <KV name="Reconciled at">{p.receipt?.recordedAt}</KV>
              <KV name="Confirmed amount">
                {p.receipt
                  ? units(p.receipt.units) + " " + p.receipt.asset
                  : null}
              </KV>
              <KV name="Reservation">
                {p.consumed ? "Consumed" : p.held ? "Held" : "None"}
              </KV>
              <KV name="Explorer">
                {env === "public" ? (
                  p.hash ? (
                    <a
                      href={"https://sepolia.etherscan.io/tx/" + p.hash}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View on Etherscan ↗
                    </a>
                  ) : (
                    "Awaiting submission"
                  )
                ) : (
                  "Local evidence only"
                )}
              </KV>
            </dl>
          </section>
        </div>
      </div>
      <section className="panel">
        <div className="panel-title">
          <Terminal />
          Identifiers
        </div>
        <dl className="pad">
          {[
            ["Payment ID", p.id],
            ["Execution instance", p.instance],
            ["Idempotency key", p.idempotencyKey],
            ["Agent", p.agent],
            ["Wallet", p.wallet],
            [
              "Quote approval reference",
              p.approvalRef ?? p.evidence?.approval.approvalRef,
            ],
            ["Source", p.quote.source],
            ["Destination", p.quote.destination],
            ["Canonical block", p.receipt?.blockHash],
          ].map(([k, v]) => (
            <KV key={k} name={k}>
              {v}
            </KV>
          ))}
        </dl>
      </section>
    </>
  );
}
function Environment({ d, env }) {
  const f = d.funding;
  return (
    <>
      <Heading
        title={names[env] ?? "Environments"}
        sub={
          env === "local"
            ? "Isolated Anvil execution with a six-decimal fixture token."
            : env === "simulation"
              ? "Deterministic transfer records in PostgreSQL."
              : "Ethereum Sepolia · Circle test USDC"
        }
        action={<Env value={env} />}
      />
      {env === "public" ? (
        <section className="panel">
          <div className="panel-title">
            <Network />
            Public network funding
          </div>
          <dl className="pad">
            <KV name="Execution">
              {d.services.public
                ? "Private local operator enabled"
                : "Disabled in shared preview"}
            </KV>
            <KV name="Last finalized check">{f.checkedAt}</KV>
            <KV name="Chain ID">{f.chainId}</KV>
            <KV name="Finalized block">{f.finalizedBlock}</KV>
            <KV name="USDC contract">{f.contract}</KV>
            <KV name="Test sender">{f.source}</KV>
            <KV name="Finalized test USDC">{f.usdc}</KV>
            <KV name="Finalized Sepolia ETH">{f.eth}</KV>
            {f.latest && (
              <>
                <KV name="Latest block">{f.latest.block}</KV>
                <KV name="Latest test USDC">{f.latest.usdc}</KV>
                <KV name="Latest Sepolia ETH">{f.latest.eth}</KV>
              </>
            )}
            <KV name="Funding check">{f.funding.replaceAll("_", " ")}</KV>
          </dl>
        </section>
      ) : null}
      <section className="panel">
        <div className="panel-title">
          <Layers3 />
          Payments
          <button className="link" onClick={() => nav("create/" + env)}>
            Create payment <Plus size={14} />
          </button>
        </div>
        <Transactions rows={d.payments.filter((p) => p.environment === env)} />
      </section>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
