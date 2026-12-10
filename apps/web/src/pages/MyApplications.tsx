import { useState } from "react";
import { APPLICATION_STATUSES, type ApplicationStatus } from "../api.ts";
import { ErrorNotice, PageHeader, RiskFlags, RoleRequired, StatusTag } from "../components.tsx";
import { formatDateTime } from "../format.ts";
import { icons } from "../icons.tsx";
import { useT } from "../i18n/index.tsx";
import { Link, navigate, paths } from "../router.tsx";
import { useSession } from "../session.tsx";
import { usePagedApplications } from "../usePagedApplications.ts";

export function MyApplications() {
  const lv = useT();
  const { active } = useSession();
  const [status, setStatus] = useState<ApplicationStatus | "">("");
  const t = lv.myApplications;
  const token = active?.role === "applicant" ? active.token : null;
  const list = usePagedApplications(token, status || null);

  if (!token) {
    return (
      <>
        <PageHeader title={t.title} meta={t.subtitle} />
        <RoleRequired role="applicant" />
      </>
    );
  }

  const items = list.items;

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
      {list.error && <ErrorNotice error={list.error} />}
      <section className="panel">
        <header className="panel-header">
          <div className="filter">
            <label htmlFor="status-filter" className="filter-label">{t.filterLabel}</label>
            <select
              id="status-filter"
              className="select"
              value={status}
              onChange={(event) => setStatus(event.target.value as ApplicationStatus | "")}
            >
              <option value="">{t.filterAll}</option>
              {APPLICATION_STATUSES.map((value) => (
                <option key={value} value={value}>{lv.application.statuses[value]}</option>
              ))}
            </select>
          </div>
          <div className="panel-tools">
            <span className="panel-meta">{t.count(items.length)}</span>
            <button className="button button-icon" type="button" onClick={() => void list.reload()} title={lv.detail.refresh}>
              {icons.refresh}
              <span className="visually-hidden">{lv.detail.refresh}</span>
            </button>
          </div>
        </header>
        {!list.loading && items.length === 0 ? (
          <div className="empty-state">
            <p className="muted">{t.empty}</p>
            {!status && <Link className="button" to={paths.newApplication}>{t.emptyAction}</Link>}
          </div>
        ) : (
          <div className="table-wrap" tabIndex={0}>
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
        {list.hasMore && (
          <div className="panel-footer">
            <button className="button" type="button" onClick={list.loadMore}>{t.loadMore}</button>
          </div>
        )}
      </section>
    </>
  );
}
