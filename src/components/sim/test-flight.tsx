"use client";

// The test flight page's client root: takes the fit (a published fit from the server, or the builder's
// hand-off in this browser), asks the engine for its verdict and every module's rolled facts, builds the
// simulated ship and hands it to the arena. An invalid fit shows its issues instead: it has no stats.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Panel } from "#/components/ui";
import { browserStorage, readTestFlight } from "#/components/builder/draft-storage";
import { indexCatalog } from "#/components/builder/rules";
import { isPlainestRoll } from "#/lib/engine/item-facts";
import type { EngineClient, EngineError } from "#/lib/engine/client";
import { currentFit, type StoredFit } from "#/lib/engine/legacy-fit";
import type { Catalog, EvaluationIssue, FactRow, OpenFit } from "#/lib/engine/types";
import { useEngine } from "#/lib/engine/use-engine";
import { buildSimShip, type SimShip } from "#/lib/sim/ship-model";
import { Arena } from "./arena";
import "./sim.css";

export type FlightSource = { kind: "fit"; id: string; title: string; fit: OpenFit } | { kind: "builder" };

type Phase =
  | { status: "loading"; what: string }
  | { status: "ready"; ship: SimShip; title: string }
  | { status: "invalid"; title: string; issues: string[] }
  | { status: "failed"; message: string }
  | { status: "empty" };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** An engine call, waiting out its rate limit a few times before giving up. */
async function patiently<T>(call: () => Promise<{ ok: true; value: T } | { ok: false; error: EngineError }>): Promise<{ ok: true; value: T } | { ok: false; error: EngineError }> {
  for (let tries = 0; ; tries++) {
    const result = await call();
    if (result.ok || result.error.kind !== "rateLimited" || tries >= 5) return result;
    await sleep(result.error.retryAfterMs ?? 2_000);
  }
}

async function prepare(engine: EngineClient, stored: StoredFit, title: string, onProgress: (what: string) => void): Promise<Phase> {
  onProgress("LOADING THE CATALOG");
  const response = await fetch("/api/catalog", { headers: { accept: "application/json" } });
  if (!response.ok) return { status: "failed", message: "THE TEST FLIGHT NEEDS THE ENGINE'S CATALOG, AND THE SITE HASN'T GOT ONE YET." };
  const cat = indexCatalog((await response.json()) as Catalog);
  // A hand-off left from before the Atlas is converted here; a saved fit comes converted from the server.
  const { fit } = currentFit(stored, cat.catalog);

  onProgress("CHECKING THE FIT");
  const verdict = await patiently(() => engine.evaluate(fit));
  if (!verdict.ok) return { status: "failed", message: verdict.error.message.toUpperCase() };
  const evaluation = verdict.value;
  if (!evaluation.valid) {
    const name = (issue: EvaluationIssue) => (issue.moduleIndex >= 0 ? `${cat.items.get(fit.modules[issue.moduleIndex]?.item.def ?? "")?.name ?? "MODULE"}: ` : "");
    return { status: "invalid", title, issues: evaluation.issues.map((issue) => `${name(issue)}${issue.message}`.toUpperCase()) };
  }

  // Each module's own roll: the catalog's facts for a plain roll, the engine's for anything rolled.
  const facts: (readonly FactRow[])[] = [];
  const asked = new Map<string, readonly FactRow[]>();
  for (const [i, module] of fit.modules.entries()) {
    const item = cat.items.get(module.item.def);
    if (!item) {
      facts.push([]);
      continue;
    }
    const lowest = item.roll.rarities[0] ?? "Normal";
    if (isPlainestRoll(module.item, lowest)) {
      facts.push(item.facts);
      continue;
    }
    const key = JSON.stringify(module.item);
    let rolled = asked.get(key);
    if (!rolled) {
      onProgress(`READING MODULE ${i + 1} OF ${fit.modules.length}`);
      const result = await patiently(() => engine.itemFacts(module.item));
      rolled = result.ok ? result.value.facts : item.facts;
      asked.set(key, rolled);
    }
    facts.push(rolled);
  }
  const hullName = cat.hulls.get(fit.hull.def)?.name ?? "UNKNOWN HULL";
  return { status: "ready", title, ship: buildSimShip({ fit, evaluation, items: cat.items, hullName, facts }) };
}

export function TestFlight({ source }: { source: FlightSource }) {
  const engine = useEngine();
  const [phase, setPhase] = useState<Phase>({ status: "loading", what: "LOADING" });

  useEffect(() => {
    let live = true;
    const handoff = source.kind === "fit" ? { fit: source.fit, title: source.title } : readTestFlight(browserStorage());
    if (!handoff) {
      setPhase({ status: "empty" });
      return;
    }
    prepare(engine, handoff.fit, handoff.title, (what) => live && setPhase({ status: "loading", what }))
      .then((next) => live && setPhase(next))
      .catch(() => live && setPhase({ status: "failed", message: "THE TEST FLIGHT COULDN'T REACH THE ENGINE. TRY AGAIN IN A MOMENT." }));
    return () => {
      live = false;
    };
  }, [engine, source]);

  const back = source.kind === "fit" ? { href: `/fits/${encodeURIComponent(source.id)}`, label: "BACK TO THE FIT" } : { href: "/fits/new", label: "BACK TO THE BUILDER" };
  const title = phase.status === "ready" || phase.status === "invalid" ? phase.title : source.kind === "fit" ? source.title : "";

  return (
    <main className="page page--wide">
      <div className="page-title flight-head">
        <div>
          <span className="eyebrow">TEST FLIGHT{phase.status === "ready" ? ` · ${phase.ship.hullName}` : ""}</span>
          <h1 className="flight-head__title">{title || "UNTITLED FIT"}</h1>
        </div>
        <Link className="btn btn--quiet" href={back.href}>
          {back.label}
        </Link>
      </div>
      {phase.status === "ready" ? (
        <Arena ship={phase.ship} />
      ) : (
        <Panel title="TEST FLIGHT">
          <div className="empty-state" role="status">
            {phase.status === "loading" && <span>{phase.what}</span>}
            {phase.status === "failed" && <span className="tone-negative">{phase.message}</span>}
            {phase.status === "empty" && <span>OPEN A TEST FLIGHT FROM THE BUILDER OR FROM A FIT&apos;S PAGE.</span>}
            {phase.status === "invalid" && (
              <>
                <span className="tone-negative">THIS FIT DOESN&apos;T PASS THE ENGINE, SO IT HAS NO STATS TO FLY WITH.</span>
                <ul className="flight-notes">
                  {phase.issues.map((issue, i) => (
                    <li key={i}>{issue}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </Panel>
      )}
    </main>
  );
}
