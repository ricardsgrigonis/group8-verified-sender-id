import { useState } from "react";
import { apiRequest, type ApiError, type ApplicationPage, type ApplicationSummary } from "../api.ts";
import { ErrorNotice, Hex, PageHeader, RiskFlags, RoleRequired, StatusTag } from "../components.tsx";
import { formatDateTime } from "../format.ts";
import { icons } from "../icons.tsx";
import { useT } from "../i18n/index.tsx";
import type { Dictionary } from "../i18n/lv.ts";
import { Link, navigate, paths } from "../router.tsx";
import { useSession } from "../session.tsx";
import { useApi } from "../useApi.ts";

type Tab = { key: string; label: string; statuses: string | null };

function modes(t: Dictionary["queue"]) {
  return {
  queue: {
    title: t.title,
    subtitle: t.subtitle,
    tabs: [
      { key: "pending", label: t.tabs.pending, statuses: "SUBMITTED,UNDER_REVIEW" },
      { key: "appeals", label: t.tabs.appeals, statuses: "APPEALED" },
      { key: "all", label: t.tabs.all, statuses: null },
    ] as Tab[],
  },
  registration: {
    title: t.registrationTitle,
    subtitle: t.registrationSubtitle,
    tabs: [
      { key: "chain", label: t.tabs.chain, statuses: "APPROVED_PENDING_CHAIN" },
      { key: "active", label: t.tabs.active, statuses: "ACTIVE" },
    ] as Tab[],
  },
  };
}
type Mode = keyof ReturnType<typeof modes>;

const PAGE_SIZE = 25;

export function ReviewerQueue({ mode }: { mode: Mode }) {
  const lv = useT();
  const t = lv.queue;
  const { active } = useSession();
  const config = modes(t)[mode];
  const [tabKey, setTabKey] = useState(config.tabs[0]!.key);
  const [older, setOlder] = useState<{ items: ApplicationSummary[]; cursor: string | null } | null>(null);
  const [moreError, setMoreError] = useState<ApiError | null>(null);
  const token = active?.role === "reviewer" ? active.token : null;
  const tab = config.tabs.find((candidate) => candidate.key === tabKey) ?? config.tabs[0]!;
  const query = `/applications?limit=${PAGE_SIZE}${tab.statuses ? `&status=${tab.statuses}` : ""}`;

  const first = useApi<ApplicationPage>(
    token ? (signal) => apiRequest(query, { token, signal }) : null,
    [token, query],
  );

  if (!token) {
    return (
      <>
        <PageHeader title={config.title} meta={config.subtitle} />
        <RoleRequired role="reviewer" />
      </>
    );
  }

  const items = [...(first.data?.applications ?? []), ...(older?.items ?? [])];
  const cursor = older ? older.cursor : first.data?.nextCursor ?? null;
  const showTx = mode === "registration";

  async function loadMore() {
    if (!cursor || !token) return;
    const result = await apiRequest<ApplicationPage>(`${query}&before=${encodeURIComponent(cursor)}`, { token });
    if (!result.ok) {
      setMoreError(result.error);
      return;
    }
    setMoreError(null);
    setOlder((current) => ({
      items: [...(current?.items ?? []), ...result.data.applications],
      cursor: result.data.nextCursor,
    }));
  }

  function selectTab(key: string) {
    setTabKey(key);
    setOlder(null);
  }

  return (
    <>
      <PageHeader title={config.title} meta={config.subtitle} />
      {first.error && <ErrorNotice error={first.error} />}
      <section className="panel">
        <header className="panel-header">
          <div className="tabs" role="tablist" aria-label={config.title}>
            {config.tabs.map((candidate) => (
              <button
                key={candidate.key}
                type="button"
                role="tab"
                aria-selected={candidate.key === tab.key}
                className={`tab${candidate.key === tab.key ? " tab-active" : ""}`}
                onClick={() => selectTab(candidate.key)}
              >
                {candidate.label}
              </button>
            ))}
          </div>
          <div className="panel-tools">
            <span className="panel-meta">{lv.myApplications.count(items.length)}</span>
            <button className="button button-icon" type="button" onClick={() => void first.reload()} title={lv.detail.refresh}>
              {icons.refresh}
              <span className="visually-hidden">{lv.detail.refresh}</span>
            </button>
          </div>
        </header>
        {!first.loading && items.length === 0 ? (
          <div className="empty-state"><p className="muted">{t.empty}</p></div>
        ) : (
          <div className="table-wrap">
            <table className="table table-clickable">
              <thead>
                <tr>
                  <th scope="col">{t.columns.sender}</th>
                  <th scope="col">{t.columns.applicant}</th>
                  <th scope="col">{t.columns.status}</th>
                  <th scope="col">{t.columns.flags}</th>
                  <th scope="col">{showTx ? t.columns.transaction : t.columns.kyb}</th>
                  <th scope="col">{t.columns.submitted}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} onClick={() => navigate(paths.reviewerApplication(item.id))}>
                    <td>
                      <Link className="row-link mono strong" to={paths.reviewerApplication(item.id)}>
                        {item.requestedSenderId}
                      </Link>
                    </td>
                    <td className="mono">{item.applicantId}</td>
                    <td><StatusTag status={item.status} /></td>
                    <td><RiskFlags assessment={item.nameAssessment} /></td>
                    <td>
                      {showTx
                        ? (item.chainTxHash ? <Hex value={item.chainTxHash} /> : lv.common.dash)
                        : <span className={`kyb-${item.mockKybStatus.toLowerCase()}`}>{lv.application.kyb[item.mockKybStatus]}</span>}
                    </td>
                    <td className="mono muted nowrap">{formatDateTime(item.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {moreError && <ErrorNotice error={moreError} />}
        {cursor && (
          <div className="panel-footer">
            <button className="button" type="button" onClick={() => void loadMore()}>{lv.myApplications.loadMore}</button>
          </div>
        )}
      </section>
    </>
  );
}
