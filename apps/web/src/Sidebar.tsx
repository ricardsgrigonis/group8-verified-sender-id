import type { ReactNode } from "react";
import { BrandMark, icons } from "./icons.tsx";
import { lv } from "./i18n/lv.ts";

type Item = { label: string; icon: ReactNode; active?: boolean };
type Group = { heading: string; items: Item[] };

const { groups, items } = lv.nav;

const navigation: Group[] = [
  { heading: groups.overview, items: [{ label: items.dashboard, icon: icons.dashboard, active: true }] },
  {
    heading: groups.applicant,
    items: [
      { label: items.myApplications, icon: icons.document },
      { label: items.newApplication, icon: icons.plus },
    ],
  },
  {
    heading: groups.reviewer,
    items: [
      { label: items.queue, icon: icons.queue },
      { label: items.registration, icon: icons.block },
    ],
  },
  {
    heading: groups.operators,
    items: [
      { label: items.smsCheck, icon: icons.message },
      { label: items.snapshots, icon: icons.layers },
    ],
  },
];

export function Sidebar() {
  return (
    <aside className="sidebar">
      <div className="brand">
        <BrandMark />
        <div className="brand-text">
          <span className="brand-name">{lv.app.title}</span>
          <span className="brand-meta">{lv.app.tagline}</span>
          <span className="brand-version mono">{lv.app.version}</span>
        </div>
      </div>

      <nav className="nav" aria-label={lv.nav.label}>
        {navigation.map((group) => (
          <div className="nav-group" key={group.heading}>
            <h2 className="nav-heading">{group.heading}</h2>
            <ul>
              {group.items.map((item) => (
                <li key={item.label}>
                  {item.active ? (
                    <a className="nav-item active" href="/" aria-current="page">
                      {item.icon}
                      <span>{item.label}</span>
                    </a>
                  ) : (
                    <span className="nav-item disabled" aria-disabled="true">
                      {item.icon}
                      <span>{item.label}</span>
                      <span className="nav-soon">{lv.nav.soon}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="actor">
        <span className="actor-avatar">{icons.user}</span>
        <div className="actor-text">
          <span className="actor-label">{lv.actor.label}</span>
          <span className="actor-name">{lv.actor.none}</span>
          <span className="actor-hint">{lv.actor.hint}</span>
        </div>
      </div>
    </aside>
  );
}
