// What an Atlas build gives, in words: points by region, the keystones and notables by name, and the small
// nodes added up by stat. The builder and the fit page show the same one. No hooks: the server renders it.
import type { OpenAtlasNode } from "#/lib/engine/types";
import { effectsOf, summarize, type AtlasIndex } from "./atlas";
import "./atlas.css";

export function NodeWords({ effects, drawbacks }: { effects: readonly string[]; drawbacks: readonly string[] }) {
  return (
    <>
      {effects.map((text, i) => (
        <span key={`e${i}`} className="atlas-words">
          {text}
        </span>
      ))}
      {drawbacks.map((text, i) => (
        <span key={`d${i}`} className="atlas-words tone-negative">
          {text}
        </span>
      ))}
    </>
  );
}

/** How to work the map, for a mouse or for fingers (atlas.css shows one). */
export function MapHint() {
  return (
    <>
      <span className="note atlas-hint--mouse">DRAG TO MOVE · CLICK THE MAP, THEN SCROLL TO ZOOM · POINT AT A NODE TO SEE IT</span>
      <span className="note atlas-hint--touch">DRAG TO MOVE · PINCH TO ZOOM · TAP A NODE TO SEE IT</span>
    </>
  );
}

export function AtlasSummary({ index, nodes }: { index: AtlasIndex; nodes: readonly OpenAtlasNode[] }) {
  const { regions, named, small } = summarize(index, nodes);
  if (regions.length === 0) return null;
  return (
    <div className="atlas-summary">
      <ul className="atlas-summary__regions" aria-label="Points by region">
        {regions.map((region) => (
          <li key={region.moduleType} className="atlas-region" style={{ borderColor: region.hue }}>
            <span>{region.name}</span>
            <b>{region.points}</b>
            {region.modifiers !== null && (
              <span className="note">
                {region.modifiers} {region.modifiers === 1 ? "MODIFIER" : "MODIFIERS"} ACTIVE PER MODULE
              </span>
            )}
          </li>
        ))}
      </ul>
      {named.length > 0 && (
        <ul className="atlas-summary__named" aria-label="Keystones and notables">
          {named.map((node) => (
            <li key={node.id} className="atlas-named" style={{ borderColor: index.regions.get(node.region)?.hue }}>
              <span className="atlas-named__name">
                {node.name}
                {node.kind === "Keystone" && <span className="note"> · KEYSTONE</span>}
              </span>
              <NodeWords effects={effectsOf(index, node, 0)} drawbacks={node.drawbacks} />
            </li>
          ))}
        </ul>
      )}
      {small.length > 0 && (
        <ul className="atlas-summary__small" aria-label="Small nodes, added up">
          {small.map((stat) => (
            <li key={stat.id}>
              <span>{stat.text}</span>
              <span className="note">{stat.count === 1 ? "1 NODE" : `${stat.count} NODES`}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
