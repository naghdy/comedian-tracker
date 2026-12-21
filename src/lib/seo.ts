// Static pages for search engines, built after `vite build` by scripts/build-seo.ts.
// The app itself is one client-rendered page, so these give each comedian a real
// URL with their dates in the HTML and schema.org event data. Pure functions only,
// so they can be tested without a browser.

import type { Comedian, Show } from "../types";
import { alertFormAction, buildAlertTags } from "./alerts";
import { clarityTagUrl } from "./clarity";
import { gaMeasurementId } from "./analytics";
import { bareCity, dayParts, formatCheckedDate, formatTime, groupByMonth, placeLabel, tourTitle } from "./display";
import { calendarPath, feedPath, webcalUrl } from "./feeds";
import { formatShowDate, slugify, sortChronological, upcomingShows } from "./filters";
import { formatShowsIcs, googleCalendarUrl } from "./calendar";
import { placeForShow } from "./geo";
import { safeHttpUrl } from "./safeUrl";
import { normalizeCity } from "./telemetry";

export const SITE_URL = "https://comediantracker.com";
export const SITE_NAME = "Comedian Tracker";
export const SITE_TAGLINE = "Upcoming global tour dates for the comedians you love";

export type SeoOptions = {
  /** Build day, YYYY-MM-DD. Nights before it are left out. */
  today: string;
  /** Latest seed generatedAt date, YYYY-MM-DD. */
  lastChecked?: string;
  gaId?: string;
  clarityId?: string;
  alertFormAction?: string;
};

export function comedianPath(id: string) {
  return `/comedians/${id}/`;
}

export function comedianUrl(id: string) {
  return `${SITE_URL}${comedianPath(id)}`;
}

export function cityPath(slug: string) {
  return `/cities/${slug}/`;
}

export function cityUrl(slug: string) {
  return `${SITE_URL}${cityPath(slug)}`;
}

export function cityMapPath(city: string) {
  return `/?city=${encodeURIComponent(city)}`;
}

export const CITY_MIN_COMEDIANS = 2;
export const CITY_MIN_NIGHTS = 3;

export type CitySummary = {
  city: string;
  slug: string;
  shows: Show[];
  comedianIds: string[];
  indexed: boolean;
};

export function canonicalCity(show: Pick<Show, "city" | "region">) {
  return placeForShow(show)?.city ?? show.city.trim();
}

/** Upcoming, real (non-sample) shows grouped by canonical city, busiest first. */
export function citiesByNights(shows: Show[], roster: Comedian[], today: string): CitySummary[] {
  const rosterIds = new Set(roster.map((c) => c.id));
  const groups = new Map<string, { city: string; shows: Show[]; comedians: Set<string> }>();
  for (const show of upcomingShows(shows, today)) {
    if (show.sample || !rosterIds.has(show.comedianId)) continue;
    const city = canonicalCity(show);
    if (!city) continue;
    const key = city.toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { city, shows: [], comedians: new Set() };
      groups.set(key, group);
    }
    group.shows.push(show);
    group.comedians.add(show.comedianId);
  }

  const ordered = [...groups.values()].sort(
    (a, b) => b.shows.length - a.shows.length || a.city.localeCompare(b.city),
  );

  const usedSlugs = new Set<string>();
  return ordered.map((group) => {
    const base = slugify(group.city) || "city";
    let slug = base;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }
    usedSlugs.add(slug);
    const comedianIds = [...group.comedians];
    return {
      city: group.city,
      slug,
      shows: sortChronological(group.shows),
      comedianIds,
      indexed: comedianIds.length >= CITY_MIN_COMEDIANS || group.shows.length >= CITY_MIN_NIGHTS,
    };
  });
}

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** JSON for a <script type="application/ld+json"> block, safe against "</script>". */
export function jsonLdScript(data: unknown) {
  const json = JSON.stringify(data, null, 0)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
  return `<script type="application/ld+json">${json}</script>`;
}

/** Upcoming, real (non-sample) nights for one comedian, in date order. */
export function upcomingFor(shows: Show[], comedianId: string, today: string) {
  return sortChronological(
    upcomingShows(shows, today).filter((s) => s.comedianId === comedianId && !s.sample),
  );
}

const COUNTRY_CODES: Record<string, string> = { US: "US", USA: "US", UK: "GB", CA: "CA" };

function addressCountry(country?: string) {
  if (!country) return undefined;
  return COUNTRY_CODES[country] ?? country;
}

/** "2026–2027", "2027", or "" when there are no dates. */
export function yearsLabel(shows: Show[]) {
  if (!shows.length) return "";
  const first = shows[0].date.slice(0, 4);
  const last = shows[shows.length - 1].date.slice(0, 4);
  return first === last ? first : `${first}–${last}`;
}

function eventName(comedian: Comedian, show: Show) {
  const tour = tourTitle(comedian.name, show.title);
  return tour ? `${comedian.name}: ${tour}` : comedian.name;
}

/** schema.org ComedyEvent for one night. Only fields the seed actually has. */
export function eventJsonLd(comedian: Comedian, show: Show) {
  const address: Record<string, string> = { "@type": "PostalAddress", addressLocality: bareCity(show) };
  if (show.region) address.addressRegion = show.region;
  const country = addressCountry(show.country);
  if (country) address.addressCountry = country;

  const event: Record<string, unknown> = {
    "@type": "ComedyEvent",
    name: eventName(comedian, show),
    startDate: show.time ? `${show.date}T${show.time}` : show.date,
    eventStatus: "https://schema.org/EventScheduled",
    eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
    location: { "@type": "Place", name: show.venue, address },
    performer: { "@type": "Person", name: comedian.name },
    url: comedianUrl(comedian.id),
  };
  const ticketHref = safeHttpUrl(show.ticketUrl);
  if (ticketHref) event.offers = { "@type": "Offer", url: ticketHref };
  return event;
}

function analyticsTags(opts: SeoOptions) {
  const tags: string[] = [];
  const ga = gaMeasurementId(opts.gaId);
  if (ga) {
    tags.push(
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${ga}"></script>`,
      `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag("js",new Date());gtag("config","${ga}");</script>`,
    );
    if (alertFormAction(opts.alertFormAction)) {
      tags.push(
        `<script>document.addEventListener("submit",function(e){var f=e.target;if(f&&f.dataset&&f.dataset.alertComedian&&typeof window.gtag==="function"){window.gtag("event","alert_signup",{signup_source:"comedian_page",comedian_id:f.dataset.alertComedian});}});</script>`,
      );
    }
  }
  const clarity = clarityTagUrl(opts.clarityId);
  if (clarity) {
    tags.push(
      `<script>window.clarity=window.clarity||function(){(window.clarity.q=window.clarity.q||[]).push(arguments)};</script>`,
      `<script async src="${clarity}"></script>`,
    );
  }
  if (ga || clarity) {
    tags.push(
      `<script>document.addEventListener("click",function(e){var n=e.target;if(n&&n.nodeType===3)n=n.parentElement;var a=n&&n.closest&&n.closest("a[data-track]");if(!a)return;var t=a.getAttribute("data-track"),c=a.getAttribute("data-comedian")||"",y=a.getAttribute("data-city")||"";try{if(t==="ticket_click"){if(typeof window.gtag==="function")window.gtag("event","ticket_click",{surface:"seo_page",comedian_id:c,city:y});if(typeof window.clarity==="function")window.clarity("event","ticket_click")}else if(t==="seo_to_map_click"){if(typeof window.gtag==="function")window.gtag("event","seo_to_map_click",{comedian_id:c});if(typeof window.clarity==="function")window.clarity("event","seo_to_map_click")}}catch(err){}});</script>`,
    );
  }
  return tags.join("\n    ");
}

// Same palette and type as src/index.css: navy and white with one blue,
// a serif for names and headings, dark by default, light if the visitor
// picked it on the main page (shared localStorage key).
const PAGE_CSS = `
:root,:root[data-theme="dark"]{color-scheme:dark;--bg:#0e1630;--field:#111a37;--ink:#eef2fb;--ink-2:#b6bfd8;--ink-3:#8994b3;--accent:#8cafff;--rule:rgba(238,242,251,.12);--rule-strong:rgba(238,242,251,.28);--btn-bg:#eef2fb;--btn-fg:#0e1630}
:root[data-theme="light"]{color-scheme:light;--bg:#fff;--field:#fff;--ink:#0e1630;--ink-2:#47506f;--ink-3:#69728f;--accent:#2148b8;--rule:rgba(14,22,48,.12);--rule-strong:rgba(14,22,48,.3);--btn-bg:#0e1630;--btn-fg:#fff}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 "Public Sans",ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration-thickness:1px;text-underline-offset:.2em}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:1px}
main:focus{outline:none}
.visually-hidden{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}
.skip-link{position:absolute;left:clamp(16px,4vw,48px);top:8px;z-index:30;padding:8px 12px;background:var(--btn-bg);color:var(--btn-fg);font-weight:600;text-decoration:none;transform:translateY(-160%)}
.skip-link:focus{transform:none}
.wrap{max-width:880px;margin:0 auto;padding:0 clamp(16px,4vw,48px) 64px}
.bar{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:12px 16px;padding:22px 0 14px;border-bottom:1px solid var(--rule-strong)}
.brand{display:inline-flex;align-items:center;gap:8px;font:650 22px/1.1 "Source Serif 4",Georgia,serif;letter-spacing:-.01em;text-decoration:none}
.brand svg{width:1.05em;height:1.05em;color:var(--accent)}
.bar-nav{display:flex;align-items:baseline;gap:18px;flex-wrap:wrap}
.bar a.home{color:var(--ink-2);font-size:14px}
h1{font:600 clamp(34px,6vw,56px)/1.05 "Source Serif 4",Georgia,serif;letter-spacing:-.02em;margin:36px 0 12px}
.lede{color:var(--ink-2);max-width:36em;margin:0 0 20px;font:400 19px/1.4 "Source Serif 4",Georgia,serif}
.actions{display:flex;flex-wrap:wrap;align-items:center;gap:16px;margin:0 0 32px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:42px;padding:0 18px;border:1px solid var(--btn-bg);border-radius:2px;background:var(--btn-bg);color:var(--btn-fg);font:600 14.5px/1 "Public Sans",ui-sans-serif,system-ui,sans-serif;text-decoration:none;cursor:pointer}
.btn:hover{background:var(--accent);border-color:var(--accent);color:var(--btn-fg)}
.btn-quiet{min-height:0;padding:0;border:0;background:none;color:var(--ink-2);font-weight:500;text-decoration:underline}
.btn-quiet:hover{background:none;color:var(--ink)}
.alert-signup{margin:0 0 24px;max-width:460px}
.alert-signup--below{margin:32px 0 0}
.alert-label{display:block;margin:0 0 8px;font-size:13px;font-weight:600;color:var(--ink-2)}
.alert-row{display:flex;gap:10px;align-items:stretch}
.alert-input{flex:1;min-width:0;min-height:42px;padding:9px 12px;border:1px solid var(--rule-strong);border-radius:2px;background:var(--field);color:var(--ink);font:inherit}
.alert-input::placeholder{color:var(--ink-3)}
.alert-input:focus{outline:2px solid transparent;outline-offset:2px;border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.alert-input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.alert-note{margin:8px 0 0;font-size:12.5px;color:var(--ink-3)}
@media (max-width:520px){.alert-row{flex-direction:column}.alert-row .btn{width:100%}}
h2{position:sticky;top:0;background:var(--bg);font:600 19px/1.2 "Source Serif 4",Georgia,serif;margin:32px 0 0;padding:10px 0 8px;border-bottom:1px solid var(--rule-strong)}
h2 span{font-weight:400;color:var(--ink-3)}
ol{list-style:none;margin:0;padding:0}
li.row{display:grid;grid-template-columns:64px 1fr auto;gap:18px;align-items:baseline;padding:12px 0;border-bottom:1px solid var(--rule)}
.date{margin:0;line-height:1.1}
.date small{display:block;color:var(--ink-3);font-size:12px;font-weight:600}
.date strong{font:500 26px/1 "Source Serif 4",Georgia,serif}
.where p{margin:0}
.venue{font-weight:500}
.comedian-link{text-decoration:none}
.comedian-link:hover{text-decoration:underline}
.sep{color:var(--ink-3);font-weight:400}
.place{color:var(--ink-2);font-size:14px}
.row-actions{display:flex;align-items:baseline;gap:14px;white-space:nowrap}
.calendar{font-size:14px;color:var(--ink-2);text-decoration:none}
.calendar:hover{color:var(--ink);text-decoration:underline}
.tickets{font-weight:600;font-size:14px;white-space:nowrap;color:var(--accent);text-decoration:underline}
.empty{color:var(--ink-2)}
.others{margin-top:48px}
.others h2{position:static}
.others ul{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:6px 18px}
.foot{margin-top:48px;color:var(--ink-3);font-size:13px}
`.trim();

const THEME_SCRIPT = `<script>try{var t=localStorage.getItem("comedian-tracker:theme");if(t!=="light"&&t!=="dark")t="dark";document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t}catch(e){}</script>`;

const MIC_SVG = `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><g fill="currentColor" transform="translate(16 16) scale(1.2) translate(-17 -16.4) rotate(35 16 17)"><circle cx="16" cy="9.6" r="6.4"/><rect x="11.6" y="16.6" width="8.8" height="2.2" rx="0.6"/><path d="M12.3 19.6h7.4l-1.9 9.1a1.2 1.2 0 0 1-1.2 1h-1.2a1.2 1.2 0 0 1-1.2-1Z"/></g></svg>`;

type PageParts = {
  title: string;
  description: string;
  canonical: string;
  main: string;
  afterMain?: string;
  jsonLd?: unknown;
  noindex?: boolean;
  feedHref?: string;
  feedTitle?: string;
};

function page(parts: PageParts, opts: SeoOptions) {
  const t = escapeHtml(parts.title);
  const d = escapeHtml(parts.description);
  const c = escapeHtml(parts.canonical);
  const atomHref = escapeHtml(parts.feedHref ?? feedPath());
  const atomTitle = escapeHtml(parts.feedTitle ?? `${SITE_NAME} — Upcoming Tour Dates`);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${t}</title>
    <meta name="description" content="${d}" />
    ${parts.noindex ? `<meta name="robots" content="noindex" />` : `<link rel="canonical" href="${c}" />`}
    <meta name="theme-color" content="#0e1630" />
    <link rel="icon" href="/favicon.ico" sizes="any" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="alternate" type="application/atom+xml" title="${atomTitle}" href="${atomHref}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${SITE_NAME}" />
    <meta property="og:url" content="${c}" />
    <meta property="og:title" content="${t}" />
    <meta property="og:description" content="${d}" />
    <meta property="og:image" content="${SITE_URL}/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${t}" />
    <meta name="twitter:description" content="${d}" />
    <meta name="twitter:image" content="${SITE_URL}/og-image.png" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Source+Serif+4:ital,opsz,wght@0,8..60,400..700;1,8..60,400..600&family=Public+Sans:wght@400;500;600&display=swap" rel="stylesheet" />
    ${THEME_SCRIPT}
    <style>${PAGE_CSS}</style>
    ${analyticsTags(opts)}
    ${parts.jsonLd ? jsonLdScript(parts.jsonLd) : ""}
  </head>
  <body>
    <div class="wrap">
      <a class="skip-link" href="#main">Skip to main content</a>
      <header class="bar">
        <a class="brand" href="/">${MIC_SVG}${SITE_NAME}</a>
        <nav class="bar-nav" aria-label="Primary">
          <a class="home" href="/cities/">All cities</a>
          <a class="home" href="/">All dates and the map</a>
        </nav>
      </header>
      <main id="main" tabindex="-1">
${parts.main}
      </main>${parts.afterMain ? `\n${parts.afterMain}` : ""}
      <footer class="foot">
        <p>Dates come from official tour pages and venue listings, ${opts.lastChecked ? `last checked ${escapeHtml(formatCheckedDate(opts.lastChecked))}` : "checked weekly"}.</p>
      </footer>
    </div>
  </body>
</html>
`;
}

function cityList(shows: Show[], limit: number) {
  const seen: string[] = [];
  for (const s of shows) {
    if (!seen.includes(s.city)) seen.push(s.city);
  }
  return { cities: seen.slice(0, limit), total: seen.length };
}

function joinNames(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function comedianDescription(comedian: Comedian, shows: Show[]) {
  if (!shows.length) {
    return `${comedian.name} has no upcoming shows announced right now. Check back here for new tour dates, venues and ticket links.`;
  }
  const { cities, total } = cityList(shows, 3);
  const where = total > cities.length ? `${cities.join(", ")} and more` : joinNames(cities);
  const n = shows.length;
  return `${comedian.name} tour dates: ${n} upcoming ${n === 1 ? "show" : "shows"} in ${where}. Venues, times and ticket links, checked weekly against official tour pages.`;
}

function othersBlock(all: Comedian[], currentId: string | null) {
  const links = all
    .filter((c) => c.id !== currentId)
    .map((c) => `<li><a href="${comedianPath(c.id)}">${escapeHtml(c.name)}</a></li>`)
    .join("");
  return `      <nav class="others" aria-labelledby="others-title">
        <h2 id="others-title">${currentId ? "More comedians" : "Comedians"}</h2>
        <ul>${links}</ul>
      </nav>`;
}

function rowsHtml(comedian: Comedian, shows: Show[], indexedCities: Map<string, CitySummary>) {
  return groupByMonth(shows)
    .map((group) => {
      const rows = group.shows
        .map((show) => {
          const { day, weekday } = dayParts(show.date);
          const time = formatTime(show.time);
          const tour = tourTitle(comedian.name, show.title);
          const calendar = `<a class="calendar" href="${escapeHtml(googleCalendarUrl(show, comedian))}" target="_blank" rel="noopener noreferrer">Calendar</a>`;
          const cityMatch = indexedCities.get(canonicalCity(show).toLowerCase());
          const placeText = escapeHtml(placeLabel(show));
          const place = cityMatch
            ? `<a href="${cityPath(cityMatch.slug)}">${placeText}</a>`
            : placeText;
          const ticketHref = safeHttpUrl(show.ticketUrl);
          const tickets = ticketHref
            ? `<a class="tickets" href="${escapeHtml(ticketHref)}" target="_blank" rel="noopener noreferrer" data-track="ticket_click" data-comedian="${escapeHtml(comedian.id)}" data-city="${escapeHtml(normalizeCity(show.city))}">Tickets<span class="visually-hidden"> for ${escapeHtml(comedian.name)} at ${escapeHtml(show.venue)}, ${escapeHtml(formatShowDate(show.date))} (opens in a new tab)</span></a>`
            : "";
          return `          <li class="row">
            <p class="date"><small>${weekday}</small><strong>${day}</strong></p>
            <div class="where">
              <p class="venue">${escapeHtml(show.venue)}</p>
              <p class="place">${place}${time ? ` · ${time}` : ""}${tour ? ` · ${escapeHtml(tour)}` : ""}</p>
            </div>
            <div class="row-actions">${calendar}${tickets ? ` ${tickets}` : ""}</div>
          </li>`;
        })
        .join("\n");
      const [month, year] = [group.label.replace(/ \d{4}$/, ""), group.label.slice(-4)];
      return `      <h2>${month} <span>${year}</span></h2>
      <ol>
${rows}
      </ol>`;
    })
    .join("\n");
}

function alertFormHtml(comedian: Comedian, opts: SeoOptions, placement: "prominent" | "below") {
  const endpoint = alertFormAction(opts.alertFormAction);
  if (!endpoint) return "";
  const name = escapeHtml(comedian.name);
  const idAttr = escapeHtml(comedian.id);
  const tags = buildAlertTags({ comedianId: comedian.id })
    .map((tag) => `<input type="hidden" name="tag" value="${escapeHtml(tag)}" />`)
    .join("");
  const cls = placement === "below" ? "alert-signup alert-signup--below" : "alert-signup";
  return `        <div class="${cls}">
          <form action="${escapeHtml(endpoint)}" method="post" data-alert-comedian="${idAttr}">
            <label class="alert-label" for="comedian-alert-email">Get an email when ${name} announces new dates</label>
            <div class="alert-row">
              <input id="comedian-alert-email" class="alert-input" type="email" name="email" required autocomplete="email" placeholder="you@example.com" />
              ${tags}
              <button class="btn" type="submit">Notify me</button>
            </div>
          </form>
          <p class="alert-note">Weekly check. Unsubscribe in one click.</p>
        </div>`;
}

/** One comedian's page: their upcoming nights as HTML plus event data. */
export function comedianPageHtml(
  comedian: Comedian,
  allShows: Show[],
  roster: Comedian[],
  opts: SeoOptions,
) {
  const shows = upcomingFor(allShows, comedian.id, opts.today);
  const indexedCities = new Map(
    citiesByNights(allShows, roster, opts.today)
      .filter((c) => c.indexed)
      .map((c) => [c.city.toLowerCase(), c]),
  );
  const years = yearsLabel(shows);
  const title = `${comedian.name} Tour Dates${years ? ` ${years}` : ""} | ${SITE_NAME}`;
  const description = comedianDescription(comedian, shows);
  const name = escapeHtml(comedian.name);

  const { total } = cityList(shows, 0);
  const lede = shows.length
    ? `${shows.length} upcoming ${shows.length === 1 ? "night" : "nights"} in ${total} ${total === 1 ? "city" : "cities"}. Every date is from an official tour page or venue listing.`
    : `No upcoming dates are announced right now. New nights show up here once they're on an official tour page.`;

  const tourHref = safeHttpUrl(comedian.tourUrl);
  const subscribeBtnClass = shows.length ? "btn btn-quiet" : "btn";
  const actions = [
    shows.length
      ? `<a class="btn" href="/?comedian=${encodeURIComponent(comedian.id)}" data-track="seo_to_map_click" data-comedian="${escapeHtml(comedian.id)}">See ${name} on the map</a>`
      : "",
    `<a class="${subscribeBtnClass}" href="${escapeHtml(webcalUrl(comedian.id))}">Subscribe to calendar</a>`,
    `<a class="btn btn-quiet" href="${escapeHtml(calendarPath(comedian.id))}" download="${escapeHtml(comedian.id)}-tour-dates.ics">Download .ics</a>`,
    `<a class="btn btn-quiet" href="${escapeHtml(feedPath(comedian.id))}">Atom feed</a>`,
    tourHref
      ? `<a class="btn btn-quiet" href="${escapeHtml(tourHref)}" target="_blank" rel="noopener noreferrer">Their official tour page<span class="visually-hidden"> (opens in a new tab)</span></a>`
      : "",
  ]
    .filter(Boolean)
    .join("\n        ");

  const prominentAlert = !shows.length ? alertFormHtml(comedian, opts, "prominent") : "";
  const belowAlert = shows.length ? alertFormHtml(comedian, opts, "below") : "";

  const main = `        <h1>${name} tour dates</h1>
        <p class="lede">${lede}</p>${prominentAlert ? `\n${prominentAlert}` : ""}
        <div class="actions">
        ${actions}
        </div>
${shows.length ? rowsHtml(comedian, shows, indexedCities) : `      <p class="empty">No dates announced right now. Subscribe to the calendar or Atom feed above to get new dates automatically when they’re added.</p>`}${belowAlert ? `\n${belowAlert}` : ""}`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: "Comedians", item: `${SITE_URL}/comedians/` },
          { "@type": "ListItem", position: 3, name: comedian.name, item: comedianUrl(comedian.id) },
        ],
      },
      ...shows.map((show) => eventJsonLd(comedian, show)),
    ],
  };

  return page(
    {
      title,
      description,
      canonical: comedianUrl(comedian.id),
      main,
      afterMain: othersBlock(roster, comedian.id),
      jsonLd,
      feedHref: feedPath(comedian.id),
      feedTitle: `${comedian.name} Tour Dates — ${SITE_NAME}`,
    },
    opts,
  );
}

/** Static RFC 5545 calendar feed for a comedian's upcoming tour dates, or null if none. */
export function comedianTourIcs(comedian: Comedian, allShows: Show[], today: string): string | null {
  const shows = upcomingFor(allShows, comedian.id, today);
  if (!shows.length) return null;
  const dtstamp = `${today.replace(/-/g, "")}T000000Z`;
  return formatShowsIcs(shows, { [comedian.id]: comedian }, {
    calName: `${comedian.name} Tour Dates`,
    dtstamp,
  });
}

/** Upcoming night counts per comedian, busiest first (ties keep roster order). */
export function rosterByNights(roster: Comedian[], shows: Show[], today: string) {
  return roster
    .map((c, index) => ({ c, index, n: upcomingFor(shows, c.id, today).length }))
    .sort((a, b) => b.n - a.n || a.index - b.index);
}

/** /comedians/: every comedian with a count, linking to their page. */
export function comediansIndexHtml(roster: Comedian[], shows: Show[], opts: SeoOptions) {
  const items = rosterByNights(roster, shows, opts.today)
    .map(
      ({ c, n }) => `          <li class="row">
            <p class="date"><strong>${n || "–"}</strong><small>${n === 1 ? "night" : "nights"}</small></p>
            <div class="where"><p class="venue"><a href="${comedianPath(c.id)}">${escapeHtml(c.name)} tour dates</a></p></div>
          </li>`,
    )
    .join("\n");
  const main = `        <h1>Comedians on tour</h1>
        <p class="lede">Upcoming stand-up tour dates for ${roster.length} comedians, from official tour pages and venue listings.</p>
        <ol>
${items}
        </ol>`;
  return page(
    {
      title: `Comedians on Tour: Upcoming Stand-Up Dates | ${SITE_NAME}`,
      description: `Tour dates for ${rosterByNights(roster, shows, opts.today)
        .slice(0, 4)
        .map((e) => e.c.name)
        .join(", ")} and more comedians, with venues, times and ticket links.`,
      canonical: `${SITE_URL}/comedians/`,
      main,
    },
    opts,
  );
}

function moreCitiesBlock(cities: CitySummary[], currentSlug: string | null, limit = 10) {
  const links = cities
    .filter((c) => c.indexed && c.slug !== currentSlug)
    .slice(0, limit)
    .map((c) => `<li><a href="${cityPath(c.slug)}">${escapeHtml(c.city)}</a></li>`)
    .join("");
  if (!links) return "";
  return `      <nav class="others" aria-labelledby="more-cities-title">
        <h2 id="more-cities-title">${currentSlug ? "More cities" : "Popular cities"}</h2>
        <ul>${links}</ul>
      </nav>`;
}

export function cityDescription(city: CitySummary, comedianMap: Map<string, Comedian>) {
  const n = city.shows.length;
  const names = city.comedianIds
    .map((id) => comedianMap.get(id)?.name)
    .filter((name): name is string => Boolean(name));
  const featured = names.slice(0, 3);
  const who = names.length > featured.length ? `${featured.join(", ")} and more` : joinNames(featured);
  return `Upcoming comedy shows in ${city.city}: ${n} ${n === 1 ? "night" : "nights"} from ${who}. Venues, times and ticket links, checked weekly against official tour pages.`;
}

function cityRowsHtml(shows: Show[], comedianMap: Map<string, Comedian>) {
  return groupByMonth(shows)
    .map((group) => {
      const rows = group.shows
        .map((show) => {
          const comedian = comedianMap.get(show.comedianId);
          if (!comedian) return "";
          const { day, weekday } = dayParts(show.date);
          const time = formatTime(show.time);
          const tour = tourTitle(comedian.name, show.title);
          const meta = [time, tour ? escapeHtml(tour) : null].filter(Boolean).join(" · ");
          const ticketHref = safeHttpUrl(show.ticketUrl);
          const tickets = ticketHref
            ? `<a class="tickets" href="${escapeHtml(ticketHref)}" target="_blank" rel="noopener noreferrer">Tickets<span class="visually-hidden"> for ${escapeHtml(comedian.name)} at ${escapeHtml(show.venue)}, ${escapeHtml(formatShowDate(show.date))} (opens in a new tab)</span></a>`
            : "";
          return `          <li class="row">
            <p class="date"><small>${weekday}</small><strong>${day}</strong></p>
            <div class="where">
              <p class="venue"><a class="comedian-link" href="${comedianPath(comedian.id)}">${escapeHtml(comedian.name)}</a> <span class="sep">·</span> ${escapeHtml(show.venue)}</p>
              ${meta ? `<p class="place">${meta}</p>` : ""}
            </div>
            ${tickets}
          </li>`;
        })
        .filter(Boolean)
        .join("\n");
      const [month, year] = [group.label.replace(/ \d{4}$/, ""), group.label.slice(-4)];
      return `      <h2>${month} <span>${year}</span></h2>
      <ol>
${rows}
      </ol>`;
    })
    .join("\n");
}

/** One city's page: upcoming nights grouped by month plus BreadcrumbList and ComedyEvent JSON-LD. */
export function cityPageHtml(
  city: CitySummary,
  allCities: CitySummary[],
  roster: Comedian[],
  opts: SeoOptions,
) {
  const comedianMap = new Map(roster.map((c) => [c.id, c]));
  const years = yearsLabel(city.shows);
  const title = `${city.city} Comedy Shows${years ? ` ${years}` : ""} | ${SITE_NAME}`;
  const description = cityDescription(city, comedianMap);
  const name = escapeHtml(city.city);
  const n = city.shows.length;
  const cCount = city.comedianIds.length;
  const lede = `${n} upcoming ${n === 1 ? "night" : "nights"} from ${cCount} ${cCount === 1 ? "comedian" : "comedians"}. Every date is from an official tour page or venue listing.`;

  const main = `        <h1>${name} comedy shows</h1>
        <p class="lede">${lede}</p>
        <div class="actions">
          <a class="btn" href="${escapeHtml(cityMapPath(city.city))}">See ${name} on the map</a>
          <a class="btn btn-quiet" href="/cities/">Browse all cities</a>
        </div>
${cityRowsHtml(city.shows, comedianMap)}`;

  const events = city.shows
    .map((show) => {
      const comedian = comedianMap.get(show.comedianId);
      return comedian ? eventJsonLd(comedian, show) : null;
    })
    .filter((event): event is Record<string, unknown> => event !== null);

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: "Cities", item: `${SITE_URL}/cities/` },
          { "@type": "ListItem", position: 3, name: city.city, item: cityUrl(city.slug) },
        ],
      },
      ...events,
    ],
  };

  return page(
    {
      title,
      description,
      canonical: cityUrl(city.slug),
      main,
      afterMain: moreCitiesBlock(allCities, city.slug),
      jsonLd,
    },
    opts,
  );
}

/** /cities/: directory hub of all active cities ordered by upcoming night count. */
export function citiesIndexHtml(cities: CitySummary[], roster: Comedian[], opts: SeoOptions) {
  const comedianMap = new Map(roster.map((c) => [c.id, c]));
  const items = cities
    .map((city) => {
      const n = city.shows.length;
      const href = city.indexed ? cityPath(city.slug) : escapeHtml(cityMapPath(city.city));
      const names = city.comedianIds
        .map((id) => comedianMap.get(id)?.name)
        .filter((name): name is string => Boolean(name));
      const summary = names.length > 3 ? `${names.slice(0, 3).join(", ")} and more` : joinNames(names);
      const cCount = city.comedianIds.length;
      const detail = `${cCount} ${cCount === 1 ? "comedian" : "comedians"}${summary ? ` · ${escapeHtml(summary)}` : ""}`;
      return `          <li class="row">
            <p class="date"><strong>${n}</strong><small>${n === 1 ? "night" : "nights"}</small></p>
            <div class="where">
              <p class="venue"><a href="${href}">${escapeHtml(city.city)}</a></p>
              <p class="place">${detail}</p>
            </div>
          </li>`;
    })
    .join("\n");

  const topNames = cities.slice(0, 4).map((c) => c.city);
  const main = `        <h1>Comedy shows by city</h1>
        <p class="lede">Upcoming stand-up nights across ${cities.length} active ${cities.length === 1 ? "city" : "cities"}, ordered by number of upcoming shows.</p>
        <ol>
${items}
        </ol>`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: SITE_NAME, item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Cities", item: `${SITE_URL}/cities/` },
    ],
  };

  return page(
    {
      title: `Comedy Shows by City: Upcoming Stand-Up Dates | ${SITE_NAME}`,
      description: topNames.length
        ? `Upcoming comedy shows in ${topNames.join(", ")} and ${Math.max(0, cities.length - topNames.length)} more cities, with venues, times and ticket links.`
        : `Upcoming comedy shows by city, with venues, times and ticket links.`,
      canonical: `${SITE_URL}/cities/`,
      main,
      jsonLd,
    },
    opts,
  );
}

export function notFoundHtml(roster: Comedian[], opts: SeoOptions, cities?: CitySummary[]) {
  const citiesBlock = cities ? moreCitiesBlock(cities, null) : "";
  const main = `        <h1>Not on the bill</h1>
        <p class="lede">There's no page at this address. The full list of dates and the map are on the main page.</p>
        <div class="actions">
          <a class="btn" href="/">Go to all dates</a>
          <a class="btn btn-quiet" href="/cities/">Browse all cities</a>
        </div>`;
  const afterMain = `${othersBlock(roster, null)}${citiesBlock ? `\n${citiesBlock}` : ""}`;
  return page(
    {
      title: `Page not found | ${SITE_NAME}`,
      description: SITE_TAGLINE,
      canonical: `${SITE_URL}/`,
      main,
      afterMain,
      noindex: true,
    },
    opts,
  );
}

export function sitemapXml(roster: Comedian[], lastmod: string, cities?: CitySummary[]) {
  const urls = [
    `${SITE_URL}/`,
    `${SITE_URL}/comedians/`,
    ...roster.map((c) => comedianUrl(c.id)),
    ...(cities ? [`${SITE_URL}/cities/`, ...cities.filter((c) => c.indexed).map((c) => cityUrl(c.slug))] : []),
  ];
  const entries = urls
    .map((loc) => `  <url><loc>${loc}</loc><lastmod>${lastmod}</lastmod></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries}
</urlset>
`;
}

/** Structured data and crawlable links for the app's own index.html. */
export function homeHeadAndNoscript(roster: Comedian[], shows: Show[], today: string) {
  const ordered = rosterByNights(roster, shows, today);
  const busiest = ordered.filter((e) => e.n > 0).slice(0, 4).map((e) => e.c.name);
  const description = busiest.length
    ? `${SITE_TAGLINE}: ${busiest.join(", ")} and more, with venues, times and ticket links.`
    : SITE_TAGLINE;

  const jsonLd = jsonLdScript({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        name: SITE_NAME,
        url: `${SITE_URL}/`,
        description: SITE_TAGLINE,
      },
      {
        "@type": "ItemList",
        name: "Comedians on tour",
        itemListElement: ordered.map(({ c }, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: `${c.name} tour dates`,
          url: comedianUrl(c.id),
        })),
      },
    ],
  });

  const links = ordered
    .map(({ c }) => `<li><a href="${comedianPath(c.id)}">${escapeHtml(c.name)} tour dates</a></li>`)
    .join("");
  const topCities = citiesByNights(shows, roster, today)
    .filter((c) => c.indexed)
    .slice(0, 12);
  const cityLinks = [
    `<li><a href="/cities/">All cities</a></li>`,
    ...topCities.map((c) => `<li><a href="${cityPath(c.slug)}">${escapeHtml(c.city)} comedy shows</a></li>`),
  ].join("");
  const noscript = `<noscript><p>${escapeHtml(SITE_TAGLINE)}.</p><ul>${links}</ul><ul>${cityLinks}</ul></noscript>`;

  return { description, jsonLd, noscript };
}
