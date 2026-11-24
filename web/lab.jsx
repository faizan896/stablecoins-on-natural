import { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Check,
  FlaskConical,
  Play,
  ShieldCheck,
} from "lucide-react";
import { Env, Heading, KV, fmt, nav, request, short, units } from "./shared";
const steps = [
  "Prepare payment",
  "Mine transfer & drop acknowledgement",
  "Restart API & replay request",
  "Rebroadcast saved transaction",
  "Reconcile & verify",
];
const checkpoints = ["submit", "restart", "rebroadcast", "reconcile"];
const actions = {
  submit: "Submit & drop acknowledgement",
  restart: "Restart API & replay",
  rebroadcast: "Rebroadcast signed bytes",
  reconcile: "Reconcile 12 times",
};
function Compare({ before, mined, after, events, attempts, state }) {
  const rows = [
    [
      "Recipient balance",
      ...[before, mined, after].map((x) => (x ? units(x.recipientUnits) : "—")),
    ],
    [
      "Sender nonce",
      before?.senderNonce,
      mined?.senderNonce,
      after?.senderNonce,
    ],
    [
      "Settlement postings",
      before?.settlementRows,
      mined?.settlementRows,
      after?.settlementRows,
    ],
  ];
  return (
    <section className="panel">
      <div className="panel-title">
        <Activity />
        Independent checks
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {["Measurement", "Before", "After mining", "Recovered"].map(
                (x) => (
                  <th key={x}>{x}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row[0]}>
                {row.map((v, i) => (
                  <td key={i} className={i ? "mono" : ""}>
                    {v ?? "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="pad">
        <KV name="Transfer events">{events ?? "Awaiting verification"}</KV>
        <KV name="Broadcast attempts">{attempts ?? "—"}</KV>
        <KV name="Final payment state">{state ?? "Awaiting verification"}</KV>
      </dl>
    </section>
  );
}
export function Lab({ overview, refresh }) {
  const [snapshot, set] = useState(null),
    [busy, wait] = useState(false),
    [error, err] = useState(""),
    [sent, sentStep] = useState("");
  useEffect(() => {
    let mounted = true,
      timer;
    async function poll() {
      try {
        const v = await request("lab");
        if (mounted) set(v);
      } catch (e) {
        if (mounted) err(e.message);
      } finally {
        if (mounted) timer = setTimeout(poll, 650);
      }
    }
    poll();
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, []);
  const run = snapshot?.active,
    last = snapshot?.last,
    done = !run && last?.result,
    st = run?.status,
    next = st?.next,
    obs = st?.observation;
  const index = done ? 5 : next ? checkpoints.indexOf(next) + 1 : 0;
  async function act() {
    wait(true);
    err("");
    try {
      if (run) {
        await request("lab/advance", {
          body: { id: run.id, step: next },
          csrf: overview.csrf,
        });
        sentStep(run.id + next);
      } else {
        await request("lab", { body: {}, csrf: overview.csrf });
        sentStep("");
      }
      set(await request("lab"));
      refresh();
    } catch (e) {
      err(e.message);
    } finally {
      wait(false);
    }
  }
  const evidence = done || null,
    payment = obs?.payment;
  return (
    <>
      <Heading
        title="Recovery lab"
        sub="Follow a mined transfer through response loss, restart and settlement."
        action={<Env value="local" />}
      />
      <div className="lab-hero">
        <div className="lab-icon">
          <FlaskConical />
        </div>
        <div>
          <h2>Lost acknowledgement</h2>
          <p>$3.50 contractor payment · Disposable Anvil chain</p>
        </div>
        <button
          className="light"
          disabled={
            busy ||
            !snapshot ||
            (run && (!run.owned || !next || sent === run.id + next))
          }
          onClick={act}
        >
          <Play size={15} />
          {!run
            ? done
              ? "Run again"
              : "Prepare test payment"
            : !run.owned
              ? "Another session is running"
              : (actions[next] ?? "Preparing…")}
        </button>
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {!run && last && !done && (
        <div className="error">
          The last run failed or expired before verification.
        </div>
      )}
      <div className="columns">
        <section className="panel">
          <div className="panel-title">
            <FlaskConical />
            Recovery sequence
          </div>
          <ol className="steps">
            {steps.map((name, i) => (
              <li
                key={name}
                className={
                  i < index ? "complete" : run && i === index ? "current" : ""
                }
              >
                <b>{i < index ? <Check size={14} /> : i + 1}</b>
                <div>
                  <strong>{name}</strong>
                  <small>
                    {i < index
                      ? "Executed and checked"
                      : run && i === index
                        ? "Ready for operator"
                        : "Awaiting execution"}
                  </small>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <Compare
          before={obs?.before ?? evidence?.before}
          mined={obs?.minedBeforeRecovery ?? evidence?.minedBeforeRecovery}
          after={evidence?.after}
          events={evidence?.transferLogs}
          attempts={
            obs?.payloadHashes?.length ??
            evidence?.recovery.signedPayloadHashes.length
          }
          state={evidence?.trace.at(-1).state}
        />
      </div>
      {(run || evidence) && (
        <section className="panel">
          <div className="panel-title">
            <ShieldCheck />
            {evidence ? "Verified settlement receipt" : "Run observations"}
          </div>
          <dl className="pad">
            <KV name="Payment ID">
              {payment?.id ?? evidence?.request.paymentId}
            </KV>
            <KV name="Transaction hash">
              {payment?.hash ?? evidence?.receipt.hash}
            </KV>
            <KV name="Current observation">
              {payment?.reason ?? payment?.state ?? evidence?.outcome}
            </KV>
            {obs?.newProcess && (
              <KV name="Restart">
                New API process returned the original payment ID
              </KV>
            )}
            {(obs?.payloadHashes || evidence) && (
              <KV name="Broadcast hashes">
                {(
                  obs?.payloadHashes ?? evidence.recovery.signedPayloadHashes
                ).map((h, i) => (
                  <span className="block" key={i}>
                    {h}
                  </span>
                ))}
              </KV>
            )}
            {evidence && (
              <KV name="Reconciliation attempts">
                {evidence.recovery.concurrentReconciles}
              </KV>
            )}
          </dl>
          {evidence && (
            <button
              className="text-btn"
              onClick={() => nav("payment/local/" + evidence.request.paymentId)}
            >
              Inspect payment <ArrowRight size={14} />
            </button>
          )}
        </section>
      )}
    </>
  );
}
