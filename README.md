# hardpoint.fit

The Citadel theorycrafting site: a Next.js 16 app (App Router, Tailwind 3, TypeScript) where players build, publish and compare ship fits. It lives in its own repo, outside the Citadel monorepo. The site reads game data from the Citadel game data API, which lives in the monorepo (`tools/game-data-api`). Its design spec is `docs/superpowers/specs/2026-10-13-theorycrafting-design.md` in the monorepo.

## Commands

```
pnpm install
pnpm dev        # http://localhost:3000
pnpm test       # node --test, with scripts/node-hooks.mjs so tests load .tsx, JSON and the #/ alias
pnpm build      # needs no environment
pnpm typecheck
SMOKE_DATABASE_URL=postgres://... pnpm smoke   # after pnpm build; truncates that database
```

Nothing here needs the monorepo, except re-syncing the files the site copies from its Unity tree (next section).

`pnpm smoke` seeds the fixture fits (`src/lib/site/seed.mjs`) into a throwaway Postgres, serves the game data API fixtures from `src/lib/engine/stub-engine.mjs`, and starts the standalone server with the API up, with it down, and with no database, fetching every route. The "up" run names a public API address nothing listens on and reaches the stub on the internal one, so it also proves art URLs use the first and the share card's art fetch the second. Add `--serve` (`node --import ./scripts/node-hooks.mjs scripts/smoke.mjs --serve`) to leave the seeded site running for a look. For a database: `docker run --rm -e POSTGRES_PASSWORD=smoke -p 127.0.0.1:55437:5432 postgres:17-alpine`.

## Routes

| Route | What |
| --- | --- |
| `/` | Browse. Filters and sort live in the URL (`hull`, `class`, `role`, `tag`, `current=1`, `sort`, `cursor`). |
| `/fits/[id]` | A fit: the read-only grid, stats with their breakdowns, description, tags, votes, the fit string, comments. `opengraph-image` is its share card. |
| `/u/[userId]` | An author's published fits (and, to them, their drafts and link-only fits). |
| `/fly` | Test flight: fly a fit top-down against a stationary dummy. `?fit=<id>` flies a fit the viewer can see; with no id it flies what the builder's TEST FLIGHT button handed over in this browser. Kept out of search results. |
| `/admin/reports` | Open reports with hide and resolve. A 404 for anyone but a moderator. |
| `/admin/pilots` | Pilots, searched by name or user id: ban state, BAN (a reason, a confirm step, optionally hiding all their fits and comments) and UNBAN. Same access as `/admin/reports`. |

Pages read through `src/lib/site/loaders.ts` and write through the server actions in `src/app/actions.ts` (work in `src/lib/site/actions-core.ts`). With the API down they render the stored verdicts under a banner; without a database they show an unavailable state. The grid is `src/components/grid/` (see its `geometry.ts` and `model.ts`); `scale.ts` owns its cell size, from the game's 48px up to 88px as its panel allows.

## Who can see a fit

`fits.status` decides it, and `src/lib/fits/visibility.ts` says what each value means:

| Status | On the page | Who can open it | Where it is named |
| --- | --- | --- | --- |
| `draft` | ONLY YOU | Its author | Their own pages |
| `unlisted` | LINK ONLY | Anyone who has its address | Their own pages, and the bookmarks of people who opened it |
| `published` | EVERYONE | Anyone | Browse, search, the pilot's page and totals, followers' notifications |
| `hidden` | HIDDEN | Its author, after a moderator took it down | Their own pages |

A link-only fit takes votes, comments, bookmarks and reports like a published one. Its id is random, so its address can't be guessed, and its page asks search engines not to index it. The author shares by link from the builder's bar, and changes who can see the fit or copies its link under WHO CAN SEE IT on its page.

- Opening a draft to others needs the engine's verdict. Taking a published fit off the lists doesn't, so an outage or a build that broke the fit can't keep it public.
- The address stays the same through every change. Someone who had the link to a published fit can still open it once it is link-only; ONLY YOU closes it.
- What is saved while a fit is link-only adds nothing to its history, which everyone would see if it were published later.
- A copy of a link-only fit says BASED ON ANOTHER FIT, without its name or link.
- A moderator who restores a hidden fit puts it back to what it was (`hidden_from`).

A query that lists fits for other people asks for `status = 'published'`; one that serves someone who already has the fit's id asks for `sharedSql`. A place that gets this wrong the first way hides a link-only fit; the other way gives it away.

## Test flight

`/fly` flies a fit in a top-down arena (no pitch) against a stationary test dummy: turning, thrust and drift, the lock, turrets with tracking, range, magazines and crits, guided weapons, carpet bombs, drones, tactical modules, armor repairers, barriers and the reactor's heat, unstable state and scram. Open it from the TEST FLIGHT button in the builder (the fit as it is, unsaved changes included, handed over through localStorage under `citadel-fits:test-flight:v1`) or on a fit page.

- `src/lib/sim/` is the simulation, pure and deterministic (fixed 60 Hz steps, seeded hit and crit rolls). `ship-model.ts` builds the ship from the engine's spec rows, the fit's stat changes and each module's rolled facts (POST `/v1/items/facts`), combined the way the engine's own volley, burst, sustained DPS and time-to-scram rows show it does. `world.ts` steps everything; `flight.ts` and `turrets.ts` hold the motion and hit rules.
- `src/lib/sim/assumptions.ts` holds every rule the game doesn't publish (flight feel, the hit-chance curve, falloff past optimal, the crit multiplier, the unstable and scram thresholds), each with its value and the sentence the page shows under HOW THIS IS SIMULATED. Change a guess there and nowhere else.
- The page's AGAINST THE ENGINE panel puts the model's DPS, burst DPS and time to scram beside the engine's rows for the fit being flown. `src/lib/sim/sim.test.mjs` checks the same on recorded fits (`src/lib/sim/__fixtures__`, re-recorded with `node scripts/record-sim-fixtures.mjs <API URL>`), and that a flight held steady deals the engine's DPS and scrams when the engine says it would.
- `src/components/sim/` draws it: `arena.tsx` (canvas, loop, keys), `draw.ts` (one frame), `hud-state.ts` (the panels' numbers) and `sprites.ts` (top-down hull art in `public/sim/`, nose up; a hull without art is drawn as a chevron).

Module abilities, blast and burn damage, dashes and damage taken are not simulated yet; the page says so.

## Design tokens and font

The Unity files in the Citadel monorepo own these. They are visual style, so the site carries a synced copy, committed here so builds need nothing from the monorepo. Everything that is game data comes from the game data API (next section). When the Unity tokens or font change, re-sync from a monorepo checkout and commit the outputs:

```
pnpm sync:unity /path/to/monorepo
```

Each output names the monorepo commit it came from. The same command copies the game's rotation tables (`rotations`, `origins`, `shapes` and `footprints` from `Assets/Scripts/Runtime/ArenaUI/Panels/Fitting/UI/FittingPanel.fixture.json`) to `src/components/grid/rotation-tables.generated.json`, which the grid tests check `geometry.ts` against.

- `src/Citadel.Unity/Assets/Scripts/Runtime/ArenaUI/DesignSystem/tokens/tokens.{color,typography,spacing,sizing,components}.uss`: the sheets `ui-prototype/src/main.tsx` imports. `scripts/sync-unity.mjs` strips the Unity-only declarations (`-unity-*`, `resource()`) and writes `src/app/game-tokens.generated.css`, and the colour values the share card draws with (next/og can't read CSS variables, so the card, tier and text colours are resolved) to `src/app/card-tokens.generated.json`.
- `src/Citadel.Unity/ui-prototype/public/fonts/VCROSDNEUE.ttf`: copied to `src/app/fonts/` and loaded with `next/font/local`.
- Not derived here, but read with the catalog from the API: item art (`/v1/art/...`, each entity's `art` URLs), stat wording (`/v1/stats`: labels, whole-number, lower-is-better and inverted-sign rules), the Atlas (`/v1/atlas`: every node's place, neighbours, effects and choices, the regions' colours and labels, the example builds), and how the game draws its fitting grid (`/v1/ui/fitting-grid`, the game's UI style rather than game data: the 48px cell, slot inset, port notches, hardpoint icons and state colours). An API without the grid style leaves the site showing a note where the grid goes.

Never edit the outputs: change the Unity files and sync again. `globals.css` binds `--font-family` to the loaded font; `game-ui.css` holds the game-UI primitives (chamfered panel, tooltip plate, buttons, tier accents).

## The game data API and item art

The site is a client of the public API (`tools/game-data-api`, contract in its `openapi/openapi.json`, served at `https://api.thecitadel.com`). `src/lib/engine/` holds the client:

- `catalog-resources.ts` is the one module that knows which resource routes make up the catalog (`/v1/items`, `/v1/hulls`, `/v1/ciphers`, `/v1/artifacts`, `/v1/regalia-sets`, `/v1/atlas`, `/v1/regalia`, `/v1/heretical-specials`, `/v1/harmonic-sets`, `/v1/modifier-pools`, `/v1/qualities`, `/v1/placement-rules`, `/v1/grid-consumables`, `/v1/breach-tiers`) and assembles their bodies into the `Catalog` the builder and pages read.
- `client.ts` fetches them together, each with its own `If-None-Match`, so a revalidation is sixteen 304s; parts of two builds (a deploy landed between the requests) are fetched again once. It also calls `/v1/status`, `/v1/fits/evaluate`, `/v1/fits/import`, `/v1/fits/export`, `/v1/items/facts`, `/v1/grid-mods` and `/v1/roll`, reads the `{ error: { code, message } }` envelope (any 4xx is `rejected` with its message), and keeps a 429 (`rateLimited`, with `Retry-After`) and an unreachable API (`unavailable`: no answer, or a proxy's 502/503/504) apart from an API that answered with another 5xx (`failed`).
- `legacy-fit.ts` converts fits saved before the Atlas (OpenFit version 1) when they are read: affinity points go, rolls outside today's ranges are brought in, and ammo a module no longer takes becomes its default. Pages, the builder and the re-evaluation job all use it; the stored fit changes only when its author saves it.
- `/api/atlas` serves the Atlas alone, for the map a fit page opens on request. The builder has it in `/api/catalog`.
- Art: the API gives each item, hull, cipher, artifact and grid consumable an `art` object of `/v1/art/...` URLs (128px WebP; `@2x` before `.webp` is the 256px twin). The client makes them absolute with the **public** URL (`GAME_DATA_API_URL`), so the browser loads them straight from the API; nothing in the site names a host. `src/lib/art/item-icon.ts` applies the game's icon-choice rule over those URLs (identified artifact icon, else the rarity variant, else the base, else a placeholder). The share card is rendered on the server, which fetches its art from `GAME_DATA_API_INTERNAL_URL` instead.
- The tests run on responses recorded from the live API: `node scripts/record-fixtures.mjs <API URL>` rewrites `src/lib/engine/__fixtures__` (cut down to the items the tests use; the fits in it are the inputs), and `scripts/record-placement-oracle.mjs <local API URL>` the placement verdicts. `types.test.mjs` checks every fixture against `types.ts`.

## Environment

All optional, read at run time by `src/lib/config.ts` (through the server-only `src/lib/site-config.ts`). Without them the site renders read-only with "not configured" states.

| Variable | Use |
| --- | --- |
| `GAME_DATA_API_URL` | The game data API's public URL (`https://api.thecitadel.com`). Browsers call it for evaluate, import, export, item facts, grid mods and rolls, and load item art from it: the catalog's `/v1/art/...` URLs are made absolute with it. Also the server's fallback. |
| `GAME_DATA_API_INTERNAL_URL` | The API's URL for the server (Railway private network). Server reads, the cron, and the share card's art fetches use it. |
| `DATABASE_URL` | Fits database (Postgres). `node src/lib/fits/migrate.mjs` applies `src/lib/fits/schema.sql` and runs before the server in the container. |
| `CITADEL_OAUTH_CLIENT_ID`, `CITADEL_OAUTH_CLIENT_SECRET`, `SESSION_SECRET` | "Sign in with Citadel". `authEnabled` is true only when all three are set. The first two are this site's ID and key at the game, from its console. `SESSION_SECRET` is base64 of at least 32 random bytes (`openssl rand -base64 48`); it keys the session cookies, so changing it signs everyone out. |
| `CITADEL_OAUTH_ISSUER` | The game pilots sign in at. Default `https://beta.thecitadel.com`. Must be https, except on this machine. |
| `SITE_URL` | The canonical origin. Default `https://hardpoint.fit`. Sign-in completes at `SITE_URL/auth/callback`, and `www.<its host>` 308-redirects to it. Locally: `http://localhost:3000`. |
| `SITE_ADMIN_USER_IDS` | Comma-separated pilot ids that may moderate, and the only thing that makes a moderator. A pilot's id is the last part of their profile's address, `/u/<id>`. |
| `PORT` | Listen port (default 3000). |

The browser learns its config from the server: the root layout reads the environment per request and passes the public part (`apiUrl`, `authEnabled`) to `PublicConfigProvider`; client code calls `usePublicConfig()`. Nothing is inlined at build time, so one image serves every environment.

## Sign in with Citadel

Pilots sign in with their game account. The game does the signing in and tells the site who it was, so the site never handles a password. To the game the site is one of its services, and the exchange is standard OpenID Connect: `oauth4webapi` runs the protocol checks, and `jose` verifies the ID token's signature against the game's published keys and seals the cookies.

- `GET /auth/signin?returnTo=/path` (`src/lib/auth-routes.ts`, `src/lib/oidc.ts`) moves to `SITE_URL` if the request came to another host, then redirects to the game with PKCE (S256), `state` and `nonce`, which it keeps with `returnTo` in a 10-minute encrypted cookie, `__Host-citadel-signin`. `returnTo` must be a path on this site (`safeReturnTo`); anything else becomes `/`.
- The game sends the pilot back to `GET /auth/callback` with a code that works once. The site checks `state` and the `iss` parameter, redeems the code with its key and the PKCE verifier, and verifies the ID token (signature, `iss`, `aud`, `exp`, `nonce`). From the ID token it reads the account's id (`sub`) and callsign (`preferred_username`) and nothing else. A pilot who hasn't chosen a callsign is shown as `PILOT`.
- The account's id is the pilot's id, as stored in `author_user_id`, unless the account is linked to an old pilot (Old pilots, below). If that lookup fails, sign-in stops with a 503: carrying on would sign an old pilot in as a new, empty one.
- The session is `__Host-citadel-session`: a JWE (`dir`, A256GCM, key derived from `SESSION_SECRET` with HKDF), HttpOnly, Secure, SameSite=Lax, host-only on `SITE_URL`'s host, re-issued by the proxy once it is a day old but never valid past 30 days from sign-in, after which it is cleared. It holds the pilot's id and name. The name is read at sign-in only, so a new callsign shows at the next sign-in. No server-side store.
- `POST /auth/signout` clears it, and is refused unless `Origin` (or `Sec-Fetch-Site: same-origin`) shows it came from the site.
- `src/lib/auth.ts` reads the session for `currentAuthor`, `requireAuthor`, `isAdmin` and `requireAdmin` (rules in `auth-core.ts`): reads never throw; writes refuse 401 signed out and 503 when sign-in isn't configured. A moderator is a pilot listed in `SITE_ADMIN_USER_IDS`, read on every request.
- A banned pilot (`pilot_bans`, `src/lib/fits/bans.ts`) is refused on every write with "Your account is suspended from posting.": actions-core checks it on the one path every write takes. Reads stay open, and site admins can't be banned.

Tests run the whole flow against a local fake game (`src/lib/fake-idp.mjs`), and `pnpm smoke` signs in through it on the built server.

### Old pilots

Pilots who last signed in before December 2026 have ids that start with `user_`, from sign-in accounts the game has since deleted. Their fits and comments are still here, but no account signs in under those ids. `pilot_accounts` links an old pilot to the game account that person has now (`src/lib/fits/accounts.ts`), and from then on that account signs in as the old pilot, with their fits, votes and profile address.

A link is made by hand, because nothing in the game's data proves who an old pilot was. A matching callsign doesn't either.

1. The person chooses a callsign in the game, signs in here once and sends you the address of their profile. The last part is their new account id. Ask them not to vote, comment or save anything yet: an account with something of its own can't be linked. Without a callsign, their old fits would show `PILOT` as the author.
2. Check that they are who they say they are.
3. In a shell on the `site` container (`railway ssh -s site`), run `node src/lib/fits/link-pilot.mjs <old pilot id> <new account id>`. It checks the link, shows both names and changes nothing.
4. Run it again with `--yes`, then ask them to sign out and in. Until they do, the site refuses what they write and tells them to sign in again.

The first id must be an old one, starting with `user_`, and the second must not. The command refuses an account that already has fits, comments, votes or anything else of its own, since linking would leave those behind. It also refuses a pilot or an account that is already linked.

## Re-evaluation job

When the game data API ships a new build, every published or link-only fit needs a fresh verdict. `src/jobs/reevaluate.ts` does that: it reads the build from the API's `/v1/status`, evaluates those fits (not drafts or hidden ones) that have no verdict for it in batches of 50 with at most 4 requests in flight, and stores each one through the same revision guard the site uses, so a fit edited meanwhile keeps its newer content. It is idempotent, logs counts only (never fit contents), waits out an API 429 (`Retry-After`, at most 5 waits), stops quietly if the API is down or erroring (exit 0; the next run continues), stops after 10 minutes, and exits 1 only when the database fails or `DATABASE_URL` / `GAME_DATA_API_INTERNAL_URL` is missing.

It runs from the site's own image, with no build step: Node strips the types, and the image carries the job's few files next to the standalone `node_modules` (`pg`). On Railway it is the `reevaluate` service, built from the same repo and Dockerfile (Deploy, below), with:

- Start command: `node src/jobs/reevaluate.ts`
- Cron schedule: `*/15 * * * *`
- Variables: `DATABASE_URL` (same database) and `GAME_DATA_API_INTERNAL_URL` (the API's private-network URL, so it uses the private bucket).

It also asks again for a valid verdict stored before the API sent `sections`, `modifierGroups` or a modifier source's stacked lines (`parts`), where the stored stats lack the key, so a field the API adds reaches every fit page within a few runs. Until then the page shows what it has: a missing `sections` reads "STATS APPEAR AFTER THE NEXT CHECK.", and a missing `modifierGroups` lists MODIFIERS from `stats`, one line per stat and stage, as the site did before. A verdict the job stores from an API that doesn't send `modifierGroups` keeps the key as null, so the job doesn't ask that API again in a loop; such a fit keeps the per-stage list until the next build, so deploy the API before the site. An outdated fit's last valid verdict is never asked again, so it keeps the per-stage list.

Locally: `DATABASE_URL=... GAME_DATA_API_INTERNAL_URL=http://localhost:8080 node src/jobs/reevaluate.ts`. Keep the job's imports to erasable TypeScript with explicit `.ts` paths and nothing from Next.

## Deploy

The site runs on Railway in project `citadel-game-data` (workspace `Martino`, environment `production`, region US East), beside the game data API:

| Service | What |
| --- | --- |
| `site` | This repo's Dockerfile, port 3000, health check `/healthz`. https://hardpoint.fit is canonical; `www.hardpoint.fit` redirects to it, and `fits.alpha.thecitadel.com` and https://site-production-ed67.up.railway.app serve the same site. |
| `reevaluate` | The same image as a cron, every 15 minutes (Re-evaluation job, above). |
| `Postgres` | The fits database. Only the site and the cron reach it, over the private network. |
| `api` | The game data API at https://api.thecitadel.com. It is deployed from the Citadel monorepo (`tools/game-data-api/deploy/deploy.sh`), never from here. |

Railway builds `site` and `reevaluate` from GitHub: every push to `main` deploys both once CI (`.github/workflows/ci.yml`) passes on the commit. So `main` holds only what should be live. A site change that needs a newer API waits on another branch until that API is deployed, because the site reads the API's fields.

`deploy/deploy.sh` owns the Railway settings for the site's services. It needs a logged-in `railway` CLI and `jq`:

- `deploy/deploy.sh setup` reconciles the services, their settings, variables and domains, and is safe to re-run. The game data API's deploy script creates the project and owns `api`, and neither script touches the other's services.
- `deploy/deploy.sh dns` prints the DNS records the custom domains need. `hardpoint.fit` is registered on Namecheap. The `thecitadel.com` zone is in Vercel (team `thecitadelgame`).
- `deploy/deploy.sh oauth <client_id>` turns on "Sign in with Citadel" (next section).

`setup` sets these variables. `site` gets `PORT=3000`, `SITE_URL=https://hardpoint.fit`, `GAME_DATA_API_URL=https://api.thecitadel.com`, `GAME_DATA_API_INTERNAL_URL` (the API's private domain and port, `http://engine.railway.internal:8080`) and `DATABASE_URL=${{Postgres.DATABASE_URL}}`. `reevaluate` gets the same `GAME_DATA_API_INTERNAL_URL` and `DATABASE_URL`. Change them in the script and re-run it, not in the dashboard.

### Enable sign-in

Until sign-in is configured the site is read-only. Browsing, building, evaluating and copying fit strings work. Saving, publishing, commenting, voting and reporting say "Sign-in isn't configured on this site yet".

1. **The game.** In the game's console, open Services and add this site: any name, the return address `https://hardpoint.fit/auth/callback`, "Our own site" ticked, and email left off. One address is enough: a sign-in started on `www.hardpoint.fit`, `fits.alpha.thecitadel.com` or the Railway domain moves to `hardpoint.fit` first. "Our own site" has to be ticked, because it decides the pilots' ids: ticked, a pilot's id is their game account's id. Unticked, the game makes one up for this site, and the site refuses the sign-in. The console then shows the site's ID and, once, its key.
2. **The site.** Copy the key to the clipboard, alone (no spaces or newline), and run `deploy/deploy.sh oauth <client_id>` with the ID. It sets `CITADEL_OAUTH_CLIENT_ID` and `CITADEL_OAUTH_CLIENT_SECRET` on `site`. It generates `SESSION_SECRET` if the site has none, and keeps an existing one, since replacing it signs everyone out. It sets `SITE_URL`, and deletes the settings of the retired Clerk sign-in if present. Secrets reach Railway through `--stdin` and are never printed. The clipboard is cleared once the key is set. The site then redeploys with sign-in on.
3. **Moderators.** Set `SITE_ADMIN_USER_IDS` on `site` to the pilot ids that may moderate. Without it nobody can. An old pilot is listed under their old id, once their account is linked.

`railway variable list -s site --json | jq keys` shows which variables are set.

If the key leaks, or is lost, make a new one on the console's Services page and repeat step 2 with it. The old key stops working at once, so nobody can sign in until the site has the new one. Pilots already signed in stay signed in.

## Docker

The build context is this repo's root:

```
docker build -t hardpoint .
docker run --rm -p 3000:3000 hardpoint
```

`.dockerignore` keeps the local `node_modules`, `.next` and `.git` out of the context. The image runs `node server.js` from Next's standalone output as a non-root user and honours `PORT`. `GET /healthz` is the liveness check; it touches no dependency.

`pnpm start` runs `next start`, which Next warns about under `output: "standalone"`; production uses the container.
