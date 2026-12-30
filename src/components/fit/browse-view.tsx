// Fit cards and their paging links. The browse filters are browse-filters.tsx.
import Link from "next/link";
import { toBrowseSearch, type BrowseQuery } from "#/lib/fits/filters";
import type { FitCard } from "#/lib/site/loaders";
import { isShared } from "#/lib/fits/visibility";
import { StandingBadge, StatusBadge, count } from "#/components/ui";
import { ItemIcon } from "#/components/item-text";
import { BookmarkButton } from "#/components/fit/controls";

/** How many module kinds a card shows before it sums up the rest. */
const CARD_MODULES = 10;

/** The fit's modules as their icons, each kind once with its count (the game's lowercase "x"). */
function CardModules({ modules }: { modules: FitCard["modules"] }) {
  if (modules.length === 0) return null;
  const shown = modules.slice(0, CARD_MODULES);
  const rest = modules.slice(CARD_MODULES).reduce((sum, module) => sum + module.count, 0);
  return (
    <span className="fit-card__modules" role="img" aria-label={`Modules: ${modules.map((module) => (module.count > 1 ? `${module.name} x${module.count}` : module.name)).join(", ")}`}>
      {shown.map((module) => (
        <span key={module.def} className="fit-card__module" title={module.name}>
          <ItemIcon src={module.icon} size={40} />
          {module.count > 1 && <span className="fit-card__module-count">x{module.count}</span>}
        </span>
      ))}
      {rest > 0 && <span className="fit-card__module-more">+{rest}</span>}
    </span>
  );
}

/** The fit's headline hull specs. The card shows short labels and bare numbers; the full label and unit are in the tooltip and for screen readers. */
function CardStats({ stats }: { stats: FitCard["stats"] }) {
  if (stats.length === 0) return null;
  return (
    <dl className="fit-card__stats">
      {stats.map((stat) => (
        <div key={stat.id} className="fit-card__stat" title={`${stat.label}: ${stat.text}${stat.unit ? ` ${stat.unit}` : ""}`}>
          <dt>
            <span aria-hidden="true">{stat.short}</span>
            <span className="sr-only">{stat.label}</span>
          </dt>
          <dd>
            {stat.text}
            {stat.unit && <span className="sr-only"> {stat.unit}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** `canBookmark`: the viewer is signed in, so a published card carries the bookmark toggle. */
export function FitCardView({ card, canBookmark = false }: { card: FitCard; canBookmark?: boolean }) {
  return (
    <li className="fit-card">
      <Link className="fit-card__link" href={`/fits/${card.id}`}>
        <span className="fit-card__head">
          <ItemIcon src={card.hullIcon} size={72} className="fit-card__hull-icon" />
          <span className="fit-card__head-text">
            <span className="fit-card__hull">{card.hullName}</span>
            <span className="fit-card__title">{card.title}</span>
          </span>
        </span>
        <CardModules modules={card.modules} />
      </Link>
      <CardStats stats={card.stats} />
      <span className="fit-card__meta">
        <Link className="link" href={`/u/${encodeURIComponent(card.authorUserId)}`}>
          {card.authorName}
        </Link>
      </span>
      <span className="fit-card__foot">
        <span className="fit-card__counts">
          <span className="rating">{count(card.votes, "UPVOTE")}</span>
          <span>{count(card.comments, "COMMENT")}</span>
          {card.rating !== null && card.standing !== "outdated" && <span className="rating">RATING {card.rating}</span>}
        </span>
        <span className="flex flex-wrap gap-1">
          {card.atlas && (
            <span className="chip" title="Main Atlas region and ship level">
              {card.atlas}
            </span>
          )}
          {card.status !== "published" && <StatusBadge status={card.status} />}
          <StandingBadge standing={card.standing} quiet />
          {canBookmark && isShared(card.status) && <BookmarkButton fitId={card.id} bookmarked={card.bookmarked} />}
        </span>
      </span>
      {card.tags.length > 0 && (
        <span className="fit-card__tags flex flex-wrap gap-1">
          {card.tags.map((tag) => (
            <Link key={tag} className="chip" href={`/?tag=${encodeURIComponent(tag)}`}>
              {tag.toUpperCase()}
            </Link>
          ))}
        </span>
      )}
    </li>
  );
}

export function FitCards({ cards, empty, canBookmark = false }: { cards: FitCard[]; empty: string; canBookmark?: boolean }) {
  if (cards.length === 0) return <div className="empty-state">{empty}</div>;
  return (
    <ul className="fit-cards">
      {cards.map((card) => (
        <FitCardView key={card.id} card={card} canBookmark={canBookmark} />
      ))}
    </ul>
  );
}

/** The link to the next page of the same browse state. */
export function MoreLink({ query, cursor, path = "/" }: { query: BrowseQuery; cursor: string | null; path?: string }) {
  if (!cursor) return null;
  const search = new URLSearchParams(toBrowseSearch(query));
  search.set("cursor", cursor);
  return (
    <div className="flex justify-center">
      <Link className="btn btn--quiet" href={`${path}?${search.toString()}`}>
        MORE FITS
      </Link>
    </div>
  );
}

/** The link to the next page of the bookmarks list (its cursor is its own, not a browse state). */
export function MoreBookmarks({ cursor }: { cursor: string | null }) {
  if (!cursor) return null;
  return (
    <div className="flex justify-center">
      <Link className="btn btn--quiet" href={`/bookmarks?${new URLSearchParams({ cursor })}`}>
        MORE FITS
      </Link>
    </div>
  );
}
