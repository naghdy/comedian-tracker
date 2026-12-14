# Data

All committed tour data is JSON under `data/`. The app bundles comedians and shows through `src/lib/seedData.ts`. Nothing here is fetched at runtime by the UI.

Dates in the files were checked against public listings. Do not add a night that the source of truth does not list. There are no Sample placeholder rows.

## One row per calendar night

Each seed file has exactly one show per comedian per `date` (multiple club showtimes on the same night are collapsed). `source` on every committed show is `"listed"`.

Runtime dedupe (`showDedupeKey` in `src/lib/lookupShows.ts`) is stricter: comedian + date + normalized venue + normalized city. `collapseByNight` keeps the earliest `time`, or the row with a `ticketUrl` when times match.

## `source` values

From `Show.source` in `src/types.ts`:

| Value | Meaning |
| --- | --- |
| `listed` | Curated seed row from an official listing. Replaced on legacy hydration when the seed changes. |
| `user` | Added in the agenda form. Kept across hydration and refresh merges. |
| `lookup` | Produced by Ticketmaster, SeatGeek, or a Node Laylo fetch. Kept across hydration. |
| `sample` | Old placeholder flag. Unused in current JSON. Do not add these. |

`sample: true` on a show is the same idea (agenda and map still render a Sample badge). Current seed rows omit it.

## ID conventions

Seed ids are `{prefix}-{YYYY-MM-DD}-{city-token}`, for example `dc-2026-09-25-washington`.

Chris, Jeff, Mo Amer, Aaron Chen, Jimmy O. Yang, Zarna Garg, Andrew Santino, Morgan Jay, and `scripts/refresh-tours.ts` build the token for **new** nights with a slug: lowercase, non-alphanumerics collapsed to hyphens (`cd-2026-11-28-san-diego`, `ja-2026-09-24-fort-wayne`, `as-2026-11-06-birmingham-al`). When updating an existing `(comedianId, date)` night, `scripts/refresh-tours.ts` preserves the existing `id` (so hand-written IDs like `as-2026-09-25-westnyack` are retained), start `time` (if incoming omits one), and `notes`.

Hand-written rows in `data/shows.json` sometimes use a shorter token than that slug. Leave those ids alone:

| Id | City on the row |
| --- | --- |
| `dc-2026-11-06-nyc`, `dc-2026-11-07-nyc` | New York |
| `as-2026-09-25-westnyack` | West Nyack |
| `rg-2026-09-14-stalbans` | St Albans |
| `rg-2026-12-10-newcastle` | Newcastle upon Tyne |
| `mg-2026-11-07-sandiego` | San Diego |
| `mg-2027-01-08-slc` | Salt Lake City |

| Prefix | Comedian | File | Example |
| --- | --- | --- | --- |
| `rg` | Ricky Gervais | `data/shows.json` | `rg-2026-09-09-cambridge` |
| `dc` | Dave Chappelle | `data/shows.json` | `dc-2026-09-25-washington` |
| `as` | Andrew Schulz | `data/shows.json` | `as-2026-09-11-new-brunswick` |
| `mg` | Mark Gagnon | `data/shows.json` | `mg-2026-10-02-plano` |
| `ja` | Jeff Arcuri | `data/jeff-arcuri-shows.json` | `ja-2026-09-24-fort-wayne` |
| `cd` | Chris D'Elia | `data/chris-delia-shows.json` | `cd-2026-09-11-phoenix` |
| `ma` | Mo Amer | `data/mo-amer-shows.json` | `ma-2026-11-13-san-jose` |
| `ac` | Aaron Chen | `data/aaron-chen-shows.json` | `ac-2026-11-26-newcastle` |
| `jy` | Jimmy O. Yang | `data/jimmy-o-yang-shows.json` | `jy-2027-01-15-tampa` |
| `zg` | Zarna Garg | `data/zarna-garg-shows.json` | `zg-2026-11-21-sydney` |
| `sa` | Andrew Santino | `data/andrew-santino-shows.json` | `sa-2027-02-05-milwaukee` |
| `mj` | Morgan Jay | `data/morgan-jay-shows.json` | `mj-2027-01-15-calgary` |

`scripts/refresh-tours.ts` reads `idPrefix` for each comedian from `data/tour-sources.json` (falling back to `{comedianId}-{date}-{city-slug}` if no prefix is configured).

Ids created in the browser:

- Agenda **Add show**: `{comedianId}-{date}-{city-slug}-{Date.now()}`
- Lookup: `lookup-{comedianId}-{date}-{city-slug}-{venue-slug}`

## Show files

`data/shows.json`, `data/jeff-arcuri-shows.json`, `data/chris-delia-shows.json`, `data/mo-amer-shows.json`, `data/aaron-chen-shows.json`, `data/jimmy-o-yang-shows.json`, `data/zarna-garg-shows.json`, `data/andrew-santino-shows.json`, and `data/morgan-jay-shows.json` share one envelope:

```json
{
  "generatedAt": "YYYY-MM-DD",
  "sourceNotes": "string",
  "shows": []
}
```

Each show matches `Show` in `src/types.ts`:

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | See prefixes above. |
| `comedianId` | yes | Must match `data/comedians.json`. |
| `title` | yes | Tour or event name. |
| `venue` | yes | |
| `city` | yes | Must match a `cities.json` name (or alias) to get a pin, unless `lat`/`lng` are set. |
| `date` | yes | `YYYY-MM-DD`. |
| `region` | no | State or nation region (`DC`, `England`, …). Labels add it once: a city that already ends with its region (`"Birmingham, AL"` + `"AL"`) shows as `Birmingham, AL`, not `Birmingham, AL, AL` (`cityAndRegion` in `src/lib/display.ts`). |
| `country` | no | `US`, `UK`, `France`, … |
| `time` | no | `HH:MM` 24-hour local. Omitted when the source has no single time. |
| `ticketUrl` | no | Per-night buy link when the source has one. |
| `notes` | no | Short listing note (used on some Chappelle rows). |
| `source` | no | `"listed"` on every current seed row. |
| `lat`, `lng` | no | Not set on current seed rows. Lookup may set them. |
| `sample` | no | Omit. |

Current counts (all `source: "listed"`, one night per date):

| File | `generatedAt` | Rows |
| --- | --- | --- |
| `data/shows.json` | 2026-12-07 | 105 = Gervais 66 (51 UK + 15 Europe and North America) + Chappelle 12 + Schulz 15 + Gagnon 12 |
| `data/jeff-arcuri-shows.json` | 2026-11-30 | 82 |
| `data/chris-delia-shows.json` | 2026-12-07 | 86 |
| `data/mo-amer-shows.json` | 2026-12-14 | 28 |
| `data/aaron-chen-shows.json` | 2026-12-14 | 25 |
| `data/jimmy-o-yang-shows.json` | 2026-11-30 | 40 |
| `data/zarna-garg-shows.json` | 2026-12-14 | 47 |
| `data/andrew-santino-shows.json` | 2026-12-14 | 17 (9 club nights + 8 Stepdads co-headline nights with Adam Ray) |
| `data/morgan-jay-shows.json` | 2026-12-05 | 47 |

`src/lib/seedData.ts` concatenates those nine `shows` arrays into `SEED_SHOWS`. A new file is invisible until it is imported there.

## `data/comedians.json`

```json
{
  "comedians": [
    {
      "id": "dave-chappelle",
      "name": "Dave Chappelle",
      "aliases": ["optional"],
      "color": "#2f9e5a",
      "tourUrl": "https://…",
      "notes": "optional"
    }
  ]
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | kebab-case, stable. Show `comedianId` points here. |
| `name` | yes | Display name. Apostrophes stay (`Chris D'Elia`). |
| `color` | yes | Kept in the data, but no longer drawn: since the 2026-11-26 redesign the site is navy, white and one blue, and every pin is the same colour. |
| `aliases` | no | Alternate spellings for name match (Schulz/Schultz, D'Elia/Delia). |
| `tourUrl` | no | Canonical listing page. Shown in data only; the roster has no tour-link control. |
| `notes` | no | Curator note. Not shown as a field in the roster UI. |

Roster order in the file is the sidebar order.

## `data/cities.json`

Array of 171 cities. No envelope.

```json
{ "city": "Washington", "lat": 38.9072, "lng": -77.0369, "aliases": ["washington, dc", "dc"] }
```

| Field | Required | Notes |
| --- | --- | --- |
| `city` | yes | Display name and primary match key. Disambiguate in the name when needed (`Birmingham` vs `Birmingham, AL`, `Portland, ME`, `Wellington, FL`). |
| `lat`, `lng` | yes | Decimal degrees. |
| `aliases` | no | Extra match strings. Periods are ignored. |

Matching is exact (city or alias), then whole words in either direction (`findCity`). With a `region`, the pin is an exact match on `"{city}, {region}"` if one exists, else the city alone. Trip search uses the same table (`cityMatches`).

## `data/tour-sources.json`

Unified declarative source manifest replacing the older `data/laylo-drops.json` and `data/venue-pages.json` files. Maps every comedian ID in `data/comedians.json` to their seed file, ID prefix, and one or more typed source entries consumed by `scripts/refresh-tours.ts` and `src/lib/lookupShows.ts`:

| Source `type` | Adapter | Notes |
| --- | --- | --- |
| `laylo` | `src/lib/parseLaylo.ts` | CloudFront Laylo drop JSON (Andrew Schulz). |
| `seated` | `src/lib/parseSeated.ts` | Seated JSON:API (`cdn.seated.com/api/tour/{artistId}?include=tour-events`) for Jeff Arcuri and Morgan Jay, converting UTC timestamps to local night dates and earliest start times. |
| `ticketmaster` | `src/lib/lookupShows.ts` | Ticketmaster Discovery API (Ricky Gervais, Dave Chappelle, Jeff Arcuri, Bobby Lee). Skipped gracefully when `VITE_TICKETMASTER_API_KEY` is unset. |
| `seatgeek` | `src/lib/lookupShows.ts` | SeatGeek Events API (Ricky Gervais, Dave Chappelle, Bobby Lee). Skipped gracefully when `VITE_SEATGEEK_CLIENT_ID` is unset. |
| `html` | `src/lib/parseHtmlSources.ts` | Pure-Node static HTML extractors for Mark Gagnon, Chris D'Elia, Mo Amer, Aaron Chen, Jimmy O. Yang, Andrew Santino, and Theo Von. Strictly skips rows lacking an explicit 4-digit year and reports them as ambiguous. |
| `venue-pages` | `src/lib/parseVenueHtml.ts` | Helium / Improv / SeatEngine / Levity / Funny Bone club pages. |
| `manual` | Reported as skipped | Browser-only widgets or blocked hosts (Zarna Garg's Bandsintown widget, `bobbyleelive.com`) listed in the refresh summary for curator tracking. |

Each automated source also specifies a merge `mode`:
- `replace`: Replaces the comedian's rows when the official source returns at least one night, preserving stable existing IDs, start times, and notes on matching dates (used for sole-source feeds like Schulz Laylo and Morgan Jay Seated).
- `merge`: Adds new nights and enriches matching dates without removing existing nights from other sources.

## Source of truth by comedian

Prefer the official page. Ticketmaster or Live Nation alone is not enough when the official calendar is a club embed or a personal site.

| Comedian | Source of truth | What is seeded |
| --- | --- | --- |
| Ricky Gervais | [Live Nation UK Legend tour](https://www.livenation.co.uk/ricky-gervais-tickets-adp2051) | 38 nights, 9 Sep 2026–27 Jul 2027 (16 nights 5 Jan–27 Jul 2027 added 2026-11-12: Guildford, Bournemouth, Cardiff, Manchester, York, Nottingham, Glasgow, Leeds, Oxford). `tourUrl` is that page. Verified 2026-09-09. Manchester 12–13 Oct and Brighton 16–17 Nov start at 19:30 (18:30 is doors), rechecked 2026-10-05. Europe and North America nights come from the [Live Nation US artist page](https://www.livenation.com/artist/K8vZ9175M60/ricky-gervais-events) and each night's Live Nation event page: Paris, Amsterdam and Stockholm (added 2026-11-17), then Antwerp, Badalona, Lisbon, New York Radio City (2 nights), Chicago, Vienna, Zagreb, Zurich and Toronto (added 2026-11-19). All start at 19:30 (Zagreb's 19:30 confirmed 2026-11-30). Added 2026-11-30 from Live Nation UK, all 19:30: Budapest Papp László Sportaréna 11 Mar 2027, Manchester O2 Apollo 10 May, London Palladium 7–9 and 13–16 Oct, OVO Arena Wembley 19 Nov and Amsterdam Ziggo Dome 3 Dec 2027. Future UK rows link each night's Live Nation UK event page. |
| Dave Chappelle | [Live Nation artist page](https://www.livenation.com/artist/K8vZ9171rcf/dave-chappelle-events), plus festival and benefit pages | 12 nights, one per calendar night. Duke Ellington School benefit, DAR Constitution Hall, Washington 25 Sep 2026. [Fastball Comedy Festival](https://www.fastballcomedy.com/home), Sloan Park, Mesa 18 Oct 2026. Karmageddon arenas including Austin Moody Center ATX 26–27 Oct 2026, Atlanta State Farm Arena 4 Nov 2026, and NY Comedy Festival MSG 6–7 Nov 2026. Past MSG 10 Sep benefit removed. |
| Andrew Schulz | Official Laylo embed on [theandrewschulz.com](https://www.theandrewschulz.com/). Drop JSON: [CloudFront `1e3551fe-33d5-4a86-8364-3edb80ccdd62`](https://d21i0hc4hl3bvt.cloudfront.net/drops/1e3551fe-33d5-4a86-8364-3edb80ccdd62.json) | 15 club nights. Stardome Birmingham is 7 Nov only (the drop dropped 6 Nov by 2026-11-12). Ticketmaster and Live Nation are incomplete (they only surface Houston and West Nyack). Never use them alone. Alias Schultz is the same person. Raleigh Goodnights 8–9 Jan 2027 (19:00; moved from 4–5 Dec, per Goodnights 2026-11-30) and Columbus Funny Bone 11–12 Dec (19:00, 18:30) start times come from the venue pages (2026-11-19); the drop omits times, and `refresh-tours` preserves existing `id`, `time`, and `notes` on matched rows. |
| Mark Gagnon | [markgagnonlive.com](https://markgagnonlive.com/) | 12 nights through 9 Jan 2027. Verified 2026-09-09. Raleigh Goodnights 5 Dec 2026 (19:00) added 2026-11-30 from the Goodnights page. |
| Jeff Arcuri | Official [jeffarcuri.com/shows](https://www.jeffarcuri.com/shows) Seated widget (artist `ca51f2fa-2a2d-4864-ab5c-857e4d1536cc`; API [`cdn.seated.com/api/tour/…`](https://cdn.seated.com/api/tour/ca51f2fa-2a2d-4864-ab5c-857e4d1536cc?include=tour-events)), plus [Live Nation](https://www.livenation.com/artist/K8vZ9179td0/jeff-arcuri-events), [Ticketmaster artist 2569710](https://www.ticketmaster.com/jeff-arcuri-tickets/artist/2569710), and venue pages (Summit City, Brea Improv, Orlando Funny Bone, Fort Lauderdale Improv, Huntsville Levity Live) | 82 nights. The Seated widget is the primary source as of 2026-10-05. 2026 clubs use the title "Jeff Arcuri: Fresh Cut"; 2027 uses "Jeff Arcuri: The Road Trip Tour". One row per calendar day. Unverified Oxnard Oct 2026 and Mississauga Sep 2026 are omitted. No 2026-01 dates. `tourUrl` is the Live Nation artist page. Start times added 2026-11-30 from the Seated API (earliest show per local night, converted from UTC); Huntsville 3–5 Dec times from TicketWeb. Rows that linked the Live Nation hub now link that night's earliest Seated event. Victoria 31 Jan has no `time` (the listed and API times disagree). |
| Chris D'Elia | [chrisdelia.com](https://www.chrisdelia.com/) | 86 nights, 11 Sep 2026–11 Sep 2027, one per calendar night, including Uncasville Comix Roadhouse (Mohegan Sun) 29 Apr–1 May 2027 (1 May time is the earliest show, 18:00). Each row’s `ticketUrl` is that night’s Buy Tickets link, not the hub. Stockholm Sodra Teatern 26–27 Oct (27 Oct added 2026-09-28). Hamburg 25 Oct time corroborated by [Elbphilharmonie / Laeiszhalle](https://www.elbphilharmonie.de/en/whats-on/chris-delia/29092). San Antonio Laugh Out Loud 8–10 Apr 2027 is on the hub (added 2026-11-12). San Diego 28 Nov moved from AleSmith Brewery to The Legacy Performance Institute (2026-11-12). HBG Comedy Zone, New Cumberland PA 21–23 May 2027 added 2026-11-19; only 22 May has a `time` (18:00), because the hub and the club's own page print different times for 21 and 23 May. Start times for 37 more nights added 2026-11-30 from each night's ticket page. `tourUrl` is the hub. |
| Mo Amer | Official tour page [moamer.com/shows](https://moamer.com/shows/) (`tourUrl`). The page prints month and day only, so each night's year and earliest start time were confirmed on the venue's own ticket page (San Jose Improv, Comedy Works, Blue Note Hawaii on TicketWeb, Emerald City, Stand Up Live Phoenix, Cap City, American Comedy Co.). | 24 nights, 13 Nov 2026–24 Apr 2027, seeded 2026-11-13. Irvine Improv 1–4 Apr and Pittsburgh Improv (Homestead, PA) 23–24 Apr 2027 added 2026-11-30 from improv.com, links to TicketWeb. One row per calendar night with the earliest show time; TicketWeb analytics query strings stripped. Honolulu 12 Dec starts at 18:30 and links to that early show (Blue Note Hawaii's own page, 2026-11-19). San Diego 13 Feb has no `time`: American Comedy Co. does not list it yet. Past 2026 club nights on the page were not seeded. |
| Aaron Chen | Official site [aaronchencomedy.com](https://www.aaronchencomedy.com/) (`tourUrl`), Tour section, Technology tour. The site prints month and day only; years come from the [Live Nation artist page](https://www.livenation.com/artist/K8vZ9174lIV/aaron-chen-events) and the venue pages (every listed night is after 2026-11-13, so Nov–Dec are 2026 and Jan–Apr are 2027). | 24 nights, 26 Nov 2026–17 Apr 2027, seeded 2026-11-13. One row per night with the earliest venue-printed start time; `time` omitted where no venue or the site printed one. Thirroul is seeded as Fri 27 Nov 2026 because Anita's Theatre and Live Nation both list 27 Nov (7:00pm and 9:15pm), though the site prints 28 Nov. Times for Portland (etix), Honolulu (Hawaii Theatre), Calgary and Vancouver (admitone) added 2026-11-30; Darwin 5 Dec and Brisbane 11 Dec still have no `time`. Newcastle is NSW: the row keeps `city: "Newcastle"` with `region: "NSW"`, which pins to `Newcastle, NSW` (bare `Newcastle` still resolves to Newcastle upon Tyne). |
| Jimmy O. Yang | Official tour page [jimmycomedy.com/shows](https://www.jimmycomedy.com/shows/) (`tourUrl`; jimmyoyang.com redirects there), Has No Friends Tour. Month and day only; all listed nights are upcoming, so 2027, confirmed by Live Nation/Ticketmaster (Jersey City, Boston, Beacon Theatre) and by Brea Improv, Irvine Improv, Eccles Theater and Celebrity Theatre pages. | 40 nights, 15 Jan–30 May 2027, seeded 2026-11-13. One row per night with the earliest printed show time. Tampa Funny Bone 15 Jan (19:00) and 16 Jan (18:30) times from etix, 2026-11-30. Irvine 26–27 Mar shows a wait list. Second shows on the same night (Dallas, Denver, Jersey City, Los Angeles, Seattle, Vancouver) are collapsed. |
| Zarna Garg | Official site [zarnagarg.com/tickets](https://zarnagarg.com/tickets/) (`tourUrl`; `/shows` is the same page). Its Upcoming Shows list is a Bandsintown widget that renders only in a browser, so a plain fetch sees no dates. Years and weekdays are printed. The Australian dates match the [BroadwayWorld announcement](https://www.broadwayworld.com/article/Zarna-Garg-to-Headline-Australian-Tour-20261016) (York Theatre is at the Seymour Centre; Norwood Concert Hall is Adelaide), and Las Vegas 12 Feb matches [FOX5 Las Vegas](https://www.fox5vegas.com/2026/10/07/comedian-zarna-garg-returning-venetian-las-vegas-2027/). | 47 nights, 21 Nov 2026–17 Jul 2027, seeded 2026-11-16. Chicago The Vic Theatre 19 Feb and Nashville Zanies 6–8 May 2027 added 2026-11-19; 17 nights from Tucson 6 Mar to Stamford 17 Jul 2027 added 2026-12-14 (Bethlehem 26 Mar moved to 20:00 the same day); Portland 23 Jan (rescheduled from 4 Dec) starts at 19:00. One row per night with the earliest show time; second shows in Atlanta 18 Dec, Washington 19 Dec and Kansas City 16 Jan are collapsed. National Theatre and Palais Theatre (St Kilda) pin to Melbourne. `ticketUrl` is the Bandsintown event page the official list links to, tracking query stripped. Portland uses `city: "Portland"` with `region: "ME"`, which pins to `Portland, ME`. |
| Bobby Lee | Live Nation artist page [K8vZ917uPQV](https://www.livenation.com/artist/K8vZ917uPQV/bobby-lee-events) (`tourUrl`), which reads "There are no upcoming shows." His own site, bobbyleelive.com, refuses automated fetches. | No nights, added 2026-11-17. The Finally Tour ran through 2026 (Australia and New Zealand in August). Add dates only when an official listing shows them. |
| Andrew Santino | Official site [andrewsantino.com](https://www.andrewsantino.com/) (`tourUrl`), homepage tour list (The Red Rocket Tour per the page description). Month and day only. Years and start times from the venue pages it links to: Milwaukee Improv, [Palm Beach Improv](https://www.palmbeachimprov.com/events/146823), [Miami Improv](https://www.miamiimprov.com/events/146825), [Comedy Works](https://comedyworks.com/comedians/andrew-santino) (all three print 2027), and [FOX5 Las Vegas](https://www.fox5vegas.com/2026/09/22/andrew-santino-announces-2027-stand-up-show-cosmopolitan-las-vegas/) for The Chelsea, The Cosmopolitan, Sat 27 Mar 2027 8pm. | 15 nights, 5 Feb–27 Mar 2027, seeded 2026-11-17. One row per night with the earliest show time. Milwaukee prints Fri 5 / Sat 6 Feb with no year; those weekdays fall in 2027. Madison 5–6 Mar have 19:00 from the Comedy on State Etix page (added 2026-11-23). Columbus 12–13 Mar times (19:00, 18:30) come from the Columbus Funny Bone's own Santino page (2026-11-19). Palm Beach Improv is in West Palm Beach (alias `palm beach`). Comedy Works is the Downtown club. `ticketUrl` is the link the official site uses. Since 2026-12-07 the file also holds 8 "Stepdads with Adam Ray" co-headline nights (2 Apr–19 Jun 2027) the official site lists, on Nabil's word to include co-headline shows: `title` is `Stepdads with Adam Ray` and `notes` names Adam Ray. Years from Live Nation's Adam Ray page where printed (Grand Prairie, Atlanta and Denver Bellco print none; every listed night is after today, so they are 2027). Only Sugar Land (ATG Tickets, 20:00) has a time; the site says Houston for Smart Financial Centre. |
| Theo Von | Official tour page [theovon.com/tour](https://www.theovon.com/tour) (`tourUrl`), Return of the Rat Tour. | No nights, added 2026-11-17. The page says new tour dates are coming soon and lists none. |
| Morgan Jay | Official site [morganjay.com](https://morganjay.com/) (`tourUrl`), Tour Dates section. The list is a Seated widget (artist `57b57446-a739-4159-b436-9cbf5a5f3b6f`; API [`cdn.seated.com/api/tour/…`](https://cdn.seated.com/api/tour/57b57446-a739-4159-b436-9cbf5a5f3b6f?include=tour-events)) that renders only in a browser; the API prints years and UTC start times. | 47 nights, 15 Jan–10 Jun 2027, seeded 2026-12-05: Calgary and Edmonton (rescheduled from May 2026), Las Vegas, Tampa, Washington, then UK, Nordic and European arenas and theatres ending in Istanbul. One row per night with the earliest show, converted from UTC to local time; nine second shows are collapsed. Alberta starts are read at UTC-7, the offset Seated used (Grey Eagle prints Show 7:00 PM for 17 Jan), because tzdata 2026f puts Alberta on UTC-6 from November 2026. The site names River Cree Resort & Casino as Edmonton (Live Nation says Enoch). `ticketUrl` is the Seated link the official list uses. Title is plain "Morgan Jay": the site names no tour, and Live Nation uses three different tour names. |
