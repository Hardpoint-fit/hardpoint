"use client";

// The browse filters. A plain GET form, so the URL holds the whole browse state and the page works without
// JavaScript; with it, each change navigates to the URL the form would submit.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { MAX_SEARCH_LENGTH, parseBrowseParams, toBrowseSearch, type BrowseQuery, type SortKey } from "#/lib/fits/filters";
import type { HullInfo } from "#/lib/site/loaders";
import type { ModuleInfo } from "#/lib/site/module-search";
import { ModuleFilter } from "#/components/fit/module-filter";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "top-week", label: "TOP THIS WEEK" },
  { key: "top-all", label: "TOP ALL TIME" },
  { key: "new", label: "NEW" },
  { key: "discussed", label: "MOST DISCUSSED" },
];

/** How long typing in the search field rests before it is applied. */
const SEARCH_DELAY_MS = 400;

const unique = (values: string[]) => [...new Set(values)].sort();
const words = (value: string) => value.replace(/([a-z])([A-Z])/g, "$1 $2").toUpperCase();

/** The browse state a form holds, as the URL spells it. */
function searchOf(form: HTMLFormElement): string {
  const params = new URLSearchParams();
  for (const [name, value] of new FormData(form)) if (typeof value === "string") params.append(name, value);
  return toBrowseSearch(parseBrowseParams(params));
}

/** The filters in use that a phone folds away: everything but search and sort. */
function foldedCount(query: BrowseQuery): number {
  return [query.hull, query.hullClass, query.role, query.currentBuild, query.following].filter(Boolean).length + query.tags.length + query.modules.length;
}

type Props = {
  query: BrowseQuery;
  hulls: HullInfo[];
  /** The names of `query.modules`, for their chips. */
  selectedModules?: ModuleInfo[];
  action?: string;
  /** Shows "From pilots I follow", which means nothing to a signed-out reader. */
  signedIn?: boolean;
};

export function BrowseFilters({ query, hulls, selectedModules = [], action = "/", signedIn = false }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  // The fields own their values while they are edited. A new key draws them again from the URL.
  const [version, setVersion] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const search = toBrowseSearch(query);

  const settle = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const apply = (how: "push" | "replace" = "push") => {
    settle();
    if (!form.current) return;
    const next = searchOf(form.current);
    if (next === search) return;
    startTransition(() => router[how](next ? `${action}?${next}` : action, { scroll: false }));
  };
  const applySoon = () => {
    settle();
    timer.current = setTimeout(() => apply("replace"), SEARCH_DELAY_MS);
  };
  useEffect(() => settle, []);

  // The URL changed some other way (RESET, a tag on a card, Back): the fields follow it.
  useEffect(() => {
    if (pending || timer.current !== null || !form.current) return;
    if (searchOf(form.current) !== search) setVersion((current) => current + 1);
  }, [search, pending]);

  const classes = unique(hulls.map((hull) => hull.hullClass));
  const roles = unique(hulls.map((hull) => hull.role).filter((role) => role !== "None"));
  const folded = foldedCount(query);
  return (
    <form
      key={version}
      ref={form}
      className="filters"
      method="get"
      action={action}
      aria-label="Filters"
      aria-busy={pending}
      data-open={open}
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <label className="field filters__search">
        SEARCH
        <input className="input" type="search" name="q" defaultValue={query.q ?? ""} placeholder="TITLE, DESCRIPTION OR PILOT" maxLength={MAX_SEARCH_LENGTH} onChange={applySoon} />
      </label>
      <label className="field">
        SORT
        <select className="select" name="sort" defaultValue={query.sort} onChange={() => apply()}>
          {SORTS.map((sort) => (
            <option key={sort.key} value={sort.key}>
              {sort.label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className={`btn btn--quiet filters__toggle ${open ? "btn--on" : ""}`} aria-expanded={open} aria-controls="browse-filters-more" onClick={() => setOpen(!open)}>
        FILTERS{folded > 0 ? ` (${folded})` : ""}
      </button>
      <div id="browse-filters-more" className="filters__more">
        <ModuleFilter selected={selectedModules} onChange={() => apply()} />
        <label className="field">
          HULL
          <select className="select" name="hull" defaultValue={query.hull ?? ""} onChange={() => apply()}>
            <option value="">ANY</option>
            {[...hulls]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((hull) => (
                <option key={hull.def} value={hull.def}>
                  {hull.name}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          CLASS
          <select className="select" name="class" defaultValue={query.hullClass ?? ""} onChange={() => apply()}>
            <option value="">ANY</option>
            {classes.map((value) => (
              <option key={value} value={value}>
                {words(value)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          ROLE
          <select className="select" name="role" defaultValue={query.role ?? ""} onChange={() => apply()}>
            <option value="">ANY</option>
            {roles.map((value) => (
              <option key={value} value={value}>
                {words(value)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          TAG
          {/* Applied on Enter or on leaving the field: half a tag matches nothing. */}
          <input className="input" name="tag" defaultValue={query.tags.join(",")} placeholder="BRAWL, TURRET" maxLength={200} onBlur={() => apply()} />
        </label>
        <label className="check filters__check">
          <input type="checkbox" name="current" value="1" defaultChecked={query.currentBuild} onChange={() => apply()} />
          WORKS ON CURRENT BUILD
        </label>
        {signedIn && (
          <label className="check filters__check">
            <input type="checkbox" name="following" value="1" defaultChecked={query.following} onChange={() => apply()} />
            FROM PILOTS I FOLLOW
          </label>
        )}
      </div>
      {query.author && <input type="hidden" name="author" value={query.author} />}
      <span className="filters__buttons">
        <button type="submit" className="btn filters__apply">
          APPLY
        </button>
        {search !== "" && (
          <Link className="btn btn--quiet" href={action} onClick={settle}>
            RESET
          </Link>
        )}
        <span className="note" role="status">
          {pending ? "UPDATING" : ""}
        </span>
      </span>
    </form>
  );
}
