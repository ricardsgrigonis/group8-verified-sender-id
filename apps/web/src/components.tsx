import type { ReactNode } from "react";
import type { ApiError, ApplicationStatus, NameAssessment, RiskCode } from "./api.ts";
import { shortHex } from "./format.ts";
import { useT } from "./i18n/index.tsx";
import { Link, paths } from "./router.tsx";

/** Status tag. Each status has its own colour AND marker so colour is not the only cue. */
const statusMarker: Record<ApplicationStatus, string> = {
  SUBMITTED: "○",
  UNDER_REVIEW: "◐",
  REJECTED: "✕",
  APPEALED: "↺",
  APPROVED_PENDING_CHAIN: "◷",
  ACTIVE: "●",
};

export function StatusTag({ status }: { status: ApplicationStatus }) {
  const lv = useT();
  return (
    <span className={`status-tag status-${status.toLowerCase()}`}>
      <span aria-hidden="true">{statusMarker[status]}</span>
      {lv.application.statuses[status]}
    </span>
  );
}

export function RiskFlags({ assessment, showHelp = false }: { assessment: NameAssessment; showHelp?: boolean }) {
  const lv = useT();
  if (assessment.reasons.length === 0) {
    return <span className="risk-none">{lv.application.assessment.AVAILABLE}</span>;
  }
  return (
    <ul className={showHelp ? "risk-list detailed" : "risk-list"}>
      {assessment.reasons.map((code: RiskCode) => (
        <li key={code} className={`risk risk-${code.toLowerCase()}`}>
          <span className="risk-label">{lv.application.risks[code]}</span>
          {showHelp && <span className="risk-help">{lv.application.riskHelp[code]}</span>}
        </li>
      ))}
    </ul>
  );
}

export function Hex({ value, keep }: { value: string; keep?: number }) {
  return <span className="mono hex" title={value}>{shortHex(value, keep)}</span>;
}

/**
 * The application whose unconfirmed chain transaction blocks this action, when
 * the API names one (409 with "pending", see nest-api db-transaction.ts).
 */
export function waitingApplicationId(error: ApiError): string | null {
  const pending = (error.body as { pending?: { applicationId?: unknown } } | null | undefined)?.pending;
  return error.code === "CONFLICT" && typeof pending?.applicationId === "string" ? pending.applicationId : null;
}

export function ErrorNotice({ error }: { error: ApiError }) {
  const lv = useT();
  const waiting = waitingApplicationId(error);
  return (
    <div className="notice notice-error" role="alert">
      <p>{lv.errors[error.code]}</p>
      {waiting && <p><Link to={paths.reviewerApplication(waiting)}>{lv.errors.openWaiting}</Link></p>}
      {error.detail && (
        <p className="notice-detail">
          <span className="muted">{lv.errors.detail}: </span>
          <span className="mono">{error.status ? `${error.status} · ` : ""}{error.detail}</span>
        </p>
      )}
    </div>
  );
}

export function Notice({ tone, children }: { tone: "info" | "ok" | "warn"; children: ReactNode }) {
  return <div className={`notice notice-${tone}`} role="status">{children}</div>;
}

export function PageHeader({ title, meta, actions }: { title: string; meta?: string; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <h1>{title}</h1>
      {meta && <span className="page-meta">{meta}</span>}
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

/** Shown when the active actor does not have the role a page needs. */
export function RoleRequired({ role }: { role: "applicant" | "reviewer" }) {
  const lv = useT();
  return (
    <section className="panel empty-state">
      <h2>{lv.session.required}</h2>
      <p className="muted">
        {lv.session.requiredDetail(lv.actor.roles[role])}
      </p>
      <Link className="button button-primary" to={paths.session}>{lv.session.choose}</Link>
    </section>
  );
}
