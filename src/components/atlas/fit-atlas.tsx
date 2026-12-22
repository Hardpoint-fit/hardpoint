"use client";

// The fit page's map: the same one the builder has, to look at only. The tree is large and most readers want
// the summary, so it is fetched when the map is opened.
import { useMemo, useState } from "react";
import type { CatalogAtlas, OpenAtlasNode } from "#/lib/engine/types";
import { effectsOf, indexAtlas } from "./atlas";
import { AtlasMap } from "./atlas-map";
import { MapHint, NodeWords } from "./atlas-summary";
import "./atlas.css";

const NONE: ReadonlySet<number> = new Set();

export function FitAtlasMap({ nodes }: { nodes: readonly OpenAtlasNode[] }) {
  const [state, setState] = useState<"closed" | "loading" | "failed" | CatalogAtlas>("closed");
  const open = async () => {
    setState("loading");
    try {
      const response = await fetch("/api/atlas");
      if (!response.ok) throw new Error(String(response.status));
      setState((await response.json()) as CatalogAtlas);
    } catch {
      setState("failed");
    }
  };
  if (typeof state === "object") return <ReadOnlyMap atlas={state} nodes={nodes} onClose={() => setState("closed")} />;
  return (
    <div className="atlas__row">
      <button type="button" className="btn btn--quiet" disabled={state === "loading"} onClick={open}>
        {state === "loading" ? "LOADING THE MAP" : state === "failed" ? "TRY AGAIN" : "SHOW THE MAP"}
      </button>
      {state === "failed" && (
        <span className="note tone-negative" role="alert">
          THE MAP COULDN&apos;T BE LOADED.
        </span>
      )}
    </div>
  );
}

function ReadOnlyMap({ atlas, nodes, onClose }: { atlas: CatalogAtlas; nodes: readonly OpenAtlasNode[]; onClose: () => void }) {
  const index = indexAtlas(atlas);
  const [hovered, setHovered] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const held = useMemo(() => new Set(nodes.map((node) => node.id)), [nodes]);
  const active = hovered ?? selected;
  const marks = useMemo(() => ({ held, marked: NONE, tone: "take" as const, active, lit: null }), [held, active]);
  const node = active === null ? null : (index.nodes.get(active) ?? null);
  const choice = node ? (nodes.find((each) => each.id === node.id)?.choice ?? node.choices[0] ?? 0) : 0;
  return (
    <>
      <div className="atlas__stage">
        <AtlasMap index={index} marks={marks} focus={null} label={`Atlas map of this fit, ${held.size} nodes held. The list below says what they give.`} onHover={setHovered} onPick={setSelected} />
        <div className="atlas-card" data-empty={node === null}>
          {node === null ? (
            <MapHint />
          ) : (
            <>
              <span className="atlas-card__name" style={{ color: index.regions.get(node.region)?.hue }}>
                {node.name || "START"}
              </span>
              <span className="note">{[index.regions.get(node.region)?.name, node.kind.toUpperCase(), held.has(node.id) ? "HELD" : null].filter(Boolean).join(" · ")}</span>
              <NodeWords effects={effectsOf(index, node, choice)} drawbacks={node.drawbacks} />
            </>
          )}
        </div>
      </div>
      <div className="atlas__row">
        <button type="button" className="btn btn--quiet" onClick={onClose}>
          HIDE THE MAP
        </button>
      </div>
    </>
  );
}
