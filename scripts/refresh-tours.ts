/**
 * Refresh committed seed dates from official Helium / Improv / SeatEngine
 * club pages (Node fetch — no CORS). Ticketmaster theater dates stay on the
 * live lookup path. Does not invent dates; pages that fail to parse are skipped.
 *
 * Usage:
 *   npm run refresh-tours
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseVenueNights } from "../src/lib/parseVenueHtml.ts";
import { mergeLayloShows, parseLayloDrop } from "../src/lib/parseLaylo.ts";
import { SEED_COMEDIANS, SEED_SHOWS } from "../src/lib/seedData.ts";
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  validateSeedData,
} from "../src/lib/seedValidation.ts";
import venuePages from "../data/venue-pages.json";
import layloDrops from "../data/laylo-drops.json";

type Show = {
  id: string;
  comedianId: string;
  title?: string;
  venue?: string;
  city: string;
  region?: string;
  country?: string;
  date: string;
  time?: string;
  ticketUrl?: string;
  notes?: string;
  sample?: boolean;
  source?: string;
};

type ShowsFile = {
  generatedAt?: string;
  sourceNotes?: string;
  shows: Show[];
};

type VenuePage = {
  comedianId: string;
  url: string;
  title: string;
  venue: string;
  city: string;
  region: string;
  country: string;
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const showsPath = resolve(root, "data/shows.json");
const jeffPath = resolve(root, "data/jeff-arcuri-shows.json");
const USER_AGENT =
  "comedian-tracker/1.0 (tour refresh; +https://github.com/naghdy/comedian-tracker)";

function positiveIntEnv(name: string, fallback: number) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

const FETCH_TIMEOUT_MS = positiveIntEnv("REFRESH_TIMEOUT_MS", DEFAULT_FETCH_TIMEOUT_MS);
const MIN_ACTIVE_FEED_NIGHTS = positiveIntEnv("REFRESH_MIN_NIGHTS", 1);

function slug(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

function showId(show: Pick<Show, "comedianId" | "date" | "city">) {
  if (show.comedianId === "andrew-schulz") {
    return `as-${show.date}-${slug(show.city)}`;
  }
  if (show.comedianId === "jeff-arcuri") {
    return `ja-${show.date}-${slug(show.city)}`;
  }
  return `${show.comedianId}-${show.date}-${slug(show.city)}`;
}

function keyOf(show: Pick<Show, "comedianId" | "date" | "venue" | "city">) {
  return [show.comedianId, show.date, (show.venue ?? "").toLowerCase(), show.city.toLowerCase()].join("|");
}

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_LAYLO_JSON_BYTES = 1 * 1024 * 1024;

async function fetchPage(url: string) {
  return fetchTextWithTimeout(url, {
    headers: {
      Accept: "text/html",
      "User-Agent": USER_AGENT,
    },
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBytes: MAX_HTML_BYTES,
  });
}

async function scrapeLaylo() {
  const found: Show[] = [];
  for (const drop of layloDrops as { comedianId: string; url: string; name: string }[]) {
    try {
      const json = await fetchJsonWithTimeout(drop.url, {
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        timeoutMs: FETCH_TIMEOUT_MS,
        maxBytes: MAX_LAYLO_JSON_BYTES,
      });
      const nights = parseLayloDrop(json);
      console.log(`  Laylo ${drop.name}: ${nights.map((n) => n.date).join(", ")}`);
      for (const night of nights) {
        found.push({
          id: showId({
            comedianId: drop.comedianId,
            date: night.date,
            city: night.city,
          }),
          comedianId: drop.comedianId,
          title: drop.name,
          venue: night.venue,
          city: night.city,
          region: night.region,
          country: night.country,
          date: night.date,
          ticketUrl: night.ticketUrl,
          source: "listed",
        });
      }
    } catch (error) {
      console.log(
        `  skip Laylo ${drop.url}: ${error instanceof Error ? error.message : "fetch failed"}`,
      );
    }
  }
  return found;
}

async function scrapeVenuePages() {
  const found: Show[] = [];
  for (const page of venuePages as VenuePage[]) {
    try {
      const html = await fetchPage(page.url);
      const nights = parseVenueNights(html);
      if (!nights.length) {
        console.log(`  no dates parsed: ${page.url}`);
        continue;
      }
      console.log(`  ${page.city}: ${nights.map((n) => n.date).join(", ")} (${page.url})`);
      for (const night of nights) {
        const city = night.city || page.city;
        const venue = night.venue || page.venue;
        const row: Show = {
          id: showId({ comedianId: page.comedianId, date: night.date, city }),
          comedianId: page.comedianId,
          title: page.title,
          venue,
          city,
          region: night.region || page.region,
          country: page.country,
          date: night.date,
          ticketUrl: page.url,
          source: "listed",
        };
        found.push(row);
      }
    } catch (error) {
      console.log(
        `  skip ${page.url}: ${error instanceof Error ? error.message : "fetch failed"}`,
      );
    }
  }
  return found;
}

function mergeScraped(existing: Show[], incoming: Show[]) {
  const seen = new Set(existing.map(keyOf));
  const extra: Show[] = [];
  for (const show of incoming) {
    const key = keyOf(show);
    if (seen.has(key)) continue;
    seen.add(key);
    extra.push(show);
  }
  return extra.length ? [...existing, ...extra] : existing;
}

async function main() {
  const data = JSON.parse(readFileSync(showsPath, "utf8")) as ShowsFile;
  const jeff = JSON.parse(readFileSync(jeffPath, "utf8")) as ShowsFile;

  console.log("Comedian Tracker — tour refresh");
  console.log("====================================");
  console.log("Fetching Laylo official calendars and Helium / Improv club pages…");
  const fromLaylo = await scrapeLaylo();
  const fromVenue = await scrapeVenuePages();
  const schulzLaylo = fromLaylo.filter((s) => s.comedianId === "andrew-schulz");
  const jeffVenue = fromVenue.filter((s) => s.comedianId === "jeff-arcuri");

  let schulzUpdated = false;
  if (schulzLaylo.length >= MIN_ACTIVE_FEED_NIGHTS) {
    // Official homepage embed is the Schulz source of truth (TM/LN miss most nights).
    const existingSchulz = data.shows.filter((s) => s.comedianId === "andrew-schulz");
    const mergedSchulz = mergeLayloShows(existingSchulz, schulzLaylo);
    const without = data.shows.filter((s) => s.comedianId !== "andrew-schulz");
    const insertAt = data.shows.findIndex((s) => s.comedianId === "andrew-schulz");
    const at = insertAt === -1 ? without.length : insertAt;
    data.shows = [...without.slice(0, at), ...mergedSchulz, ...without.slice(at)];
    data.generatedAt = new Date().toISOString().slice(0, 10);
    writeFileSync(showsPath, `${JSON.stringify(data, null, 2)}\n`);
    schulzUpdated = true;
  } else if (schulzLaylo.length > 0) {
    console.log(
      `  skip writing Andrew Schulz: feed returned ${schulzLaylo.length} nights (minimum ${MIN_ACTIVE_FEED_NIGHTS})`,
    );
  }

  let jeffUpdated = false;
  if (jeffVenue.length) {
    const mergedJeff = mergeScraped(jeff.shows, jeffVenue);
    if (mergedJeff !== jeff.shows) {
      jeff.shows = mergedJeff;
      jeff.generatedAt = new Date().toISOString().slice(0, 10);
      writeFileSync(jeffPath, `${JSON.stringify(jeff, null, 2)}\n`);
      jeffUpdated = true;
    }
  }

  let allShows: Show[] = [...SEED_SHOWS];
  if (schulzUpdated) {
    const updatedSchulz = data.shows.filter((s) => s.comedianId === "andrew-schulz");
    allShows = [
      ...allShows.filter((s) => s.comedianId !== "andrew-schulz"),
      ...updatedSchulz,
    ];
  }
  if (jeffUpdated) {
    allShows = [
      ...allShows.filter((s) => s.comedianId !== "jeff-arcuri"),
      ...jeff.shows,
    ];
  }

  const activeFeedComedianIds = (layloDrops as { comedianId: string }[]).map((d) => d.comedianId);
  const validation = validateSeedData({
    comedians: SEED_COMEDIANS,
    shows: allShows,
    activeFeedComedianIds,
    minActiveFeedNights: MIN_ACTIVE_FEED_NIGHTS,
  });
  const schulzNights = allShows.filter((s) => s.comedianId === "andrew-schulz");

  console.log(`shows.json generatedAt: ${data.generatedAt ?? "(none)"}`);
  console.log(`Seed shows (all 9 files): ${allShows.length}`);
  console.log(`Sample / placeholder shows: ${validation.sampleRows.length}`);
  console.log(`Andrew Schulz nights: ${schulzNights.length} (min ${MIN_ACTIVE_FEED_NIGHTS})`);
  console.log(`Comedians on roster (${SEED_COMEDIANS.length}):`);
  for (const c of SEED_COMEDIANS) {
    const n = allShows.filter((s) => s.comedianId === c.id).length;
    console.log(`  - ${c.name}: ${n}`);
  }

  if (!validation.ok) {
    console.error("\nValidation failed.");
    if (validation.belowFloorFeeds.length) {
      for (const feed of validation.belowFloorFeeds) {
        console.error(
          `Active feed below minimum nights for ${feed.comedianId}: found ${feed.count}, minimum ${feed.min}`,
        );
      }
    }
    if (validation.missingComedian.length) {
      console.error("Unknown comedianId:", validation.missingComedian);
    }
    if (validation.missingFields.length) {
      console.error("Incomplete rows:", validation.missingFields);
    }
    if (validation.duplicateIds.length) {
      console.error("Duplicate show IDs:", validation.duplicateIds);
    }
    if (validation.sampleRows.length) {
      console.error("Sample / placeholder rows:", validation.sampleRows);
    }
    process.exit(1);
  }

  console.log("\nValidation OK.");
  console.log("Club pages were merged into seed JSON when parse succeeded.");
  console.log("UI Refresh merges this seed with Ticketmaster/SeatGeek in the browser.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
