// Runs after `vite build` (see package.json). Writes the search pages into dist/:
// /comedians/<id>/ for each comedian, /comedians/, /cities/<slug>/ for each
// thresholded city, /cities/, 404.html and sitemap.xml, and adds structured
// data, a fuller description and crawlable links to dist/index.html.
// Nights before the build day are left out, so the Pages workflow rebuilds daily.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CATALOG_LAST_CHECKED,
  COMEDIAN_LAST_CHECKED,
  SEED_COMEDIANS,
  SEED_SHOWS,
} from "../src/lib/seedData";
import {
  citiesByNights,
  citiesIndexHtml,
  cityPageHtml,
  comedianPageHtml,
  comediansIndexHtml,
  escapeHtml,
  homeHeadAndNoscript,
  notFoundHtml,
  sitemapXml,
  SITE_TAGLINE,
  type SeoOptions,
} from "../src/lib/seo";
import { atomFeedXml, calendarIcs } from "../src/lib/feeds";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

function write(rel: string, html: string) {
  const file = join(dist, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

/** Newest `generatedAt` across the seed files: when the dates last changed. */
function dataLastModified() {
  const dataDir = join(root, "data");
  let newest = "";
  for (const name of readdirSync(dataDir)) {
    if (!name.endsWith(".json")) continue;
    const parsed = JSON.parse(readFileSync(join(dataDir, name), "utf8")) as { generatedAt?: unknown };
    if (typeof parsed.generatedAt === "string" && parsed.generatedAt > newest) newest = parsed.generatedAt;
  }
  return newest;
}

const lastModified = dataLastModified() || CATALOG_LAST_CHECKED;
const today = process.env.SEO_TODAY ?? new Date().toISOString().slice(0, 10);
const opts: SeoOptions = {
  today,
  lastChecked: lastModified || undefined,
  gaId: process.env.VITE_GA_MEASUREMENT_ID,
  clarityId: process.env.VITE_CLARITY_PROJECT_ID,
};
const roster = SEED_COMEDIANS;
const shows = SEED_SHOWS;
const cities = citiesByNights(shows, roster, today);
const indexedCities = cities.filter((city) => city.indexed);

const updated = lastModified || today;

for (const comedian of roster) {
  const comedianUpdated = COMEDIAN_LAST_CHECKED[comedian.id] || updated;
  write(`comedians/${comedian.id}/index.html`, comedianPageHtml(comedian, shows, roster, opts));
  write(
    `comedians/${comedian.id}/feed.xml`,
    atomFeedXml({ shows, roster, today, updated: comedianUpdated, comedian }),
  );
  write(
    `comedians/${comedian.id}/calendar.ics`,
    calendarIcs({ shows, roster, today, updated, comedian }),
  );
}
write(
  "feed.xml",
  atomFeedXml({ shows, roster, today, updated, updatedByComedian: COMEDIAN_LAST_CHECKED }),
);
write("calendar.ics", calendarIcs({ shows, roster, today, updated }));
write("comedians/index.html", comediansIndexHtml(roster, shows, opts));
for (const city of indexedCities) {
  write(`cities/${city.slug}/index.html`, cityPageHtml(city, cities, roster, opts));
}
write("cities/index.html", citiesIndexHtml(cities, roster, opts));

write("404.html", notFoundHtml(roster, opts, cities));
write("sitemap.xml", sitemapXml(roster, updated, cities));

// The app's own page: fuller description, structured data, links for crawlers
// that don't run JavaScript. The visible app is untouched.
const indexFile = join(dist, "index.html");
let index = readFileSync(indexFile, "utf8");
const home = homeHeadAndNoscript(roster, shows, today);
const tagline = `<meta name="description" content="${escapeHtml(SITE_TAGLINE)}" />`;
if (!index.includes(tagline)) throw new Error("index.html description tag not found");
index = index.replace(tagline, `<meta name="description" content="${escapeHtml(home.description)}" />`);
index = index.replace("</head>", `  ${home.jsonLd}\n  </head>`);
index = index.replace('<div id="root"></div>', `${home.noscript}\n    <div id="root"></div>`);
writeFileSync(indexFile, index);

console.log(
  `SEO pages, Atom feeds & iCal: ${roster.length} comedians, ${indexedCities.length} cities (${cities.length} active), sitemap, 404 (dates from ${today})`,
);
