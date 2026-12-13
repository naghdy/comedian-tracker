/**
 * Refresh committed seed dates from official Helium / Improv / SeatEngine
 * club pages (Node fetch — no CORS). Ticketmaster theater dates stay on the
 * live lookup path. Does not invent dates; pages that fail to parse are skipped.
 *
 * Usage:
 *   npm run refresh-tours
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Show } from "../src/types.ts";
import { parseVenueNights } from "../src/lib/parseVenueHtml.ts";
import { parseLayloDrop } from "../src/lib/parseLaylo.ts";
import { safeHttpUrl } from "../src/lib/safeUrl.ts";
import {
  isShowFileName,
  keyOf,
  mergeLayloShows,
  validateSeedShows,
} from "../src/lib/refreshTours.ts";
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  validateSeedData,
} from "../src/lib/seedValidation.ts";
import venuePages from "../data/venue-pages.json";
import layloDrops from "../data/laylo-drops.json";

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
const dataDir = resolve(root, "data");
const showsPath = resolve(dataDir, "shows.json");
const jeffPath = resolve(dataDir, "jeff-arcuri-shows.json");
const comediansPath = resolve(dataDir, "comedians.json");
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
          ticketUrl: safeHttpUrl(night.ticketUrl),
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
          ticketUrl: safeHttpUrl(page.url),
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

function mergeScraped(existing: Show[], incoming: Show[], refreshDate: string) {
  const seen = new Set(existing.map(keyOf));
  const extra: Show[] = [];
  for (const show of incoming) {
    const key = keyOf(show);
    if (seen.has(key)) continue;
    seen.add(key);
    extra.push({
      ...show,
      firstSeenAt: show.firstSeenAt || refreshDate,
      updatedAt: show.updatedAt || refreshDate,
    });
  }
  return extra.length ? [...existing, ...extra] : existing;
}

async function main() {
  const comedians = JSON.parse(readFileSync(comediansPath, "utf8")) as {
    comedians: { id: string; name: string }[];
  };
  const data = JSON.parse(readFileSync(showsPath, "utf8")) as ShowsFile;
  const jeff = JSON.parse(readFileSync(jeffPath, "utf8")) as ShowsFile;

  console.log("Comedian Tracker — tour refresh");
  console.log("====================================");
  console.log("Fetching Laylo official calendars and Helium / Improv club pages…");
  const today = new Date().toISOString().slice(0, 10);
  const fromLaylo = await scrapeLaylo();
  const fromVenue = await scrapeVenuePages();
  const schulzLaylo = fromLaylo.filter((s) => s.comedianId === "andrew-schulz");
  const jeffVenue = fromVenue.filter((s) => s.comedianId === "jeff-arcuri");

  if (schulzLaylo.length >= MIN_ACTIVE_FEED_NIGHTS) {
    // Official homepage embed is the Schulz source of truth (TM/LN miss most nights).
    const existingSchulz = data.shows.filter(
      (s) => s.comedianId === "andrew-schulz",
    );
    const mergedSchulz = mergeLayloShows(existingSchulz, schulzLaylo, today);
    const without = data.shows.filter((s) => s.comedianId !== "andrew-schulz");
    const insertAt = data.shows.findIndex((s) => s.comedianId === "andrew-schulz");
    const at = insertAt === -1 ? without.length : insertAt;
    data.shows = [...without.slice(0, at), ...mergedSchulz, ...without.slice(at)];
    data.generatedAt = today;
    writeFileSync(showsPath, `${JSON.stringify(data, null, 2)}\n`);
  } else if (schulzLaylo.length > 0) {
    console.log(
      `  skip writing Andrew Schulz: feed returned ${schulzLaylo.length} nights (minimum ${MIN_ACTIVE_FEED_NIGHTS})`,
    );
  }

  if (jeffVenue.length) {
    const mergedJeff = mergeScraped(jeff.shows, jeffVenue, today);
    if (mergedJeff !== jeff.shows) {
      jeff.shows = mergedJeff;
      jeff.generatedAt = today;
      writeFileSync(jeffPath, `${JSON.stringify(jeff, null, 2)}\n`);
    }
  }

  const showFiles = readdirSync(dataDir).filter(isShowFileName).sort();
  const shows = showFiles.flatMap((file) => {
    const parsed = JSON.parse(
      readFileSync(resolve(dataDir, file), "utf8"),
    ) as ShowsFile;
    return parsed.shows;
  });
  const ids = new Set(comedians.comedians.map((c) => c.id));
  const showValidation = validateSeedShows(shows, ids);
  const activeFeedComedianIds = (layloDrops as { comedianId: string }[]).map((d) => d.comedianId);
  const seedValidation = validateSeedData({
    comedians: comedians.comedians,
    shows,
    activeFeedComedianIds,
    minActiveFeedNights: MIN_ACTIVE_FEED_NIGHTS,
  });

  console.log(`shows.json generatedAt: ${data.generatedAt ?? "(none)"}`);
  console.log(`Seed shows: ${shows.length} (${showFiles.length} files)`);
  console.log(`Sample / placeholder shows: ${seedValidation.sampleRows.length}`);
  console.log(`Andrew Schulz nights: ${showValidation.schulzCount} (min ${MIN_ACTIVE_FEED_NIGHTS})`);
  console.log(`Comedians on roster (${comedians.comedians.length}):`);
  for (const c of comedians.comedians) {
    const n = shows.filter((s) => s.comedianId === c.id).length;
    console.log(`  - ${c.name}: ${n}`);
  }

  if (!showValidation.ok || !seedValidation.ok) {
    console.error("\nValidation failed.");
    for (const error of showValidation.errors) {
      console.error(`  - ${error}`);
    }
    for (const feed of seedValidation.belowFloorFeeds) {
      if (feed.comedianId === "andrew-schulz" && feed.count === 0) continue;
      console.error(
        `  - Active feed below minimum nights for ${feed.comedianId}: found ${feed.count}, minimum ${feed.min}`,
      );
    }
    if (seedValidation.sampleRows.length) {
      console.error(`  - Sample / placeholder rows: ${seedValidation.sampleRows.join(", ")}`);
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
