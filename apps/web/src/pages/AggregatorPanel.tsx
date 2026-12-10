import { useState, type FormEvent } from "react";
import {
  getAggregatorStates, setAggregatorAuthorisation, type AggregatorState, type ApiError,
} from "../api.ts";
import { ErrorNotice, Hex } from "../components.tsx";
import { useT } from "../i18n/index.tsx";
import { Link, paths } from "../router.tsx";
import { useApi } from "../useApi.ts";

const AUTO_RETRIES = 3;
const RETRY_DELAY_MS = 3000;
type ChangeState =
  | { kind: "idle" }
  | { kind: "running"; attempt: number }
  | { kind: "uncertain" }
  | { kind: "done"; changed: boolean; retried: boolean }
  | { kind: "failed"; error: ApiError };

type RowProps = {
  applicationId: string;
  aggregator: AggregatorState;
  token: string;
  onChange: () => void;
};

function AggregatorRow({ applicationId, aggregator, token, onChange }: RowProps) {
  const lv = useT();
  const t = lv.aggregators;
  const [reason, setReason] = useState("");
  const [state, setState] = useState<ChangeState>({ kind: "idle" });
  // An unconfirmed change is finished by repeating it; otherwise flip the current state.
  const target = aggregator.pending ? aggregator.pending.authorised : !aggregator.authorised;
  const inputId = `aggregator-reason-${aggregator.id}`;

  async function submit(event: FormEvent) {
    event.preventDefault();
    // Retrying the same change is safe: the API reuses the transaction it signed
    // before broadcasting, as registration does.
    for (let attempt = 1; attempt <= AUTO_RETRIES; attempt++) {
      setState({ kind: "running", attempt });
      const result = await setAggregatorAuthorisation(applicationId, aggregator.id, target, reason.trim(), token);
      if (result.ok) {
        setReason("");
        // After a lost answer the earlier attempt may have made the change, and
        // this one then finds the registry already in the requested state.
        setState({ kind: "done", changed: result.data.changed, retried: attempt > 1 });
        onChange();
        return;
      }
      if (result.error.code !== "UNAVAILABLE" && result.error.code !== "NETWORK") {
        setState({ kind: "failed", error: result.error });
        onChange();
        return;
      }
      if (attempt < AUTO_RETRIES) await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
    setState({ kind: "uncertain" });
    onChange();
  }

  const busy = state.kind === "running";
  const status = aggregator.pending ? "pending" : aggregator.authorised ? "on" : "off";
  return (
    <tr>
      <td className="strong">
        {aggregator.displayName}
        <div className="mono muted"><Hex value={aggregator.id} keep={6} /></div>
      </td>
      <td>
        <span className={status === "pending" ? "tag tag-warn" : `conn conn-${status}`}>{t.states[status]}</span>
        {aggregator.pending && <div className="mono muted"><Hex value={aggregator.pending.transactionHash} keep={6} /></div>}
      </td>
      <td className="cell-actions">
        <form className="inline-form" onSubmit={submit}>
          <label className="visually-hidden" htmlFor={inputId}>{t.reason}</label>
          <input
            id={inputId}
            className="input"
            maxLength={500}
            placeholder={t.reasonPlaceholder}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <button
            className={`button ${target ? "button-primary" : "button-danger"}`}
            type="submit"
            disabled={busy || reason.trim() === ""}
          >
            {target ? t.allow : t.withdraw}
          </button>
        </form>
        {busy && (
          <p className="progress" role="status">
            <span className="spinner" aria-hidden="true" />
            {state.attempt === 1 ? t.running : t.retrying(state.attempt, AUTO_RETRIES)}
          </p>
        )}
        {state.kind === "uncertain" && <div className="notice notice-warn" role="status"><p>{t.uncertain}</p></div>}
        {state.kind === "done" && (
          <p className="muted" role="status">
            {state.changed ? t.done : state.retried ? t.doneEarlier : t.unchanged} <Link to={paths.snapshots}>{t.copies}</Link>
          </p>
        )}
        {state.kind === "failed" && <ErrorNotice error={state.error} />}
      </td>
    </tr>
  );
}

/**
 * Verifier view of an active name: which SMS companies (aggregators) may send
 * with it. The states come from the registry itself; operators see a change
 * once their sync workers copy it.
 */
export function AggregatorPanel({ applicationId, token, onChange }: { applicationId: string; token: string; onChange: () => void }) {
  const lv = useT();
  const t = lv.aggregators;
  const states = useApi((signal) => getAggregatorStates(applicationId, token, signal), [applicationId, token]);

  function changed() {
    void states.reload();
    onChange();
  }

  return (
    <section className="panel">
      <header className="panel-header">
        <h2>{t.title}</h2>
      </header>
      <p className="panel-intro muted">{t.intro}</p>
      {states.error && <ErrorNotice error={states.error} />}
      {states.data && (
        <div className="table-wrap" tabIndex={0}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.columns.aggregator}</th>
                <th scope="col">{t.columns.state}</th>
                <th scope="col">{t.columns.action}</th>
              </tr>
            </thead>
            <tbody>
              {states.data.aggregators.map((aggregator) => (
                <AggregatorRow
                  key={aggregator.id}
                  applicationId={applicationId}
                  aggregator={aggregator}
                  token={token}
                  onChange={changed}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
