import { useMemo, useState } from "react";
import { getSnapshot, OPERATORS, type OperatorId, type OperatorSnapshot, type PublicRegistration } from "../api.ts";
import { ErrorNotice, Notice, PageHeader } from "../components.tsx";
import { useT } from "../i18n/index.tsx";
import { aggregatorView, copiesDiffer } from "../snapshotCompare.ts";
import { useApi } from "../useApi.ts";

const POLL_MS = 3_000;
const MAX_ROWS = 100;

function useSnapshot(operator: OperatorId) {
  return useApi<OperatorSnapshot>((signal) => getSnapshot(operator, signal), [operator], POLL_MS);
}

function OperatorCard({ operator, snapshot }: { operator: OperatorId; snapshot: OperatorSnapshot | null }) {
  const lv = useT();
  const t = lv.snapshots;
  const state = !snapshot?.available ? "unavailable" : snapshot.fresh ? "fresh" : "stale";
  const label = state === "fresh" ? t.fresh : state === "stale" ? t.stale : t.unavailable;
  const age = snapshot?.ageSeconds ?? null;
  const max = snapshot?.maxAgeSeconds ?? 60;
  return (
    <section className={`panel operator-card operator-${state}`}>
      <header className="panel-header">
        <h2 className="mono">{operator}</h2>
        <span className={`freshness freshness-${state}`}>
          <span className="state-dot" aria-hidden="true" />
          {label}
        </span>
      </header>
      <div className="operator-stats">
        <div className="stat">
          <span className="stat-value mono">{snapshot?.blockNumber !== null && snapshot?.blockNumber !== undefined ? `#${snapshot.blockNumber}` : lv.common.dash}</span>
          <span className="stat-label">{t.block}</span>
        </div>
        <div className="stat">
          <span className="stat-value mono">{age === null ? lv.common.dash : t.seconds(age)}</span>
          <span className="stat-label">{t.age}</span>
        </div>
        <div className="stat">
          <span className="stat-value mono">{snapshot?.available ? snapshot.registrationCount : lv.common.dash}</span>
          <span className="stat-label">{t.names}</span>
        </div>
      </div>
      <div className="freshness-bar">
        <progress
          className={`freshness-progress freshness-${state}`}
          value={age === null ? max : Math.min(age, max)}
          max={max}
          aria-label={`${t.age}: ${age ?? "—"} / ${max} s`}
        />
        <span className="muted mono">{t.limit(max)}</span>
      </div>
    </section>
  );
}

type Row = { name: string; cells: Record<OperatorId, PublicRegistration | null>; differs: boolean };

function AggregatorTags({ aggregators }: { aggregators: PublicRegistration["authorisedAggregators"] }) {
  const t = useT().snapshots;
  if (aggregators.length === 0) return <span className="muted">{t.noAggregators}</span>;
  return (
    <>
      {aggregators.map((a) => (
        <span key={a.id} className="tag tag-node" title={a.id}>{a.displayName ?? `${a.id.slice(0, 10)}…`}</span>
      ))}
    </>
  );
}

export function Snapshots() {
  const lv = useT();
  const t = lv.snapshots;
  const lmt = useSnapshot("LMT");
  const tele2 = useSnapshot("Tele2");
  const bite = useSnapshot("Bite");
  const results = { LMT: lmt, Tele2: tele2, Bite: bite } as const;
  const [filter, setFilter] = useState("");

  const rows = useMemo<Row[]>(() => {
    const byOperator = Object.fromEntries(OPERATORS.map((operator) => [
      operator,
      new Map((results[operator].data?.registrations ?? []).map((r) => [r.canonicalSenderId, r])),
    ])) as Record<OperatorId, Map<string, PublicRegistration>>;
    const names = new Set(OPERATORS.flatMap((operator) => [...byOperator[operator].keys()]));
    return [...names].sort().map((name) => {
      const cells = Object.fromEntries(OPERATORS.map((operator) => [operator, byOperator[operator].get(name) ?? null])) as Row["cells"];
      return { name, cells, differs: copiesDiffer(cells) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lmt.data, tele2.data, bite.data]);

  const needle = filter.trim().toLowerCase();
  const matching = rows
    .filter((row) => row.name.includes(needle))
    .sort((a, b) => Number(b.differs) - Number(a.differs));
  const shown = matching.slice(0, MAX_ROWS);
  const differing = rows.filter((row) => row.differs).length;
  const error = lmt.error ?? tele2.error ?? bite.error;

  return (
    <>
      <PageHeader title={t.title} meta={t.subtitle} />
      <Notice tone="info"><p>{t.explain}</p></Notice>
      {error && <ErrorNotice error={error} />}
      <div className="operator-grid">
        {OPERATORS.map((operator) => (
          <OperatorCard key={operator} operator={operator} snapshot={results[operator].data} />
        ))}
      </div>

      <section className="panel">
        <header className="panel-header">
          <h2>{t.compare}</h2>
          <div className="panel-tools">
            {differing > 0 && <span className="tag tag-warn">{t.differs}: {differing}</span>}
            <label className="visually-hidden" htmlFor="snapshot-filter">{t.filter}</label>
            <input
              id="snapshot-filter"
              className="input input-small mono"
              placeholder={t.filter}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            <span className="panel-meta">{t.shown(shown.length, matching.length)}</span>
          </div>
        </header>
        <div className="table-wrap" tabIndex={0}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.columns.name}</th>
                {OPERATORS.map((operator) => <th key={operator} scope="col">{operator}</th>)}
                <th scope="col">{t.columns.aggregators}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => {
                const view = aggregatorView(row.cells);
                return (
                  <tr key={row.name} className={row.differs ? "row-differs" : undefined}>
                    <td className="mono strong">{row.name.toUpperCase()}</td>
                    {OPERATORS.map((operator) => {
                      const cell = row.cells[operator];
                      const key = cell ? cell.status : "missing";
                      return (
                        <td key={operator}>
                          <span className={`reg reg-${key.toLowerCase()}`}>{t.statuses[key]}</span>
                        </td>
                      );
                    })}
                    <td>
                      {view.kind === "same" ? (
                        <AggregatorTags aggregators={view.aggregators} />
                      ) : (
                        // The copies disagree: show each operator's own list.
                        OPERATORS.map((operator) => (
                          <div key={operator} className="aggregators-by-operator">
                            <span className="mono muted">{operator}: </span>
                            {view.byOperator[operator] === null
                              ? <span className="muted">{t.statuses.missing}</span>
                              : <AggregatorTags aggregators={view.byOperator[operator]!} />}
                          </div>
                        ))
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
