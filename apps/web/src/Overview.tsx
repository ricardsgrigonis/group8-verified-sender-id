import { PageHeader } from "./components.tsx";
import { icons } from "./icons.tsx";
import { formatTime } from "./format.ts";
import { useT } from "./i18n/index.tsx";
import type { Dictionary } from "./i18n/lv.ts";
import { useReadiness } from "./useReadiness.ts";

/** Lab configuration (see compose.sandbox.yaml BESU_EXPECTED_CHAIN_ID). */
export const CHAIN_ID = 13378;

function statusText(lv: Dictionary) {
  return {
    checking: { long: lv.status.checking, short: lv.status.checking, detail: "" },
    ready: { long: lv.status.ready, short: lv.status.readyShort, detail: "" },
    unavailable: { long: lv.status.unavailable, short: lv.status.unavailableShort, detail: lv.status.unavailableDetail },
    unreachable: { long: lv.status.unreachable, short: lv.status.unreachableShort, detail: lv.status.unreachableDetail },
  } as const;
}

function StatStrip() {
  const lv = useT();
  const { readiness, latencyMs, checkedAt, refresh } = useReadiness();
  const text = statusText(lv)[readiness];
  const s = lv.overview.stats;
  return (
    <section className="panel stats" aria-label={s.api}>
      <div className="stat">
        <span className={`stat-value state state-${readiness}`} role="status" aria-live="polite">
          <span className="state-dot" aria-hidden="true" />
          <span data-testid="api-status" title={text.long}>{text.short}</span>
        </span>
        <span className="stat-label">{s.api}</span>
      </div>
      <div className="stat">
        <span className="stat-value mono">{latencyMs === null ? "—" : `${latencyMs} ms`}</span>
        <span className="stat-label">{s.latency}</span>
      </div>
      <div className="stat">
        <span className="stat-value mono">{checkedAt ? formatTime(checkedAt) : "—"}</span>
        <span className="stat-label">{s.checkedAt}</span>
      </div>
      <div className="stat">
        <span className="stat-value mono accent">{CHAIN_ID}</span>
        <span className="stat-label">{s.chainId}</span>
      </div>
      <div className="stat stat-action">
        <button type="button" className="button" onClick={() => void refresh()}>
          {icons.refresh}
          <span>{lv.status.retry}</span>
        </button>
      </div>
      {text.detail && <p className="stats-detail">{text.detail}</p>}
      {/* Full sentence for screen readers and the smoke test. */}
      <span className="visually-hidden">{text.long}</span>
    </section>
  );
}

function SectionsTable() {
  const lv = useT();
  const t = lv.overview.sections;
  return (
    <section className="panel">
      <header className="panel-header">
        <h2>{t.title}</h2>
        <span className="panel-meta">{t.count}</span>
      </header>
      <div className="table-wrap" tabIndex={0}>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t.columns.section}</th>
              <th scope="col">{t.columns.actor}</th>
              <th scope="col">{t.columns.actions}</th>
              <th scope="col">{t.columns.status}</th>
            </tr>
          </thead>
          <tbody>
            {t.rows.map((row) => (
              <tr key={row.section}>
                <td className="strong">{row.section}</td>
                <td>{row.actor}</td>
                <td className="muted">{row.actions}</td>
                <td>
                  {row.ready
                    ? <span className="tag tag-ready">{t.available}</span>
                    : <span className="tag tag-planned">{t.planned}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ParticipantsTable() {
  const lv = useT();
  const t = lv.overview.participants;
  return (
    <section className="panel">
      <header className="panel-header">
        <h2>{t.title}</h2>
        <span className="panel-meta">{t.count}</span>
      </header>
      <div className="table-wrap" tabIndex={0}>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t.columns.node}</th>
              <th scope="col">{t.columns.consensus}</th>
              <th scope="col">{t.columns.role}</th>
              <th scope="col">{t.columns.registry}</th>
            </tr>
          </thead>
          <tbody>
            {t.rows.map((row) => (
              <tr key={row.node}>
                <td className="strong mono">{row.node}</td>
                <td><span className="tag tag-node">{t.validator}</span></td>
                <td>{row.role}</td>
                <td className={row.registry ? "" : "muted"}>{row.registry ? t.yes : t.no}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="panel-footnote">{t.footnote}</p>
    </section>
  );
}

export function Overview() {
  const lv = useT();
  return (
    <>
      <PageHeader title={lv.overview.title} meta={lv.overview.subtitle} />
      <StatStrip />
      <div className="grid-2">
        <SectionsTable />
        <ParticipantsTable />
      </div>
    </>
  );
}
