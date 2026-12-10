import { useRef, useState, type FormEvent } from "react";
import {
  apiRequest, type ApiError, type ApplicationDetail as Detail, type ApplicationRecord, type HistoryEntry,
} from "../api.ts";
import { ErrorNotice, Hex, Notice, PageHeader, RiskFlags, RoleRequired, StatusTag } from "../components.tsx";
import { formatDateTime } from "../format.ts";
import { icons } from "../icons.tsx";
import { useT } from "../i18n/index.tsx";
import type { Dictionary } from "../i18n/lv.ts";
import { loadedFor, loadHistoryPages, shownFor, type Loaded } from "../paging.ts";
import { Link, paths, useNavigationState } from "../router.tsx";
import { useSession, type Role } from "../session.tsx";
import { useApi } from "../useApi.ts";
import { AggregatorPanel } from "./AggregatorPanel.tsx";
import { ReviewerActions } from "./ReviewerActions.tsx";

type StepState = "done" | "current" | "todo" | "failed" | "pending";
type Step = { key: string; label: string; state: StepState; note?: string };

/** Status timeline. APPROVED_PENDING_CHAIN and ACTIVE are deliberately distinct steps. */
export function buildTimeline(app: ApplicationRecord, lv: Dictionary): Step[] {
  const t = lv.detail.timeline;
  const s = app.status;
  const steps: Step[] = [
    { key: "submitted", label: t.submitted, state: s === "SUBMITTED" ? "current" : "done" },
    { key: "review", label: t.review, state: s === "SUBMITTED" ? "todo" : s === "UNDER_REVIEW" ? "current" : "done" },
  ];
  const rejectedOnce = s === "REJECTED" || app.appeal !== null;
  if (rejectedOnce) steps.push({ key: "rejected", label: t.rejected, state: "failed" });
  if (app.appeal) {
    const outcome = app.appeal.outcome;
    steps.push({
      key: "appeal",
      label: t.appeal,
      state: outcome === "OPEN" ? "current" : outcome === "UPHELD" ? "failed" : "done",
      note: lv.application.appealOutcomes[outcome],
    });
  }
  if (s === "REJECTED") return steps;
  steps.push(
    { key: "decision", label: t.decision, state: s === "APPROVED_PENDING_CHAIN" || s === "ACTIVE" ? "done" : "todo" },
    { key: "chain", label: t.chain, state: s === "ACTIVE" ? "done" : s === "APPROVED_PENDING_CHAIN" ? "pending" : "todo" },
    { key: "active", label: t.active, state: s === "ACTIVE" ? "done" : "todo" },
  );
  return steps;
}

function Timeline({ app }: { app: ApplicationRecord }) {
  const lv = useT();
  return (
    <ol className="timeline" aria-label={lv.detail.timeline.title}>
      {buildTimeline(app, lv).map((step) => (
        <li key={step.key} className={`step step-${step.state}`} aria-current={step.state === "current" || step.state === "pending" ? "step" : undefined}>
          <span className="step-dot" aria-hidden="true" />
          <span className="step-label">{step.label}</span>
          {step.note && <span className="step-note">{step.note}</span>}
        </li>
      ))}
    </ol>
  );
}

function historyDetails(entry: HistoryEntry, lv: Dictionary) {
  const d = entry.details ?? {};
  const record = entry.record;
  // A chain change one reviewer started and another completed (by retrying it)
  // is recorded under the one who completed it; show who decided.
  const requestedBy = typeof d.requestedBy === "string" && d.requestedBy !== entry.actor_id
    ? <span className="muted"> · {lv.detail.history.requestedBy(d.requestedBy)}</span>
    : null;
  switch (entry.action) {
    case "MOCK_KYB_CHECKED": {
      const result = d.result === "VERIFIED" || d.result === "FAILED" ? lv.application.kyb[d.result] : String(d.result ?? "");
      return <span>{lv.detail.history.kyb(result, String(d.evidenceRef ?? ""))}</span>;
    }
    case "APPROVED":
    case "REJECTED":
      return (
        <span>
          {record?.decisionReason}
          {d.rightsEvidenceReviewed === true && <span className="muted"> · {lv.detail.history.rights}</span>}
        </span>
      );
    case "APPEAL_SUBMITTED":
      return <span>{record?.appeal?.explanation}</span>;
    case "REGISTERED":
    case "REGISTRATION_REVERTED":
    case "REGISTRATION_REPLACED":
      return typeof d.transactionHash === "string"
        ? <span><Hex value={d.transactionHash} keep={8} />{requestedBy}</span>
        : null;
    case "AGGREGATOR_CHANGE_PREPARED":
    case "AGGREGATOR_AUTHORISED":
    case "AGGREGATOR_UNAUTHORISED":
    case "AGGREGATOR_CHANGE_REVERTED":
    case "AGGREGATOR_CHANGE_REPLACED":
      return (
        <span>
          {String(d.aggregatorName ?? "")} · {String(d.reason ?? "")}
          {typeof d.transactionHash === "string" && <> · <Hex value={d.transactionHash} keep={8} /></>}
          {requestedBy}
        </span>
      );
    default:
      return null;
  }
}

function History({ entries, cursor, onMore }: { entries: HistoryEntry[]; cursor: string | null; onMore: () => void }) {
  const lv = useT();
  const t = lv.detail.history;
  return (
    <section className="panel">
      <header className="panel-header">
        <h2>{t.title}</h2>
        <span className="panel-meta">{entries.length}</span>
      </header>
      <div className="table-wrap" tabIndex={0}>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t.columns.time}</th>
              <th scope="col">{t.columns.action}</th>
              <th scope="col">{t.columns.actor}</th>
              <th scope="col">{t.columns.details}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.sequence}>
                <td className="mono muted nowrap">{formatDateTime(entry.recorded_at)}</td>
                <td className="nowrap">
                  {(lv.application.actions as Record<string, string>)[entry.action] ?? entry.action}
                </td>
                <td className="mono">{entry.actor_id}</td>
                <td>{historyDetails(entry, lv)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cursor && (
        <div className="panel-footer">
          <button className="button" type="button" onClick={onMore}>{t.loadMore}</button>
        </div>
      )}
    </section>
  );
}

function AppealForm({ id, token, onDone }: { id: string; token: string; onDone: () => void }) {
  const lv = useT();
  const t = lv.detail.appeal;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await apiRequest(`/applications/${id}/appeal`, {
      token, method: "POST", body: { explanation: text.trim() },
    });
    setBusy(false);
    if (result.ok) onDone();
    else setError(result.error);
  }

  return (
    <form className="appeal-form" onSubmit={submit}>
      <p className="muted">{t.intro}</p>
      <label className="field-label" htmlFor="appeal-text">{t.label}</label>
      <textarea
        id="appeal-text"
        className="input textarea"
        rows={4}
        maxLength={500}
        placeholder={t.placeholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="form-actions">
        <span className="muted mono">{t.chars(text.length)}</span>
        <button className="button button-primary" type="submit" disabled={busy || text.trim() === ""}>
          {busy ? t.submitting : t.submit}
        </button>
      </div>
      {error && <ErrorNotice error={error} />}
    </form>
  );
}

export function ApplicationDetail({ id, role }: { id: string; role: Role }) {
  const lv = useT();
  const { active } = useSession();
  const navState = useNavigationState<{ banner?: "submitted" | "appealed" }>();
  const [banner, setBanner] = useState(navState?.banner ?? null);
  const token = active?.role === role ? active.token : null;
  const t = lv.detail;
  const back = role === "reviewer"
    ? { to: paths.reviewerQueue, label: lv.review.back }
    : { to: paths.myApplications, label: t.back };

  // History pages shown. Every refresh reloads all of them (see paging.ts), so
  // new entries also appear after "load more" was used.
  const historyKey = `${token ?? ""}|${id}`;
  const [historyPages, setHistoryPages] = useState({ key: historyKey, pages: 1 });
  const pages = historyPages.key === historyKey ? historyPages.pages : 1;

  const detail = useApi<Loaded<Detail>>(
    token
      ? async (signal) => loadedFor(historyKey, await loadHistoryPages(
        (after) => apiRequest<Detail>(`/applications/${id}${after ? `?after=${after}` : ""}`, { token, signal }),
        pages,
      ))
      : null,
    [token, id, pages],
  );
  // useApi clears its data while more history pages load; keep showing the
  // entries already loaded for this application meanwhile (see shownFor).
  const lastDetail = useRef<Loaded<Detail> | null>(null);
  if (detail.data) lastDetail.current = detail.data;

  if (!token || !active) {
    return (
      <>
        <PageHeader title={back.label} />
        <RoleRequired role={role} />
      </>
    );
  }

  const data = shownFor(historyKey, detail.data, lastDetail.current);
  const app = data?.application;
  const applicantId = data?.history.find((entry) => entry.action === "SUBMITTED")?.actor_id ?? null;
  const entries = data?.history ?? [];
  const historyCursor = data?.nextHistoryCursor ?? null;

  function loadMoreHistory() {
    setHistoryPages({ key: historyKey, pages: pages + 1 });
  }

  return (
    <>
      <Link className="back-link" to={back.to}>← {back.label}</Link>
      {detail.error && !app && <ErrorNotice error={detail.error} />}
      {app && (
        <>
          <PageHeader
            title={app.requestedSenderId}
            actions={(
              <>
                <StatusTag status={app.status} />
                <button className="button button-icon" type="button" onClick={() => void detail.reload()} title={t.refresh}>
                  {icons.refresh}
                  <span className="visually-hidden">{t.refresh}</span>
                </button>
              </>
            )}
          />
          {banner === "submitted" && <Notice tone="ok"><p>{t.submittedBanner}</p></Notice>}
          {banner === "appealed" && <Notice tone="ok"><p>{t.appealedBanner}</p></Notice>}
          {detail.error && <ErrorNotice error={detail.error} />}

          <section className="panel">
            <Timeline app={app} />
            {app.status === "APPROVED_PENDING_CHAIN" && <p className="state-note state-note-pending">{t.pendingChain}</p>}
            {app.status === "ACTIVE" && <p className="state-note state-note-active">{t.activeNote}</p>}
          </section>

          {role === "reviewer" && data && (
            <ReviewerActions
              app={app}
              history={entries}
              token={token}
              reviewerId={active.id}
              onChange={() => void detail.reload()}
            />
          )}

          {role === "reviewer" && app.status === "ACTIVE" && (
            <AggregatorPanel applicationId={app.id} token={token} onChange={() => void detail.reload()} />
          )}

          <section className="panel facts">
            {role === "reviewer" && (
              <div className="fact">
                <span className="fact-label">{lv.review.applicant}</span>
                <span className="fact-value mono">{applicantId ?? lv.common.dash}</span>
              </div>
            )}
            <div className="fact">
              <span className="fact-label">{t.facts.canonical}</span>
              <span className="fact-value mono">{app.canonicalSenderId}</span>
            </div>
            <div className="fact">
              <span className="fact-label">{t.facts.assessment}</span>
              <span className="fact-value">{lv.application.assessment[app.nameAssessment.result]}</span>
            </div>
            <div className="fact">
              <span className="fact-label">{t.facts.kyb}</span>
              <span className={`fact-value kyb-${app.mockKybStatus.toLowerCase()}`}>{lv.application.kyb[app.mockKybStatus]}</span>
            </div>
            <div className="fact">
              <span className="fact-label">{t.facts.reviewer}</span>
              <span className="fact-value mono">{app.lastReviewerId ?? lv.common.dash}</span>
            </div>
            <div className="fact">
              <span className="fact-label">{t.facts.transaction}</span>
              <span className="fact-value">{app.chainTxHash ? <Hex value={app.chainTxHash} /> : lv.common.dash}</span>
            </div>
            <div className="fact">
              <span className="fact-label">{t.facts.applicationId}</span>
              <span className="fact-value"><Hex value={app.id} keep={4} /></span>
            </div>
          </section>

          <div className="grid-2">
            <section className="panel">
              <header className="panel-header"><h2>{t.flags}</h2></header>
              <div className="panel-body">
                {app.nameAssessment.reasons.length
                  ? <RiskFlags assessment={app.nameAssessment} showHelp />
                  : <p className="muted">{t.noFlags}</p>}
              </div>
              {app.decisionReason && (
                <div className="panel-body bordered">
                  <span className="fact-label">{t.decisionReason}</span>
                  <p className="quote">{app.decisionReason}</p>
                </div>
              )}
            </section>

            {((role === "applicant" && app.status === "REJECTED") || app.appeal) && (
              <section className="panel">
                <header className="panel-header"><h2>{t.appeal.title}</h2></header>
                <div className="panel-body">
                  {app.appeal ? (
                    <dl className="dl">
                      <dt>{t.appeal.explanation}</dt>
                      <dd className="quote">{app.appeal.explanation}</dd>
                      <dt>{t.appeal.outcome}</dt>
                      <dd>{lv.application.appealOutcomes[app.appeal.outcome]}</dd>
                      {app.appeal.decidedBy && (
                        <>
                          <dt>{t.appeal.decidedBy}</dt>
                          <dd className="mono">{app.appeal.decidedBy}</dd>
                        </>
                      )}
                    </dl>
                  ) : (
                    <AppealForm
                      id={app.id}
                      token={token}
                      onDone={() => {
                        setBanner("appealed");
                        void detail.reload();
                      }}
                    />
                  )}
                </div>
              </section>
            )}
          </div>

          <History entries={entries} cursor={historyCursor} onMore={loadMoreHistory} />
        </>
      )}
    </>
  );
}
