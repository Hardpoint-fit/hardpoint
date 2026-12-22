"use client";

// The builder's ATLAS panel: the hull's level and its points, the game's example builds, a search, the map,
// and every node held. The map is the quick way in; the search results and the list are plain buttons that
// can take, change and return any node without it. What an edit does is atlas.ts's; this only asks for it.
import { useEffect, useMemo, useRef, useState, type Dispatch } from "react";
import type { CatalogAtlasNode, OpenProgression } from "#/lib/engine/types";
import type { BuilderAction } from "#/components/builder/state";
import { Panel } from "#/components/ui";
import { budgetOf, choiceFor, effectsOf, indexAtlas, landmarkOf, levelOf, picksOf, returnedWith, routeTo, searchAtlas, type AtlasIndex, type Picks, type Refusal } from "./atlas";
import { AtlasMap, type MapFocus } from "./atlas-map";
import { AtlasSummary, MapHint, NodeWords } from "./atlas-summary";
import type { CatalogAtlas } from "#/lib/engine/types";
import "./atlas.css";

/** How many search results are listed at first, and more at each press; the map lights them all. */
export const RESULTS = 30;
const NONE: ReadonlySet<number> = new Set();
const points = (count: number) => `${count} ${count === 1 ? "POINT" : "POINTS"}`;

export function refusalText(index: AtlasIndex, progression: OpenProgression, refusal: Refusal): string {
  switch (refusal.reason) {
    case "disabled":
      return "NOT AVAILABLE IN THIS BUILD.";
    case "rival":
      return `CAN'T BE HELD WITH ${index.nodes.get(refusal.rival)?.name ?? "ANOTHER NODE"}.`;
    case "unreachable":
      return "NOTHING YOU CAN TAKE LEADS THERE.";
    case "points": {
      const region = budgetOf(index, progression).sigilRegion;
      return refusal.sigilOnly && region ? `THE POINTS LEFT ARE FROM A SIGIL, FOR ${index.regions.get(region)?.name ?? region.toUpperCase()} ONLY.` : `${points(refusal.short)} SHORT.`;
    }
  }
}

export function AtlasEditor({ atlas, progression, dispatch }: { atlas: CatalogAtlas; progression: OpenProgression; dispatch: Dispatch<BuilderAction> }) {
  const index = indexAtlas(atlas);
  const [hovered, setHovered] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [query, setQuery] = useState("");
  const [listed, setListed] = useState(RESULTS);
  /** Said to a screen reader after an edit. */
  const [said, setSaid] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const heldList = useRef<HTMLDetailsElement>(null);
  /** The held node whose button gets the focus once the returned one is gone from the list. */
  const focusNext = useRef<number | null | undefined>(undefined);
  const [example, setExample] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [picked, setPicked] = useState<Picks>({});

  const budget = budgetOf(index, progression);
  const picks = useMemo(() => ({ ...picksOf(index, progression), ...picked }), [index, progression, picked]);
  const held = useMemo(() => new Set(progression.nodes.map((node) => node.id)), [progression.nodes]);
  // Ordered by what was held when the search was typed, so a result doesn't move as it is taken.
  const heldNow = useRef(progression.nodes);
  heldNow.current = progression.nodes;
  const found = useMemo(() => searchAtlas(index, query, heldNow.current), [index, query]);
  const lit = useMemo(() => (query.trim() ? new Set(found.map((node) => node.id)) : null), [found, query]);
  const stale = progression.nodes.length > 0 && progression.atlasRevision !== atlas.revision;

  const active = hovered ?? selected;
  const marks = useMemo(() => {
    if (active === null || active === atlas.startNode) return { held, marked: NONE, tone: "take" as const, active, lit };
    if (held.has(active)) return { held, marked: new Set(returnedWith(index, progression, active)), tone: "return" as const, active, lit };
    const { path, refusal } = routeTo(index, progression, active);
    return { held, marked: new Set(path), tone: refusal ? ("refuse" as const) : ("take" as const), active, lit };
  }, [active, atlas.startNode, held, index, lit, progression]);

  const take = (id: number) => {
    const { path, refusal } = routeTo(index, progression, id);
    if (!refusal) setSaid(`Took ${path.length} ${path.length === 1 ? "node" : "nodes"}. ${budget.spent + path.length} of ${budget.total} points spent.`);
    dispatch({ type: "atlasTake", id, picks });
  };
  const giveBack = (id: number) => {
    const gone = returnedWith(index, progression, id);
    setSaid(`Returned ${gone.length} ${gone.length === 1 ? "node" : "nodes"}. ${budget.spent - gone.length} of ${budget.total} points spent.`);
    if (heldList.current?.contains(document.activeElement)) {
      const ids = progression.nodes.map((each) => each.id);
      const at = ids.indexOf(id);
      focusNext.current = [...ids.slice(at + 1), ...ids.slice(0, at).reverse()].find((each) => !gone.includes(each)) ?? null;
    }
    dispatch({ type: "atlasReturn", id });
  };
  useEffect(() => {
    if (focusNext.current === undefined) return;
    const target = heldList.current?.querySelector<HTMLElement>(`[data-node="${focusNext.current}"] > :last-child`) ?? search.current;
    focusNext.current = undefined;
    target?.focus();
  }, [progression.nodes]);
  const choose = (node: CatalogAtlasNode, choice: number) => {
    setPicked((current) => ({ ...current, [node.region]: choice }));
    dispatch({ type: "atlasChoose", id: node.id, choice });
  };
  const show = (id: number) => {
    setSelected(id);
    setFocus({ id });
  };
  const load = () => {
    dispatch({ type: "atlasExample", id: example });
    setPicked({});
    setReplacing(false);
    setSelected(null);
    setFocus({ id: null });
  };

  /** A node's name, and for a small one the named node it is by: many share a name. */
  const called = (node: CatalogAtlasNode) => {
    const landmark = landmarkOf(index, node);
    return landmark ? `${node.name} near ${landmark.name}` : node.name;
  };
  const nearby = (node: CatalogAtlasNode) => {
    const landmark = landmarkOf(index, node);
    return landmark && <span className="note atlas-row__near">BY {landmark.name}</span>;
  };
  /** Take or return, with what it costs or gives back. */
  const action = (node: CatalogAtlasNode) => {
    if (node.id === atlas.startNode) return null;
    if (held.has(node.id)) {
      const count = returnedWith(index, progression, node.id).length;
      return (
        <button type="button" className="btn btn--quiet" aria-label={`Return ${called(node)}${count > 1 ? ` and the ${count - 1} nodes after it` : ""}`} onClick={() => giveBack(node.id)}>
          RETURN {count > 1 ? count : ""}
        </button>
      );
    }
    const { path, refusal } = routeTo(index, progression, node.id);
    return refusal ? (
      <span className="note tone-negative">{refusalText(index, progression, refusal)}</span>
    ) : (
      <button type="button" className="btn btn--quiet" aria-label={`Take ${called(node)} for ${points(path.length).toLowerCase()}`} onClick={() => take(node.id)}>
        TAKE · {path.length}
      </button>
    );
  };
  const choiceSelect = (node: CatalogAtlasNode, choice: number) =>
    node.choices.length > 0 && (
      <select className="select atlas-choice" aria-label={`Stat of ${called(node)}`} value={choice} onChange={(event) => choose(node, Number(event.target.value))}>
        {!node.choices.includes(choice) && <option value={choice}>CHOOSE ONE</option>}
        {node.choices.map((id) => (
          <option key={id} value={id}>
            {index.stats.get(id)?.text ?? id}
          </option>
        ))}
      </select>
    );

  const node = active === null ? null : (index.nodes.get(active) ?? null);
  const choiceOf = (id: number) => progression.nodes.find((each) => each.id === id)?.choice ?? 0;
  return (
    <Panel
      title="ATLAS"
      className="atlas"
      aside={
        <span className={budget.spent < budget.total ? "atlas__unspent" : "note"}>
          {budget.spent}/{budget.total} POINTS
        </span>
      }
    >
      <div className="atlas__controls">
        <label className="field atlas__level">
          SHIP LEVEL
          <select className="select" value={levelOf(atlas, progression.xp)} onChange={(event) => dispatch({ type: "level", level: Number(event.target.value) })}>
            {Array.from({ length: atlas.maxLevel }, (_, i) => i + 1).map((level) => (
              <option key={level} value={level}>
                LVL {level}
              </option>
            ))}
          </select>
        </label>
        <div className="field atlas__example">
          <label htmlFor="atlas-example">EXAMPLE BUILD</label>
          <span className="atlas__row">
            <select
              id="atlas-example"
              className="select"
              value={example}
              onChange={(event) => {
                setExample(event.target.value);
                setReplacing(false);
              }}
            >
              <option value="">PICK ONE</option>
              {atlas.examples.map((each) => (
                <option key={each.id} value={each.id}>
                  {each.name}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn--quiet" disabled={!example} onClick={() => (held.size > 0 ? setReplacing(true) : load())}>
              LOAD
            </button>
          </span>
        </div>
        <label className="field atlas__search">
          FIND A NODE
          <input ref={search} className="input" type="search" value={query} placeholder="NAME, REGION OR EFFECT" onChange={(event) => {
              setQuery(event.target.value);
              setListed(RESULTS);
            }} />
        </label>
      </div>
      {example && !replacing && <p className="note">{atlas.examples.find((each) => each.id === example)?.note.toUpperCase()}</p>}
      {replacing && (
        <div className="atlas__row" role="alert">
          <span className="note">
            THIS REPLACES THE {held.size} {held.size === 1 ? "NODE" : "NODES"} YOU HOLD.
          </span>
          <button type="button" className="btn" onClick={load}>
            REPLACE
          </button>
          <button type="button" className="btn btn--quiet" onClick={() => setReplacing(false)}>
            KEEP MINE
          </button>
        </div>
      )}
      {budget.sigil > 0 && (
        <p className="note">
          A SIGIL GIVES {budget.sigil} OF THESE POINTS, FOR {index.regions.get(budget.sigilRegion!)?.name ?? budget.sigilRegion!.toUpperCase()} ONLY.
        </p>
      )}
      {stale && (
        <div className="atlas__row" role="status">
          <span className="note tone-negative">THE ATLAS CHANGED SINCE THESE NODES WERE PICKED.</span>
          <button type="button" className="btn btn--quiet" onClick={() => dispatch({ type: "atlasSettle" })}>
            KEEP WHAT STILL WORKS
          </button>
        </div>
      )}

      <div className="atlas__stage">
        <AtlasMap
          index={index}
          marks={marks}
          focus={focus}
          label={`Atlas map, ${held.size} of ${budget.total} points spent. Use the search and the list of held nodes to change it without the map.`}
          onHover={setHovered}
          onPick={(id, touch) => {
            setSelected(id);
            // A finger covers what it points at, so a tap only shows the node; its button does the rest.
            if (id === null || touch || id === atlas.startNode) return;
            if (held.has(id)) giveBack(id);
            else take(id);
          }}
        />
        <div className="atlas-card" data-empty={node === null}>
          {node === null ? (
            <MapHint />
          ) : (
            <>
              <span className="atlas-card__name" style={{ color: index.regions.get(node.region)?.hue }}>
                {node.name || "START"}
              </span>
              <span className="note">
                {[index.regions.get(node.region)?.name, node.kind.toUpperCase()].filter(Boolean).join(" · ")}
              </span>
              {(held.has(node.id) && choiceSelect(node, choiceOf(node.id))) || (
                <NodeWords effects={effectsOf(index, node, held.has(node.id) ? choiceOf(node.id) : choiceFor(node, picks))} drawbacks={node.drawbacks} />
              )}
              {!held.has(node.id) && node.choices.length > 1 && <span className="note">OR ONE OF {node.choices.length - 1} OTHER STATS ONCE TAKEN</span>}
              {action(node)}
            </>
          )}
        </div>
      </div>

      {lit && (
        <div className="atlas-list" role="region" aria-label="Search results">
          <span className="note" role="status">
            {found.length === 0 ? "NO NODE MATCHES." : found.length > listed ? `${found.length} NODES MATCH. THE FIRST ${listed}:` : `${found.length} ${found.length === 1 ? "NODE MATCHES" : "NODES MATCH"}.`}
          </span>
          <ul>
            {found.slice(0, listed).map((each) => (
              <li key={each.id} className="atlas-row" style={{ borderColor: index.regions.get(each.region)?.hue }}>
                <button type="button" className="atlas-row__name" aria-label={`Show ${called(each)} on the map`} onClick={() => show(each.id)}>
                  {each.name}
                  {nearby(each)}
                </button>
                <span className="atlas-row__words">
                  <NodeWords effects={effectsOf(index, each, held.has(each.id) ? choiceOf(each.id) : choiceFor(each, picks))} drawbacks={each.drawbacks} />
                </span>
                {action(each)}
              </li>
            ))}
          </ul>
          {found.length > listed && (
            <button type="button" className="btn btn--quiet" onClick={() => setListed(listed + RESULTS)}>
              SHOW MORE
            </button>
          )}
        </div>
      )}

      <span className="sr-only" role="status">
        {said}
      </span>
      <AtlasSummary index={index} nodes={progression.nodes} />
      {held.size > 0 && (
        <details ref={heldList} className="atlas-list">
          <summary className="btn btn--quiet">ALL NODES HELD ({held.size})</summary>
          <ul>
            {progression.nodes.map(({ id, choice }) => {
              const each = index.nodes.get(id);
              return each ? (
                <li key={id} data-node={id} className="atlas-row" style={{ borderColor: index.regions.get(each.region)?.hue }}>
                  <button type="button" className="atlas-row__name" aria-label={`Show ${called(each)} on the map`} onClick={() => show(id)}>
                    {each.name}
                    {nearby(each)}
                  {nearby(each)}
                  </button>
                  <span className="atlas-row__words">{choiceSelect(each, choice) || <NodeWords effects={effectsOf(index, each, choice)} drawbacks={each.drawbacks} />}</span>
                  {action(each)}
                </li>
              ) : null;
            })}
          </ul>
        </details>
      )}
    </Panel>
  );
}
