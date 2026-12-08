import { useState } from "react";
import {
  APPLICATION_STATUSES, apiRequest, type ApiError, type ApplicationPage,
  type ApplicationStatus, type ApplicationSummary,
} from "../api.ts";
import { ErrorNotice, PageHeader, RiskFlags, RoleRequired, StatusTag } from "../components.tsx";
import { formatDateTime } from "../format.ts";
import { icons } from "../icons.tsx";
import { useT } from "../i18n/index.tsx";
import { Link, navigate, paths } from "../router.tsx";
import { useSession } from "../session.tsx";
import { useApi } from "../useApi.ts";

const PAGE_SIZE = 25;

export function MyApplications() {
  const lv = useT();
  const { active } = useSession();
  const [status, setStatus] = useState<ApplicationStatus | "">("");
  const [older, setOlder] = useState<{ items: ApplicationSummary[]; cursor: string | null } | null>(null);
  const [moreError, setMoreError] = useState<ApiError | null>(null);
  const t = lv.myApplications;
  const token = active?.role === "applicant" ? active.token : null;
  const query = `/applications?limit=${PAGE_SIZE}${status ? `&status=${status}` : ""}`;

  const first = useApi<ApplicationPage>(
    token ? (signal) => apiRequest(query, { token, signal }) : null,
    [token, query],
  );

  if (!token) {
    return (
      <>
        <PageHeader title={t.title} meta={t.subtitle} />
        <RoleRequired role="applicant" />
      </>
    );
  }

  const firstItems = first.data?.applications ?? [];
  const items = older ? [...firstItems, ...older.items] : firstItems;
  const cursor = older ? older.cursor : first.data?.nextCursor ?? null;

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

  function changeFilter(value: ApplicationStatus | "") {
    setStatus(value);
    setOlder(null);
  }

  return (
    <>
      <PageHeader
        title={t.title}
        meta={t.subtitle}
        actions={(
          <Link className="button button-primary" to={paths.newApplication}>
            {icons.plus}
            <span>{lv.nav.items.newApplication}</span>
          </Link>
        )}
      />
      {first.error && <ErrorNotice error={first.error} />}
      <section className="panel">
        <header className="panel-header">
          <div className="filter">
            <label htmlFor="status-filter" className="filter-label">{t.filterLabel}</label>
            <select
              id="status-filter"
              className="select"
              value={status}
              onChange={(event) => changeFilter(event.target.value as ApplicationStatus | "")}
            >
              <option value="">{t.filterAll}</option>
              {APPLICATION_STATUSES.map((value) => (
                <option key={value} value={value}>{lv.application.statuses[value]}</option>
              ))}
            </select>
          </div>
          <div className="panel-tools">
            <span className="panel-meta">{t.count(items.length)}</span>
            <button className="button button-icon" type="button" onClick={() => void first.reload()} title={lv.detail.refresh}>
              {icons.refresh}
              <span className="visually-hidden">{lv.detail.refresh}</span>
            </button>
          </div>
        </header>
        {!first.loading && items.length === 0 ? (
          <div className="empty-state">
            <p className="muted">{t.empty}</p>
            {!status && <Link className="button" to={paths.newApplication}>{t.emptyAction}</Link>}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table table-clickable">
              <thead>
                <tr>
                  <th scope="col">{t.columns.sender}</th>
                  <th scope="col">{t.columns.status}</th>
                  <th scope="col">{t.columns.assessment}</th>
                  <th scope="col">{t.columns.submitted}</th>
                  <th scope="col">{t.columns.updated}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} onClick={() => navigate(paths.application(item.id))}>
                    <td>
                      <Link className="row-link mono strong" to={paths.application(item.id)}>
                        {item.requestedSenderId}
                      </Link>
                    </td>
                    <td><StatusTag status={item.status} /></td>
                    <td><RiskFlags assessment={item.nameAssessment} /></td>
                    <td className="mono muted nowrap">{formatDateTime(item.createdAt)}</td>
                    <td className="mono muted nowrap">{formatDateTime(item.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {moreError && <ErrorNotice error={moreError} />}
        {cursor && (
          <div className="panel-footer">
            <button className="button" type="button" onClick={() => void loadMore()}>{t.loadMore}</button>
          </div>
        )}
      </section>
    </>
  );
}
