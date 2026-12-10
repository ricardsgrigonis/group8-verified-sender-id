import { useState, type FormEvent } from "react";
import {
  getSnapshot, OPERATORS, smsCheck, type ApiError, type OperatorId, type OperatorSnapshot, type SmsDecision,
} from "../api.ts";
import { Notice, PageHeader } from "../components.tsx";
import { formatTime } from "../format.ts";
import { useT } from "../i18n/index.tsx";
import { Link, paths } from "../router.tsx";
import { useSession, type SmsCredentialId } from "../session.tsx";
import { useApi } from "../useApi.ts";

type Outcome = { operator: OperatorId; decision: SmsDecision | null; error: ApiError | null };
type LogEntry = {
  at: Date;
  sender: string;
  aggregator: SmsCredentialId | null;
  client: SmsCredentialId | null;
  outcomes: Outcome[];
};

const AGGREGATORS: SmsCredentialId[] = ["aggregatorA", "aggregatorB"];
const CLIENTS: SmsCredentialId[] = ["clientGood", "clientOther"];

function DecisionCard({ outcome }: { outcome: Outcome }) {
  const lv = useT();
  const t = lv.sms;
  const { operator, decision, error } = outcome;
  if (!decision) {
    return (
      <div className="decision-card decision-error">
        <span className="decision-operator mono">{operator}</span>
        <span className="decision-action">{t.requestError}</span>
        {error && <span className="decision-help">{lv.errors[error.code]}</span>}
      </div>
    );
  }
  const allow = decision.action === "ALLOW";
  return (
    <div className={`decision-card ${allow ? "decision-allow" : "decision-block"}`}>
      <span className="decision-operator mono">{operator}</span>
      <span className="decision-action">
        <span aria-hidden="true">{allow ? "✓" : "✕"}</span> {allow ? t.allow : t.block}
      </span>
      <span className="decision-reason">{t.reasons[decision.reason]}</span>
      <span className="decision-help">{t.reasonHelp[decision.reason]}</span>
      <span className="decision-meta mono">
        {t.snapshotBlock}: {decision.snapshotBlockNumber === null ? lv.common.dash : `#${decision.snapshotBlockNumber}`}
        <span className="muted"> · {decision.reason}</span>
      </span>
    </div>
  );
}

function CredentialSelect({ id, label, options, value, onChange }: {
  id: string;
  label: string;
  options: SmsCredentialId[];
  value: SmsCredentialId | null;
  onChange: (value: SmsCredentialId | null) => void;
}) {
  const lv = useT();
  const t = lv.sms;
  const { smsTokens } = useSession();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}</label>
      <select
        id={id}
        className="select"
        value={value ?? ""}
        onChange={(event) => onChange((event.target.value || null) as SmsCredentialId | null)}
      >
        {options.map((option) => (
          <option key={option} value={option} disabled={!smsTokens[option]}>
            {lv.smsParticipants.names[option]}{smsTokens[option] ? "" : ` (${t.notConnected})`}
          </option>
        ))}
        <option value="">{t.none}</option>
      </select>
    </div>
  );
}

export function SmsCheck() {
  const lv = useT();
  const t = lv.sms;
  const { smsTokens } = useSession();
  const [sender, setSender] = useState("");
  const [aggregator, setAggregator] = useState<SmsCredentialId | null>("aggregatorA");
  const [client, setClient] = useState<SmsCredentialId | null>("clientGood");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);
  const suggestions = useApi<OperatorSnapshot>((signal) => getSnapshot("LMT", signal), [], 15_000);
  const noCredentials = Object.keys(smsTokens).length === 0;
  const latest = log[0];

  async function send(event: FormEvent) {
    event.preventDefault();
    const senderId = sender.trim();
    if (!senderId) return;
    setBusy(true);
    const credentials = {
      aggregator: aggregator ? smsTokens[aggregator] ?? null : null,
      client: client ? smsTokens[client] ?? null : null,
    };
    const outcomes = await Promise.all(OPERATORS.map(async (operator): Promise<Outcome> => {
      const result = await smsCheck(operator, senderId, credentials);
      // A 200 response carries the decision; a 503 with a body is also a fail-closed decision.
      if (result.ok) return { operator, decision: result.data, error: null };
      const body = result.error.body as Partial<SmsDecision> | undefined;
      if (body?.action === "BLOCK" && typeof body.reason === "string") {
        return { operator, decision: body as SmsDecision, error: null };
      }
      return { operator, decision: null, error: result.error };
    }));
    setBusy(false);
    setLog((current) => [{ at: new Date(), sender: senderId, aggregator, client, outcomes }, ...current].slice(0, 12));
  }

  return (
    <>
      <PageHeader title={t.title} meta={t.subtitle} />
      <Notice tone="info"><p>{t.principle}</p></Notice>
      {noCredentials && (
        <Notice tone="warn">
          <p>{lv.smsParticipants.explain} <Link to={paths.session}>{t.connectHint}</Link></p>
        </Notice>
      )}

      <section className="panel">
        <form className="sms-form" onSubmit={send}>
          <div className="field field-grow">
            <label className="field-label" htmlFor="sms-sender">{t.sender}</label>
            <input
              id="sms-sender"
              className="input mono"
              list="sms-sender-suggestions"
              maxLength={11}
              autoComplete="off"
              spellCheck={false}
              value={sender}
              onChange={(event) => setSender(event.target.value)}
              placeholder="G83C4D4DBE"
            />
            <datalist id="sms-sender-suggestions">
              {(suggestions.data?.registrations ?? []).map((registration) => (
                <option key={registration.canonicalSenderId} value={registration.canonicalSenderId.toUpperCase()}>
                  {registration.authorisedAggregators.length ? "★ " : ""}{lv.snapshots.statuses[registration.status]}
                </option>
              ))}
            </datalist>
          </div>
          <CredentialSelect id="sms-aggregator" label={t.aggregator} options={AGGREGATORS} value={aggregator} onChange={setAggregator} />
          <CredentialSelect id="sms-client" label={t.client} options={CLIENTS} value={client} onChange={setClient} />
          <button className="button button-primary sms-send" type="submit" disabled={busy || sender.trim() === ""}>
            {busy ? t.sending : t.send}
          </button>
        </form>
        <p className="panel-footnote">{t.senderHelp}</p>
      </section>

      {latest && (
        <section className="decision-grid" aria-live="polite">
          {latest.outcomes.map((outcome) => <DecisionCard key={outcome.operator} outcome={outcome} />)}
        </section>
      )}

      {log.length > 0 && (
        <section className="panel">
          <header className="panel-header">
            <h2>{t.log}</h2>
            <span className="panel-meta">{log.length}</span>
          </header>
          <div className="table-wrap" tabIndex={0}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t.logColumns.time}</th>
                  <th scope="col">{t.logColumns.sender}</th>
                  <th scope="col">{t.logColumns.aggregator}</th>
                  <th scope="col">{t.logColumns.client}</th>
                  <th scope="col">{t.logColumns.results}</th>
                </tr>
              </thead>
              <tbody>
                {log.map((entry) => (
                  <tr key={entry.at.getTime()}>
                    <td className="mono muted nowrap">{formatTime(entry.at)}</td>
                    <td className="mono strong">{entry.sender}</td>
                    <td>{entry.aggregator ? lv.smsParticipants.names[entry.aggregator] : t.none}</td>
                    <td>{entry.client ? lv.smsParticipants.names[entry.client] : t.none}</td>
                    <td>
                      <span className="log-results">
                        {entry.outcomes.map((outcome) => (
                          <span
                            key={outcome.operator}
                            className={`log-pill ${outcome.decision?.action === "ALLOW" ? "pill-allow" : "pill-block"}`}
                            title={outcome.decision ? t.reasons[outcome.decision.reason] : t.requestError}
                          >
                            {outcome.operator} {outcome.decision?.action === "ALLOW" ? "✓" : "✕"}
                          </span>
                        ))}
                        <span className="muted log-reason">
                          {entry.outcomes[0]?.decision ? t.reasons[entry.outcomes[0].decision.reason] : ""}
                        </span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
