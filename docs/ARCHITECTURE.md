# Architecture

## Stack

Vite 6 + React 18 + TypeScript. No router, no auth, no backend. The production bundle is static files deployed by GitHub Pages.

| Piece | Where |
| --- | --- |
| Entry | `index.html`, `src/main.tsx` |
| App shell | `src/App.tsx` |
| Types | `src/types.ts` (`Comedian`, `Show`, `CityCoord`, `TripQuery`, `StoredState`) |
| Styles | `src/index.css` (CSS variables, navy dark default, white light theme, one blue accent; comedian colours are not used in the UI). Fonts: Source Serif 4 (wordmark, headings, names, day numbers, italic tour names), Public Sans (everything else), loaded from Google Fonts in `index.html`. Comedian pages in `src/lib/seo.ts` carry a compact copy of the same palette and fonts. |
| Motion | `motion` (`motion/react`). `LazyMotion` in `App.tsx` loads the animation features from `src/lib/motionFeatures.ts` as a separate chunk after first paint; components use `motion/react-m`. `MotionConfig reducedMotion="user"` honours the OS setting. |
| Map | `@react-google-maps/api` in `src/components/ShowMap.tsx`. Tile styles for both themes: `src/lib/mapStyles.ts`. |
| Build | `npm run build` → `tsc -b && vite build`. `vite.config.ts` sets `base: './'` (relative asset URLs, so the build works at `comediantracker.com/` and under any sub-path), dev server port `5173`, `host: true`. |

Env vars (all optional at compile time, all public in the bundle — never commit real values):

| Variable | Used for |
| --- | --- |
| `VITE_GOOGLE_MAPS_API_KEY` | Maps JavaScript API. Map panel only. |
| `VITE_TICKETMASTER_API_KEY` | Ticketmaster Discovery, `src/lib/lookupShows.ts`. |
| `VITE_SEATGEEK_CLIENT_ID` | SeatGeek events, same module. |
| `VITE_GA_MEASUREMENT_ID` | Google Analytics 4 (`G-...`), `src/lib/analytics.ts`. Production builds only. |
| `VITE_CLARITY_PROJECT_ID` | Microsoft Clarity, `src/lib/clarity.ts`. Production builds only; empty means no tag. |

Copy `.env.example` to `.env.local` for local runs. Pages injects the same names from repo Actions secrets (see `.github/workflows/pages.yml`).

## Layout

One centred column, up to 1200px wide, laid out like a tour poster: header, map, dates, trip checker, footer. Each section opens with a thick rule. Date rows are a five-column grid on desktop (date, who, where, time, actions); below 900px the time folds into the place line, and below 640px each row stacks beside its date.

| Region | Component | Behavior |
| --- | --- | --- |
| Header | `src/components/Roster.tsx` | One bar with the "Comedian Tracker" wordmark, the total of upcoming nights and Light/Dark. Below it the lineup ("On tour"): a grid of names sorted by upcoming nights, each with its count and a thin bar in the comedian's colour scaled to the busiest comedian. Over 18 comedians it shows the busiest 15 (plus any selected) with **Show all N**. Click a name to filter map, agenda, and trip results; **Show everyone** clears it. There are no add, remove, refresh, or tour-link controls. |
| Top of main | `src/components/ShowMap.tsx` | Google Map. Color-coded circle pins, click opens an info window (title, venue, date, ticket link). |
| Middle | `src/components/Agenda.tsx` | Upcoming shows (today onward) grouped under large month headings, one `ShowRow` per night: weekday over a large day number ("Tonight" and an outlined number for today), name, tour title with the comedian's name stripped (`tourTitle` in `src/lib/display.ts`), venue, place and time, a **Tickets** link and a remove button that shows on hover. City box (with suggestions, see below) and comedian `<select>` stack with the roster filter. **Add a show** opens `ShowForm` (saved as `source: "user"`). |
| Bottom | `src/components/TripChecker.tsx` | City + from/to, defaulting to today and a week out. The city box suggests only places with a night inside the chosen dates. Matching via `cityMatches`. Results reuse `ShowRow` under a headline like `3 nights in Houston, 18–25 Nov`. |
| Footer | `src/App.tsx` | Where the dates come from, and **Reset seed**. |

`src/App.tsx` owns filter state, theme, and show add/remove. Roster membership is not editable in the UI.

Only upcoming nights are shown. `App` runs `upcomingShows` (`src/lib/filters.ts`) on the stored shows before anything else, so the map, agenda, trip checker and roster counts all start from the viewer's local calendar day (`todayISO`). Past nights stay in `localStorage` and the seed JSON; they are hidden, not deleted.

## Google Maps

`ShowMap` reads `import.meta.env.VITE_GOOGLE_MAPS_API_KEY`. Empty key: a setup message; roster, agenda, and trip checker still work. Load error: the panel says the Maps JavaScript API must be enabled and the key must be valid for this host.

The key is a GitHub repo secret named `VITE_GOOGLE_MAPS_API_KEY` (**Settings → Secrets and variables → Actions**). The Pages workflow passes it into `npm run build`, so Vite bakes it into the JS bundle. HTTP referrer restrictions on the key must allow:

- `comediantracker.com/*`
- `www.comediantracker.com/*`
- `naghdy.com/*` and `naghdy.github.io/*` (old addresses)
- `http://localhost:5173/*` for local dev

Pins: `coordsForShow` uses `show.lat` / `show.lng` when both are finite, otherwise `data/cities.json` (city, or `"city, region"` when a region is set). Shows with no match stay in the agenda and are counted in the map lede as skipped. Several shows in the same city for the same comedian are nudged apart so the pins do not stack. Default view is `{ lat: 39.5, lng: -45 }` at zoom 3; one pin zooms to 6; many pins call `fitBounds`. Dark theme applies `DARK_MAP_STYLES`; light theme uses Google’s default light tiles (`styles: []`).

## Light / dark toggle

Default is **dark**.

- Inline script in `index.html` sets `document.documentElement.dataset.theme` before paint. Stored value `comedian-tracker:theme` wins; anything else (including a missing key) becomes `dark`.
- `src/lib/theme.ts`: `readTheme`, `applyTheme`, `persistTheme`. The roster button flips the value and writes localStorage.
- This key is independent of the tracker state key, so seed hydration never resets the theme.

## localStorage seed

Stable key: `comedian-tracker:state` (`STORAGE_KEY` in `src/lib/storage.ts`), storing `{ comedians, shows, seedHash }`.

`SEED_HASH` (`src/lib/seedData.ts`) is a deterministic 64-bit FNV-1a hex digest computed from `SEED_COMEDIANS` and `SEED_SHOWS`. Any edit to the bundled seed JSON changes `SEED_HASH` automatically at build time.

One-time legacy migration list (`LEGACY_KEYS`, newest first) covers historical versioned keys `v24` down to `v4`.

`load()`:

1. If `comedian-tracker:state` parses as `{ comedians, shows, seedHash }` and `seedHash === SEED_HASH`, reconcile visit tracking (`reconcileVisit`) and return the stored state. Visitor edits (added personal shows, saved watchlist IDs, or removed listed nights) stay intact across reloads until the bundled seed changes.
2. If `comedian-tracker:state` parses with a missing or mismatched `seedHash`, run `hydrateSeedShows` on it, persist the refreshed state with the current `SEED_HASH` under `comedian-tracker:state`, and return it.
3. Otherwise walk `LEGACY_KEYS` (`v24` down to `v4`). On the first snapshot that parses, run `hydrateSeedShows`, persist the result with `SEED_HASH` under `comedian-tracker:state`, and return it.
4. Otherwise return a fresh clone of the bundled seed.

`useTrackerState` writes `{ comedians, shows, seedHash: SEED_HASH }` to `comedian-tracker:state` on every change. All `localStorage` reads and writes are wrapped in `try`/`catch` so private browsing continues working from the bundled seed.

`hydrateSeedShows` (also exported as deprecated `hydrateJeffSeed`) for each seed comedian:

- No roster match (same `id`, or `namesMatch` on the name): append the comedian and their seed shows.
- Match: drop that comedian’s rows unless `source` is `user` or `lookup`, then merge the seed rows (`mergeShows`). Remap `comedianId` (and ids) when the stored id differs from the seed id.
- Fill a missing `tourUrl`, `notes`, or `aliases` from the seed. Replace `tourUrl` when it is in `STALE_TOUR_URLS` (old Ticketmaster artist pages, `theandrewschulz.com` without `www`, and the Jeff site URLs that were replaced by the Live Nation artist page).

Because hydration is driven automatically by `SEED_HASH`, **routine seed updates require no changes to `src/lib/storage.ts`.**

`resetSeed()` writes a fresh clone of the bundled seed (with `SEED_HASH`) to `comedian-tracker:state` and returns it.

## City geocoding

There is no Geocoding API. `src/lib/geo.ts` loads `data/cities.json` and matches case-insensitively, ignoring periods. Exact city or alias first, then a whole-word match either way (so the alias `la` doesn't match inside "England" or "Portland"). For a show with a `region`, `coordsForShow` first tries `"{city}, {region}"` as an exact city or alias (how `Newcastle` + `NSW` reaches `Newcastle, NSW`), then falls back to the city alone; it never fuzzy-matches the joined string. `knownCities()` feeds the datalist on `ShowForm`.

Lookup rows from Ticketmaster or SeatGeek can carry venue lat/lng, so those pins work before a `cities.json` edit. Seed rows generally do not store lat/lng; they need a city row.

`findExact` prefers a place's own name over another place's alias, so "Phoenix" is Phoenix even though Mesa lists `phoenix` as an alias.

`placeForShow` is the single resolution step: `coordsForShow` pins with it, and the city boxes match and suggest with it, so the map and the filters always agree on where a night is.

## City suggestions

`src/components/CityCombobox.tsx` is the city box on the dates toolbar and the trip checker. It follows the ARIA combobox pattern (arrows move, Enter picks, Escape closes, a tap picks and drops the phone keyboard; options are at least 44px tall). Suggestions come from `citySuggestions` in `src/lib/geo.ts`:

- Nights are grouped by `placeForShow`, so "LA", "Los Angeles" and "Los Angeles, CA" rows are one suggestion, and "Portland" and "Portland, ME" are two.
- Each suggestion shows the place, its region or country when the name alone is ambiguous, dots in the colours of who's playing there, and its night count.
- Ranking: exact name or alias, then name prefix, then alias prefix, then the start of any word, then most nights. An empty box lists the busiest places.
- The pool is every filter except the city one: the roster and comedian filters for the dates list, the roster filter and the chosen dates for the trip checker. Every suggestion therefore has at least one night behind it.

`cityMatches` uses the same rules for free text. Text that names a place exactly keeps only the nights the map pins there ("Birmingham" is Birmingham, England; "Birmingham, AL" is Alabama). Anything else is read as the start of a word, so "hou" finds Houston but "la" is never found inside Atlanta or Portland, and "ston" finds nothing.

`data/cities.json` is edited directly and does not geocode; `npm run format-seed` (`scripts/format-seed.ts`) validates and sorts city rows alphabetically.

## lookupShows and auto-lookup

`src/lib/lookupShows.ts` can merge upcoming nights for a name:

1. Curated seed rows still on or after today (`seedListedShows` in `src/lib/listedCalendar.ts`), marked `source: "listed"`.
2. Ticketmaster Discovery, if `VITE_TICKETMASTER_API_KEY` is set (`source: "lookup"`, cancelled and date-TBA events dropped).
3. SeatGeek, if `VITE_SEATGEEK_CLIENT_ID` is set.
4. Official Laylo drop JSON from `data/laylo-drops.json`, **only when `window` is undefined** (Node). The CloudFront file has no CORS headers, so the browser must not fetch it.

Multiple showtimes on the same night at the same venue collapse to one row (`collapseByNight`): earliest `time` wins; if times tie, the row that has a `ticketUrl` wins. Dedupe key is comedian + date + normalized venue + normalized city.

The roster UI does not call this. Add-comedian and per-comedian refresh were removed in PR #9. `lookupUpcomingShows`, `applyRefreshedShows`, and `lookupMessage` remain for tests and for any Node caller. Do not put those controls back on the roster.

## refresh-tours

`npm run refresh-tours` runs `scripts/refresh-tours.ts` in Node (no CORS):

- Fetches each Laylo URL in `data/laylo-drops.json` (with an HTTP timeout and status check), parses `orderedSubProducts` titles into one night per calendar day (`src/lib/parseLaylo.ts`), and merges Andrew Schulz rows into `data/shows.json` when the feed meets the non-empty sanity bound. Matched rows (by comedian, date, and normalized city) preserve existing `id`, `time`, and `notes` values (so `as-2026-09-25-westnyack` and curated start times are retained). A failed fetch leaves the existing Schulz rows in place.
- Fetches Helium / Improv / SeatEngine pages in `data/venue-pages.json` (with an HTTP timeout and status check), parses unique calendar days (`src/lib/parseVenueHtml.ts`), and **merges** Jeff Arcuri hits into `data/jeff-arcuri-shows.json` (existing rows kept).
- Pages that fail, time out, return non-2xx responses, or parse to zero nights are skipped. The script does not invent dates.
- Rewrites `generatedAt` on a file it changes.
- Validates all 9 seed files (`SEED_SHOWS` and `SEED_COMEDIANS` from `src/lib/seedData.ts`): exits 1 if any active feed drops below its minimum night floor (default `1`, configurable via `REFRESH_MIN_NIGHTS`), if a show is missing `id` / `comedianId` / `city` / `date`, if `comedianId` is not on the roster, if show `id`s are duplicated, or if any row has a `sample` marker.

It does not open a PR or deploy. All committed seed JSON files under `data/` are edited directly and formatted/validated with `npm run format-seed` (`scripts/format-seed.ts`).

## Favicon and Open Graph

`index.html` points at files in `public/` (copied to the site root):

| File | Role |
| --- | --- |
| `favicon.ico`, `favicon.svg`, `favicon-32.png`, `icon-512.png` | Icons |
| `apple-touch-icon.png` | Apple touch icon |
| `og-image.png` | `og:image` and `twitter:image` (1200×630), absolute URL `https://comediantracker.com/og-image.png` |
| `.nojekyll` | Stops GitHub Pages from running Jekyll |

`og:url` is `https://comediantracker.com/`.

## Search pages (SEO)

The app is one client-rendered page with no router, so on its own search engines see a single URL. `npm run build` therefore runs `scripts/build-seo.ts` after `vite build`, which writes plain static HTML into `dist/` from the same seed data (`src/lib/seo.ts` holds the page builders; tests in `src/lib/seo.test.ts`):

| Output | What it is |
| --- | --- |
| `comedians/<id>/index.html` | One page per comedian: title "Name Tour Dates 2026–2027", description, canonical, Open Graph, the upcoming nights as HTML (month headings, venue, place, time, ticket link), schema.org `ComedyEvent` data for every night plus a `BreadcrumbList`, a link to the tracker filtered to them (`/?comedian=<id>`), their official tour page and links to the other comedians. Comedians with no dates still get a page saying nothing is announced. |
| `comedians/index.html` | Hub listing every comedian with their upcoming count. |
| `404.html` | GitHub Pages' not-found page, `noindex`, with links home and to every comedian. |
| `sitemap.xml` | Home, hub and every comedian page. `lastmod` is the newest `generatedAt` in `data/*.json`. |
| `index.html` (edited) | Description gains the four busiest names, `WebSite` + `ItemList` JSON-LD is added, and a `<noscript>` list links every comedian page. The visible app is unchanged. |

`public/robots.txt` allows everything and points to the sitemap. `index.html` carries the canonical `https://comediantracker.com/`.

The static pages are inline-styled in the site's navy and bone palette and follow the saved Light/Dark choice. They carry the same GA4 and Clarity tags as the app, built from the same env vars, and only when the IDs are well formed. Only nights from the build day onward are written, so `pages.yml` also runs on a daily schedule to drop past nights. `SEO_TODAY=YYYY-MM-DD` overrides the build day for testing.

`App.tsx` reads `?comedian=<id>` on load and starts with that comedian selected, and the footer links every comedian page so crawlers can reach them from the app too.
