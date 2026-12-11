import { useState, type FormEvent } from "react";
import { apiRequest, type ApiError, type ApplicationRecord, type HistoryEntry } from "../api.ts";
import { ErrorNotice, Hex, RiskFlags } from "../components.tsx";
import { useT } from "../i18n/index.tsx";

const EVIDENCE = ["fixture:demo-a", "fixture:demo-b", "fixture:inactive"] as const;
type Evidence = (typeof EVIDENCE)[number];
const OPEN_FOR_DECISION = new Set(["SUBMITTED", "UNDER_REVIEW", "APPEALED"]);

type Props = {
  app: ApplicationRecord;
  history: HistoryEntry[];
  token: string;
  reviewerId: string;
  onChange: () => void;
};

function Check({ ok }: { ok: boolean }) {
  return <span className={ok ? "check check-ok" : "check check-bad"} aria-hidden="true">{ok ? "✓" : "✕"}</span>;
}

function KybStep({ app, history, token, onChange }: Props) {
  const lv = useT();
  const t = lv.review;
  const [evidence, setEvidence] = useState<Evidence>("fixture:demo-a");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const last = [...history].reverse().find((entry) => entry.action === "MOCK_KYB_CHECKED");

  async function run(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await apiRequest(`/applications/${app.id}/verification`, {
      token, method: "POST", body: { evidenceRef: evidence },
    });
    setBusy(false);
    if (result.ok) onChange();
    else setError(result.error);
  }

  return (
    <div className="action-step">
      <h3>{t.kyb.title}</h3>
      <p className="muted">{t.kyb.intro}</p>
      <form className="inline-form" onSubmit={run}>
        <label className="visually-hidden" htmlFor="kyb-evidence">{t.kyb.label}</label>
        <select
          id="kyb-evidence"
          className="select"
          value={evidence}
          onChange={(event) => setEvidence(event.target.value as Evidence)}
        >
          {EVIDENCE.map((ref) => <option key={ref} value={ref}>{t.kyb.options[ref]}</option>)}
        </select>
        <button className="button" type="submit" disabled={busy}>{busy ? t.kyb.running : t.kyb.run}</button>
      </form>
      {last ? (
        <div className="kyb-result">
          <span className="fact-label">{t.kyb.last}</span>
          <ul className="check-list">
            <li><Check ok={last.details.businessVerified === true} /> {t.kyb.business}</li>
            <li><Check ok={last.details.representationVerified === true} /> {t.kyb.representative}</li>
          </ul>
          <span className="mono muted">{String(last.details.evidenceRef ?? "")} · {last.actor_id}</span>
        </div>
      ) : (
        <p className="muted">{t.kyb.none}</p>
      )}
      {error && <ErrorNotice error={error} />}
    </div>
  );
}

function DecisionStep({ app, token, reviewerId, onChange }: Props) {
  const lv = useT();
  const t = lv.review;
  const [decision, setDecision] = useState<"APPROVE" | "REJECT">("REJECT");
  const [reason, setReason] = useState("");
  const [rights, setRights] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const d = t.decision;

  const sameReviewer = app.status === "APPEALED" && app.appeal?.originalReviewerId === reviewerId;
  const needsRights = app.nameAssessment.result === "REVIEW_REQUIRED";
  const approveBlocked = app.mockKybStatus !== "VERIFIED"
    ? d.needKyb
    : app.nameAssessment.result === "RESERVED" ? d.reserved : null;
  const canSubmit = !sameReviewer && reason.trim() !== "" &&
    (decision === "REJECT" || (!approveBlocked && (!needsRights || rights)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await apiRequest(`/applications/${app.id}/decision`, {
      token,
      method: "POST",
      body: { decision, reason: reason.trim(), rightsEvidenceReviewed: decision === "APPROVE" && rights },
    });
    setBusy(false);
    if (result.ok) {
      setReason("");
      setRights(false);
      onChange();
    } else {
      setError(result.error);
    }
  }

  return (
    <div className="action-step">
      <h3>{d.title}</h3>
      {app.status === "APPEALED" && app.appeal && (
        <div className="appeal-context">
          <span className="fact-label">{d.appealContext}</span>
          <p className="quote">{app.appeal.explanation}</p>
        </div>
      )}
      {sameReviewer ? (
        <div className="notice notice-warn" role="status"><p>{d.sameReviewer(app.appeal!.originalReviewerId)}</p></div>
      ) : (
        <form className="decision-form" onSubmit={submit}>
          {app.nameAssessment.reasons.length > 0 && <RiskFlags assessment={app.nameAssessment} showHelp />}
          <fieldset className="segmented">
            <legend className="visually-hidden">{d.title}</legend>
            {(["APPROVE", "REJECT"] as const).map((value) => (
              <label key={value} className={`segment segment-${value.toLowerCase()}${decision === value ? " segment-on" : ""}`}>
                <input
                  type="radio"
                  name="decision"
                  value={value}
                  checked={decision === value}
                  onChange={() => setDecision(value)}
                />
                {value === "APPROVE" ? d.approve : d.reject}
              </label>
            ))}
          </fieldset>
          {decision === "APPROVE" && approveBlocked && (
            <p className="field-error">{approveBlocked}</p>
          )}
          {decision === "APPROVE" && !approveBlocked && needsRights && (
            <label className="checkbox">
              <input type="checkbox" checked={rights} onChange={(event) => setRights(event.target.checked)} />
              <span>
                {d.rights}
                <span className="checkbox-help">{d.rightsHelp}</span>
              </span>
            </label>
          )}
          <label className="field-label" htmlFor="decision-reason">{d.reason}</label>
          <textarea
            id="decision-reason"
            className="input textarea"
            rows={3}
            maxLength={500}
            placeholder={d.reasonPlaceholder}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="form-actions">
            <span className="muted mono">{d.chars(reason.length)}</span>
            <button
              className={`button ${decision === "APPROVE" ? "button-primary" : "button-danger"}`}
              type="submit"
              disabled={!canSubmit || busy}
            >
              {busy ? d.submitting : `${d.submit}: ${decision === "APPROVE" ? d.approve : d.reject}`}
            </button>
          </div>
        </form>
      )}
      {error && <ErrorNotice error={error} />}
    </div>
  );
}

const AUTO_RETRIES = 3;
const RETRY_DELAY_MS = 3000;
type RegState =
  | { kind: "idle" }
  | { kind: "running"; attempt: number }
  | { kind: "uncertain" }
  | { kind: "failed"; error: ApiError };

function RegistrationStep({ app, token, onChange }: Props) {
  const lv = useT();
  const t = lv.review;
  const [state, setState] = useState<RegState>({ kind: "idle" });
  const r = t.registration;

  async function register() {
    // Retrying the same application is idempotent: the API reuses the signed
    // transaction it stored before broadcasting (see the M2 guide).
    for (let attempt = 1; attempt <= AUTO_RETRIES; attempt++) {
      setState({ kind: "running", attempt });
      const result = await apiRequest<ApplicationRecord>(`/applications/${app.id}/registration`, {
        token, method: "POST", body: {},
      });
      if (result.ok) {
        setState({ kind: "idle" });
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
  return (
    <div className="action-step">
      <h3>{r.title}</h3>
      <p className="muted">{r.intro}</p>
      <div className="form-actions">
        <button className="button button-primary" type="button" onClick={() => void register()} disabled={busy}>
          {state.kind === "uncertain" ? r.retry : r.run}
        </button>
      </div>
      {busy && (
        <p className="progress" role="status">
          <span className="spinner" aria-hidden="true" />
          {state.attempt === 1 ? r.running : r.retrying(state.attempt, AUTO_RETRIES)}
        </p>
      )}
      {state.kind === "uncertain" && <div className="notice notice-warn" role="status"><p>{r.uncertain}</p></div>}
      {state.kind === "failed" && <ErrorNotice error={state.error} />}
    </div>
  );
}

export function ReviewerActions(props: Props) {
  const lv = useT();
  const t = lv.review;
  const { app } = props;
  let body;
  if (OPEN_FOR_DECISION.has(app.status)) {
    body = (
      <>
        <KybStep {...props} />
        <DecisionStep {...props} />
      </>
    );
  } else if (app.status === "APPROVED_PENDING_CHAIN") {
    body = <RegistrationStep {...props} />;
  } else if (app.status === "ACTIVE") {
    body = (
      <div className="action-step">
        <p>{t.activeInfo}</p>
        {app.chainTxHash && <p><span className="muted">{t.registration.done} </span><Hex value={app.chainTxHash} keep={10} /></p>}
      </div>
    );
  } else {
    body = <div className="action-step"><p className="muted">{app.appeal ? t.finalRejected : t.waitingAppeal}</p></div>;
  }
  return (
    <section className="panel actions-panel">
      <header className="panel-header">
        <h2>{t.panelTitle}</h2>
        <span className="panel-meta">{props.reviewerId}</span>
      </header>
      {body}
    </section>
  );
}
