import { CHAIN_ID, Overview } from "./Overview.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { lv } from "./i18n/lv.ts";

export function App() {
  return (
    <div className="shell">
      <Sidebar />
      <div className="main">
        <header className="topbar">
          <span className="breadcrumb">
            <span className="muted">{lv.app.title}</span>
            <span className="breadcrumb-sep" aria-hidden="true">/</span>
            <span>{lv.overview.title}</span>
          </span>
          <div className="chips">
            <span className="chip mono">{lv.topbar.chain} {CHAIN_ID}</span>
            <span className="chip">{lv.topbar.consensus}</span>
            <span className="chip chip-warn">{lv.topbar.synthetic}</span>
          </div>
        </header>
        <main className="content">
          <Overview />
          <footer className="site-footer">
            <span>{lv.app.academicNotice}</span>
            <span>{lv.footer.group}</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
