import type { ReactNode } from "react";
import { BrandMark, icons } from "./icons.tsx";
import { useT } from "./i18n/index.tsx";
import type { Dictionary } from "./i18n/lv.ts";
import { Link, paths, usePath } from "./router.tsx";
import { useSession } from "./session.tsx";

type Item = { label: string; icon: ReactNode; to?: string; match?: (path: string) => boolean };
type Group = { heading: string; items: Item[] };

function buildNavigation(lv: Dictionary): Group[] {
  const { groups, items } = lv.nav;
  return [
  {
    heading: groups.overview,
    items: [{ label: items.dashboard, icon: icons.dashboard, to: paths.overview, match: (p) => p === "/" }],
  },
  {
    heading: groups.applicant,
    items: [
      {
        label: items.myApplications,
        icon: icons.document,
        to: paths.myApplications,
        match: (p) => p.startsWith(paths.myApplications),
      },
      { label: items.newApplication, icon: icons.plus, to: paths.newApplication, match: (p) => p === paths.newApplication },
    ],
  },
  {
    heading: groups.reviewer,
    items: [
      {
        label: items.queue,
        icon: icons.queue,
        to: paths.reviewerQueue,
        match: (p) => p === paths.reviewerQueue || p.startsWith("/verificetajs/pieteikumi/"),
      },
      {
        label: items.registration,
        icon: icons.block,
        to: paths.reviewerRegistration,
        match: (p) => p === paths.reviewerRegistration,
      },
    ],
  },
  {
    heading: groups.operators,
    items: [
      { label: items.smsCheck, icon: icons.message, to: paths.smsCheck, match: (p) => p === paths.smsCheck },
      { label: items.snapshots, icon: icons.layers, to: paths.snapshots, match: (p) => p === paths.snapshots },
    ],
  },
];
}

function ActorBox() {
  const lv = useT();
  const { active } = useSession();
  const path = usePath();
  return (
    <Link
      to={paths.session}
      className={`actor${path === paths.session ? " actor-current" : ""}`}
      aria-current={path === paths.session ? "page" : undefined}
    >
      <span className={`actor-avatar${active ? ` actor-avatar-${active.role}` : ""}`}>{icons.user}</span>
      <span className="actor-text">
        <span className="actor-label">{lv.actor.label}</span>
        <span className="actor-name mono">{active ? active.id : lv.actor.none}</span>
        <span className="actor-hint">{active ? lv.actor.roles[active.role] : lv.actor.hint}</span>
      </span>
      <span className="actor-change" aria-hidden="true">›</span>
      <span className="visually-hidden">{lv.actor.change}</span>
    </Link>
  );
}

export function Sidebar() {
  const lv = useT();
  const path = usePath();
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
        {buildNavigation(lv).map((group) => (
          <div className="nav-group" key={group.heading}>
            <h2 className="nav-heading">{group.heading}</h2>
            <ul>
              {group.items.map((item) => {
                if (!item.to) {
                  return (
                    <li key={item.label}>
                      <span className="nav-item disabled" aria-disabled="true">
                        {item.icon}
                        <span>{item.label}</span>
                        <span className="nav-soon">{lv.nav.soon}</span>
                      </span>
                    </li>
                  );
                }
                const current = item.match?.(path) ?? false;
                return (
                  <li key={item.label}>
                    <Link
                      className={`nav-item${current ? " active" : ""}`}
                      to={item.to}
                      aria-current={current ? "page" : undefined}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <ActorBox />
    </aside>
  );
}
