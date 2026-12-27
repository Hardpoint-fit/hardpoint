// Where a new fit starts: every hull in the build with its art, fitting grid, hardpoints and bare stats,
// searchable, filtered by role and sorted by role or stat. Changing the hull of a fit also says how many
// of its modules can't stay where they are.
import { useEffect, useMemo, useState } from "react";
import { Panel } from "#/components/ui";
import { ItemIcon } from "#/components/item-text";
import { baseIcon } from "#/lib/art/item-icon";
import type { CatalogHull, OpenFit } from "#/lib/engine/types";
import type { HullStatsByDef } from "#/lib/engine/hull-stats";
import { enumWords, roleName } from "./labels";
import { hullGroups, hullRoles, hullShape, misfits, openCells, slotCounts, type HullSort } from "./hulls";
import type { BuilderCatalog } from "./rules";

const CELL = 6;

/** The hull's fitting grid in small, its hardpoints in their colours. The counts beside it say the same in words. */
function GridGlyph({ hull }: { hull: CatalogHull }) {
  const { cols, rows, cells } = hullShape(hull);
  return (
    <svg className="hull-glyph" viewBox={`0 0 ${cols * CELL} ${rows * CELL}`} width={cols * CELL} height={rows * CELL} aria-hidden="true">
      {cells.map((cell) => (
        <rect key={`${cell.x},${cell.y}`} data-slot={cell.slot} x={cell.x * CELL + 0.5} y={cell.y * CELL + 0.5} width={CELL - 1} height={CELL - 1} />
      ))}
    </svg>
  );
}

/** Bare hull stats, asked for once the picker opens. Empty until they arrive, and if they never do. */
function useHullStats(): HullStatsByDef {
  const [stats, setStats] = useState<HullStatsByDef>({});
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/hull-stats", { signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setStats((await response.json()) as HullStatsByDef);
      })
      .catch(() => {
        // The picker works without them.
      });
    return () => controller.abort();
  }, []);
  return stats;
}

const SORTS: { value: HullSort; label: string }[] = [
  { value: "role", label: "ROLE" },
  { value: "effective-health", label: "MOST HEALTH" },
  { value: "max-speed", label: "FASTEST" },
];

export function HullPicker({ cat, fit = null, onPick, onCancel }: { cat: BuilderCatalog; /** The fit whose hull is being changed; null for a new one. */ fit?: OpenFit | null; onPick: (hull: string) => void; onCancel?: () => void }) {
  const hulls = cat.catalog.hulls;
  const current = fit?.hull.def ?? null;
  const stats = useHullStats();
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const [sort, setSort] = useState<HullSort>("role");
  const roles = useMemo(() => hullRoles(hulls), [hulls]);
  const groups = useMemo(() => hullGroups(hulls, { query, role, sort }, stats), [hulls, query, role, sort, stats]);
  const blocked = useMemo(() => new Map(fit ? hulls.map((hull) => [hull.def, misfits(cat, fit, hull.def)]) : []), [cat, fit, hulls]);
  const manyClasses = useMemo(() => new Set(hulls.map((hull) => hull.shipClass)).size > 1, [hulls]);
  const shown = groups.reduce((sum, group) => sum + group.hulls.length, 0);
  const hasStats = Object.keys(stats).length > 0;

  const card = (hull: CatalogHull, grouped: boolean) => {
    const lost = blocked.get(hull.def) ?? 0;
    const meta = [grouped ? null : roleName(hull.role), manyClasses ? enumWords(hull.shipClass) : null, `${openCells(hull)} CELLS`].filter(Boolean);
    return (
      <li key={hull.def}>
        <button type="button" className={`hull-card ${hull.def === current ? "hull-card--current" : ""}`} onClick={() => onPick(hull.def)} aria-pressed={hull.def === current}>
          <span className="hull-card__head">
            <ItemIcon src={baseIcon(hull.art)} size={72} />
            <span className="hull-card__text">
              <span className="hull-card__name">{hull.name}</span>
              <span className="hull-card__meta">{meta.join(" · ")}</span>
              {hull.def === current && <span className="hull-card__current">CURRENT HULL</span>}
              {hull.def !== current && lost > 0 && (
                <span className="hull-card__lost">
                  {lost} MODULE{lost === 1 ? "" : "S"} OUT OF PLACE
                </span>
              )}
            </span>
          </span>
          <span className="hull-card__layout">
            <GridGlyph hull={hull} />
            <span className="hull-card__slots">
              {slotCounts(hull).map(({ slot, count }) => (
                <span key={slot} className="hull-card__slot" data-slot={slot}>
                  <span className="hull-card__swatch" aria-hidden="true" />
                  {count} {enumWords(slot)}
                </span>
              ))}
            </span>
          </span>
          {hasStats && (
            <span className="hull-card__stats">
              {(stats[hull.def] ?? []).map((stat) => (
                <span key={stat.id} className="hull-card__stat" title={`${stat.label}: ${stat.text}${stat.unit ? ` ${stat.unit}` : ""}`}>
                  <span className="hull-card__stat-label">{stat.short}</span> <span>{stat.text}</span>
                </span>
              ))}
            </span>
          )}
        </button>
      </li>
    );
  };

  return (
    <Panel
      title={current ? "CHANGE HULL" : "CHOOSE A HULL"}
      aside={
        onCancel ? (
          <button type="button" className="btn btn--quiet btn--small" onClick={onCancel}>
            CANCEL
          </button>
        ) : (
          String(shown)
        )
      }
    >
      {current && <p className="note">MODULES STAY WHERE THEY ARE. THE GRID MARKS WHAT TO MOVE OR REMOVE, ONE MODULE AT A TIME.</p>}
      <div className="hull-filters">
        <label className="field">
          SEARCH
          <input className="input" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="NAME OR ROLE" />
        </label>
        <label className="field">
          SORT
          <select className="select" value={sort} onChange={(event) => setSort(event.target.value as HullSort)}>
            {SORTS.filter(({ value }) => value === "role" || hasStats).map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="hull-filters__roles" role="group" aria-label="Role">
          {[{ role: "", count: hulls.length }, ...roles].map((each) => (
            <button key={each.role} type="button" className={`btn btn--quiet btn--small ${role === each.role ? "btn--on" : ""}`} aria-pressed={role === each.role} onClick={() => setRole(each.role)}>
              {each.role === "" ? "ALL" : roleName(each.role)} {each.count}
            </button>
          ))}
        </div>
      </div>
      {groups.length === 0 && <div className="empty-state">NO HULL MATCHES. TRY ANOTHER NAME OR ROLE.</div>}
      {groups.map((group) => (
        <section key={group.role ?? "all"} className="hull-group" aria-label={group.role === null ? "Hulls" : roleName(group.role)}>
          {group.role !== null && <h2 className="hull-group__title">{roleName(group.role)}</h2>}
          <ul className="hull-list">{group.hulls.map((hull) => card(hull, group.role !== null))}</ul>
        </section>
      ))}
    </Panel>
  );
}
