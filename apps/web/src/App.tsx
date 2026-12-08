import type { ReactNode } from "react";
import { CHAIN_ID, Overview } from "./Overview.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { LANGUAGES, LanguageProvider, useLanguage, useT } from "./i18n/index.tsx";
import type { Dictionary } from "./i18n/lv.ts";
import { ApplicationDetail } from "./pages/ApplicationDetail.tsx";
import { MyApplications } from "./pages/MyApplications.tsx";
import { NewApplication } from "./pages/NewApplication.tsx";
import { ReviewerQueue } from "./pages/ReviewerQueue.tsx";
import { SessionPage } from "./pages/SessionPage.tsx";
import { SmsCheck } from "./pages/SmsCheck.tsx";
import { Snapshots } from "./pages/Snapshots.tsx";
import { paths, usePath } from "./router.tsx";
import { SessionProvider } from "./session.tsx";

const APPLICATION_PATH = /^\/pieteicejs\/pieteikumi\/([0-9a-f-]{36})$/i;
const REVIEW_PATH = /^\/verificetajs\/pieteikumi\/([0-9a-f-]{36})$/i;

function resolve(path: string, lv: Dictionary): { crumbs: string[]; page: ReactNode } {
  if (path === paths.session) return { crumbs: [lv.session.title], page: <SessionPage /> };
  if (path === paths.newApplication) {
    return { crumbs: [lv.nav.groups.applicant, lv.newApplication.title], page: <NewApplication /> };
  }
  if (path === paths.myApplications) {
    return { crumbs: [lv.nav.groups.applicant, lv.myApplications.title], page: <MyApplications /> };
  }
  const match = APPLICATION_PATH.exec(path);
  if (match?.[1]) {
    const id = match[1].toLowerCase();
    return {
      crumbs: [lv.nav.groups.applicant, lv.myApplications.title, id.slice(0, 8)],
      page: <ApplicationDetail key={`applicant-${id}`} id={id} role="applicant" />,
    };
  }
  if (path === paths.reviewerQueue) {
    return { crumbs: [lv.nav.groups.reviewer, lv.queue.title], page: <ReviewerQueue key="queue" mode="queue" /> };
  }
  if (path === paths.reviewerRegistration) {
    return {
      crumbs: [lv.nav.groups.reviewer, lv.queue.registrationTitle],
      page: <ReviewerQueue key="registration" mode="registration" />,
    };
  }
  if (path === paths.smsCheck) return { crumbs: [lv.nav.groups.operators, lv.sms.title], page: <SmsCheck /> };
  if (path === paths.snapshots) return { crumbs: [lv.nav.groups.operators, lv.snapshots.title], page: <Snapshots /> };
  const reviewMatch = REVIEW_PATH.exec(path);
  if (reviewMatch?.[1]) {
    const id = reviewMatch[1].toLowerCase();
    return {
      crumbs: [lv.nav.groups.reviewer, lv.queue.title, id.slice(0, 8)],
      page: <ApplicationDetail key={`reviewer-${id}`} id={id} role="reviewer" />,
    };
  }
  return { crumbs: [lv.overview.title], page: <Overview /> };
}

/** LV | EN switch in the top bar. */
function LanguageToggle() {
  const { language, setLanguage, t } = useLanguage();
  return (
    <div className="language-toggle" role="group" aria-label={t.topbar.language}>
      {LANGUAGES.map((option) => (
        <button
          key={option}
          type="button"
          lang={option}
          className={`language-option${option === language ? " language-active" : ""}`}
          aria-pressed={option === language}
          onClick={() => setLanguage(option)}
        >
          {option.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function Shell() {
  const lv = useT();
  const path = usePath();
  const { crumbs, page } = resolve(path, lv);
  return (
    <div className="shell">
      <Sidebar />
      <div className="main">
        <header className="topbar">
          <span className="breadcrumb">
            <span className="muted">{lv.app.title}</span>
            {crumbs.map((crumb, index) => (
              <span key={`${crumb}-${index}`} className="breadcrumb-part">
                <span className="breadcrumb-sep" aria-hidden="true">/</span>
                <span className={index === crumbs.length - 1 ? undefined : "muted"}>{crumb}</span>
              </span>
            ))}
          </span>
          <div className="chips">
            <span className="chip mono">{lv.topbar.chain} {CHAIN_ID}</span>
            <span className="chip">{lv.topbar.consensus}</span>
            <LanguageToggle />
          </div>
        </header>
        <main className="content">
          {page}
          <footer className="site-footer">
            <span>{lv.app.academicNotice}</span>
            <span>{lv.footer.group}</span>
          </footer>
        </main>
      </div>
    </div>
  );
}

export function App() {
  return (
    <LanguageProvider>
      <SessionProvider>
        <Shell />
      </SessionProvider>
    </LanguageProvider>
  );
}
