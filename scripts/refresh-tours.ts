/**
 * Modular in-repo tour adapter registry.
 *
 * Reads `data/tour-sources.json`, fetches configured official APIs and static
 * HTML pages using pure Node HTTP (no headless browser), merges verified nights
 * into the seed JSON files while preserving stable IDs, start times, and notes,
 * validates all seed files structurally, and prints a per-comedian status report.
 *
 * Usage:
 *   npm run refresh-tours
 *   npm run refresh-tours -- --dry-run
 *   npm run refresh-tours -- --comedian morgan-jay
 *   npm run refresh-tours -- --report-file /tmp/refresh-report.md --summary-json /tmp/refresh-summary.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Comedian, Show } from "../src/types.ts";
import { parseLayloDrop } from "../src/lib/parseLaylo.ts";
import { parseSeatedTour } from "../src/lib/parseSeated.ts";
import { parseVenueNights } from "../src/lib/parseVenueHtml.ts";
import { extractTourHtml } from "../src/lib/parseHtmlSources.ts";
import { safeHttpUrl } from "../src/lib/safeUrl.ts";
import {
  collapseByNight,
  lookupSeatgeek,
  lookupTicketmaster,
  seatgeekClientId,
  ticketmasterKey,
} from "../src/lib/lookupShows.ts";
import {
  TOUR_SOURCES,
  type ComedianTourSource,
  type HtmlSourceEntry,
  type LayloSourceEntry,
  type ManualSourceEntry,
  type SeatGeekSourceEntry,
  type SeatedSourceEntry,
  type TicketmasterSourceEntry,
  type TourSourceEntry,
  type VenuePagesSourceEntry,
} from "../src/lib/tourSources.ts";
import {
  buildSeedShowId,
  diffComedianShows,
  formatRefreshMarkdown,
  mergeComedianShows,
  validateSeedShows,
  type ComedianRunReport,
  type MergeMode,
  type RefreshReportSummary,
} from "../src/lib/tourMerge.ts";
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  validateSeedData,
} from "../src/lib/seedValidation.ts";

type ShowsFile = {
  generatedAt?: string;
  sourceNotes?: string;
  shows: Show[];
};

type AdapterOutcome = {
  mode: MergeMode;
  shows: Show[];
  skippedSources: string[];
  skippedAmbiguous: string[];
  manualSources: { url: string; reason: string }[];
  errors: string[];
  label: string;
};

type AdapterContext = {
  comedian: Comedian;
  entry: ComedianTourSource;
};

type AdapterFn<T extends TourSourceEntry> = (
  source: T,
  ctx: AdapterContext,
) => Promise<AdapterOutcome>;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const comediansPath = resolve(root, "data/comedians.json");

const USER_AGENT =
  "comedian-tracker/1.0 (tour refresh; +https://github.com/naghdy/comedian-tracker)";

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;

function positiveIntEnv(name: string, fallback: number) {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
}

const FETCH_TIMEOUT_MS = positiveIntEnv("REFRESH_TIMEOUT_MS", DEFAULT_FETCH_TIMEOUT_MS);
const MIN_ACTIVE_FEED_NIGHTS = positiveIntEnv("REFRESH_MIN_NIGHTS", 1);

async function fetchText(url: string, accept = "text/html"): Promise<string> {
  return fetchTextWithTimeout(url, {
    headers: {
      Accept: accept,
      "User-Agent": USER_AGENT,
    },
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBytes: MAX_HTML_BYTES,
  });
}

async function fetchJson(url: string): Promise<unknown> {
  return fetchJsonWithTimeout(url, {
    headers: {
      Accept: "application/vnd.api+json, application/json",
      "User-Agent": USER_AGENT,
    },
    timeoutMs: FETCH_TIMEOUT_MS,
    maxBytes: MAX_JSON_BYTES,
  });
}

const layloAdapter: AdapterFn<LayloSourceEntry> = async (source, ctx) => {
  const mode: MergeMode = source.mode ?? "replace";
  try {
    const json = await fetchJson(source.url);
    const nights = parseLayloDrop(json);
    const shows: Show[] = nights.map((night) => ({
      id: buildSeedShowId(ctx.entry.idPrefix, night.date, night.city),
      comedianId: ctx.entry.comedianId,
      title: source.name,
      venue: night.venue,
      city: night.city,
      region: night.region,
      country: night.country,
      date: night.date,
      ticketUrl: safeHttpUrl(night.ticketUrl),
      source: "listed",
    }));
    return {
      mode,
      shows,
      skippedSources: [],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [],
      label: `laylo (${shows.length} nights)`,
    };
  } catch (error) {
    return {
      mode,
      shows: [],
      skippedSources: [],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [`Laylo ${source.url}: ${error instanceof Error ? error.message : "fetch failed"}`],
      label: "laylo (error)",
    };
  }
};

const seatedAdapter: AdapterFn<SeatedSourceEntry> = async (source, ctx) => {
  const mode: MergeMode = source.mode ?? "merge";
  try {
    const json = await fetchJson(source.url);
    const { nights, skipped } = parseSeatedTour(json, {
      title: source.title,
      titleByYear: source.titleByYear,
      timezoneOffsets: source.timezoneOffsets,
      cityOverrides: source.cityOverrides,
    });
    const shows: Show[] = nights.map((night) => ({
      id: buildSeedShowId(ctx.entry.idPrefix, night.date, night.city),
      comedianId: ctx.entry.comedianId,
      title: night.title,
      venue: night.venue,
      city: night.city,
      region: night.region,
      country: night.country,
      date: night.date,
      time: night.time,
      ticketUrl: safeHttpUrl(night.ticketUrl),
      source: "listed",
    }));
    return {
      mode,
      shows,
      skippedSources: [],
      skippedAmbiguous: skipped,
      manualSources: [],
      errors: [],
      label: `seated (${shows.length} nights)`,
    };
  } catch (error) {
    return {
      mode,
      shows: [],
      skippedSources: [],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [`Seated ${source.url}: ${error instanceof Error ? error.message : "fetch failed"}`],
      label: "seated (error)",
    };
  }
};

const ticketmasterAdapter: AdapterFn<TicketmasterSourceEntry> = async (source, ctx) => {
  const mode: MergeMode = source.mode ?? "merge";
  if (!ticketmasterKey()) {
    return {
      mode,
      shows: [],
      skippedSources: ["Ticketmaster skipped (VITE_TICKETMASTER_API_KEY not set)"],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [],
      label: "ticketmaster (no key)",
    };
  }
  try {
    const found = await lookupTicketmaster({
      comedianId: ctx.entry.comedianId,
      name: source.keyword || ctx.comedian.name,
      aliases: source.aliases ?? ctx.comedian.aliases,
      attractionId: source.attractionId,
    });
    const collapsed = collapseByNight(found).map((show): Show => ({
      ...show,
      id: buildSeedShowId(ctx.entry.idPrefix, show.date, show.city),
      source: "listed",
    }));
    return {
      mode,
      shows: collapsed,
      skippedSources: [],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [],
      label: `ticketmaster (${collapsed.length} nights)`,
    };
  } catch (error) {
    return {
      mode,
      shows: [],
      skippedSources: [],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [`Ticketmaster: ${error instanceof Error ? error.message : "fetch failed"}`],
      label: "ticketmaster (error)",
    };
  }
};

const seatgeekAdapter: AdapterFn<SeatGeekSourceEntry> = async (source, ctx) => {
  const mode: MergeMode = source.mode ?? "merge";
  if (!seatgeekClientId()) {
    return {
      mode,
      shows: [],
      skippedSources: ["SeatGeek skipped (VITE_SEATGEEK_CLIENT_ID not set)"],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [],
      label: "seatgeek (no key)",
    };
  }
  try {
    const found = await lookupSeatgeek({
      comedianId: ctx.entry.comedianId,
      name: source.query || ctx.comedian.name,
      aliases: source.aliases ?? ctx.comedian.aliases,
    });
    const collapsed = collapseByNight(found).map((show): Show => ({
      ...show,
      id: buildSeedShowId(ctx.entry.idPrefix, show.date, show.city),
      source: "listed",
    }));
    return {
      mode,
      shows: collapsed,
      skippedSources: [],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [],
      label: `seatgeek (${collapsed.length} nights)`,
    };
  } catch (error) {
    return {
      mode,
      shows: [],
      skippedSources: [],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [`SeatGeek: ${error instanceof Error ? error.message : "fetch failed"}`],
      label: "seatgeek (error)",
    };
  }
};

const htmlAdapter: AdapterFn<HtmlSourceEntry> = async (source, ctx) => {
  const mode: MergeMode = source.mode ?? "merge";
  try {
    const html = await fetchText(source.url);
    const extracted = extractTourHtml(source.extractor, html, {
      title: source.title,
      country: source.country,
      requiresExplicitYear: source.requiresExplicitYear,
    });
    const shows: Show[] = extracted.nights.map((night) => ({
      id: buildSeedShowId(ctx.entry.idPrefix, night.date, night.city),
      comedianId: ctx.entry.comedianId,
      title: night.title || source.title,
      venue: night.venue,
      city: night.city,
      region: night.region,
      country: night.country,
      date: night.date,
      time: night.time,
      ticketUrl: safeHttpUrl(night.ticketUrl || source.url),
      source: "listed",
    }));
    return {
      mode,
      shows,
      skippedSources: [],
      skippedAmbiguous: extracted.skippedAmbiguous,
      manualSources: [],
      errors: [],
      label: `html:${source.extractor} (${shows.length} nights${extracted.skippedAmbiguous.length ? `, ${extracted.skippedAmbiguous.length} ambiguous skipped` : ""})`,
    };
  } catch (error) {
    return {
      mode,
      shows: [],
      skippedSources: [],
      skippedAmbiguous: [],
      manualSources: [],
      errors: [`HTML ${source.url}: ${error instanceof Error ? error.message : "fetch failed"}`],
      label: `html:${source.extractor} (error)`,
    };
  }
};

function htmlMentionsComedian(html: string, comedian: Comedian): boolean {
  const hay = html.toLowerCase();
  const names = [comedian.name, ...(comedian.aliases ?? [])]
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  return names.some((name) => hay.includes(name));
}

const venuePagesAdapter: AdapterFn<VenuePagesSourceEntry> = async (source, ctx) => {
  const mode: MergeMode = source.mode ?? "merge";
  const shows: Show[] = [];
  const errors: string[] = [];
  const skippedSources: string[] = [];

  for (const page of source.pages) {
    try {
      const html = await fetchText(page.url);
      if (!htmlMentionsComedian(html, ctx.comedian)) {
        skippedSources.push(
          `Venue page ${page.url} no longer lists ${ctx.comedian.name} (possibly redirected/expired)`,
        );
        continue;
      }
      const nights = parseVenueNights(html);
      if (!nights.length) {
        skippedSources.push(`No dates parsed from venue page ${page.url}`);
        continue;
      }
      for (const night of nights) {
        const city = night.city || page.city;
        const venue = night.venue || page.venue;
        shows.push({
          id: buildSeedShowId(ctx.entry.idPrefix, night.date, city),
          comedianId: ctx.entry.comedianId,
          title: page.title,
          venue,
          city,
          region: night.region || page.region,
          country: page.country,
          date: night.date,
          time: night.time,
          ticketUrl: safeHttpUrl(page.url),
          source: "listed",
        });
      }
    } catch (error) {
      errors.push(
        `Venue page ${page.url}: ${error instanceof Error ? error.message : "fetch failed"}`,
      );
    }
  }

  return {
    mode,
    shows,
    skippedSources,
    skippedAmbiguous: [],
    manualSources: [],
    errors,
    label: `venue-pages (${shows.length} nights from ${source.pages.length} pages)`,
  };
};

const manualAdapter: AdapterFn<ManualSourceEntry> = async (source) => ({
  mode: "merge",
  shows: [],
  skippedSources: [],
  skippedAmbiguous: [],
  manualSources: [{ url: source.url, reason: source.reason }],
  errors: [],
  label: "manual (skipped)",
});

async function runSourceAdapter(
  source: TourSourceEntry,
  ctx: AdapterContext,
): Promise<AdapterOutcome> {
  switch (source.type) {
    case "laylo":
      return layloAdapter(source, ctx);
    case "seated":
      return seatedAdapter(source, ctx);
    case "ticketmaster":
      return ticketmasterAdapter(source, ctx);
    case "seatgeek":
      return seatgeekAdapter(source, ctx);
    case "html":
      return htmlAdapter(source, ctx);
    case "venue-pages":
      return venuePagesAdapter(source, ctx);
    case "manual":
      return manualAdapter(source, ctx);
  }
}

function parseCliArgs(argv: string[]) {
  let dryRun = false;
  let onlyComedian = "";
  let reportFile = "";
  let summaryJson = "";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--comedian" && argv[i + 1]) {
      onlyComedian = argv[++i];
    } else if (arg === "--report-file" && argv[i + 1]) {
      reportFile = argv[++i];
    } else if (arg === "--summary-json" && argv[i + 1]) {
      summaryJson = argv[++i];
    }
  }

  return { dryRun, onlyComedian, reportFile, summaryJson };
}

function replaceComedianRowsInFile(
  fileShows: Show[],
  comedianId: string,
  nextRows: Show[],
): Show[] {
  const firstIndex = fileShows.findIndex((s) => s.comedianId === comedianId);
  const others = fileShows.filter((s) => s.comedianId !== comedianId);
  const insertAt = firstIndex === -1 ? others.length : firstIndex;
  return [...others.slice(0, insertAt), ...nextRows, ...others.slice(insertAt)];
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const comediansFile = JSON.parse(readFileSync(comediansPath, "utf8")) as {
    comedians: Comedian[];
  };
  const comediansById = new Map(comediansFile.comedians.map((c) => [c.id, c]));

  const manifestEntries = args.onlyComedian
    ? TOUR_SOURCES.comedians.filter((c) => c.comedianId === args.onlyComedian)
    : TOUR_SOURCES.comedians;

  if (args.onlyComedian && manifestEntries.length === 0) {
    console.error(`Unknown comedianId "${args.onlyComedian}" in data/tour-sources.json`);
    process.exit(1);
  }

  // Load all distinct seed files referenced by the manifest so validation covers the full seed.
  const allSeedFiles = [...new Set(TOUR_SOURCES.comedians.map((c) => c.seedFile))];
  const fileCache = new Map<string, ShowsFile>();
  for (const relPath of allSeedFiles) {
    const absPath = resolve(root, relPath);
    fileCache.set(relPath, JSON.parse(readFileSync(absPath, "utf8")) as ShowsFile);
  }

  const today = new Date().toISOString().slice(0, 10);
  const changedFiles = new Set<string>();
  const reports: ComedianRunReport[] = [];

  console.log("Comedian Tracker — modular tour refresh");
  console.log("=======================================");
  if (args.dryRun) console.log("(dry-run mode: no seed files will be written)");

  for (const entry of manifestEntries) {
    const comedian = comediansById.get(entry.comedianId);
    if (!comedian) {
      console.error(`Manifest entry "${entry.comedianId}" is missing from data/comedians.json`);
      process.exit(1);
    }

    const seedFileData = fileCache.get(entry.seedFile)!;
    const beforeRows = seedFileData.shows.filter((s) => s.comedianId === entry.comedianId);
    let workingRows = [...beforeRows];

    const sourcesChecked: string[] = [];
    const manualSources: { url: string; reason: string }[] = [];
    const skippedSources: string[] = [];
    const skippedAmbiguous: string[] = [];
    const errors: string[] = [];

    for (const source of entry.sources) {
      const outcome = await runSourceAdapter(source, { comedian, entry });
      sourcesChecked.push(outcome.label);
      manualSources.push(...outcome.manualSources);
      skippedSources.push(...outcome.skippedSources);
      skippedAmbiguous.push(...outcome.skippedAmbiguous);
      errors.push(...outcome.errors);

      if (outcome.mode === "replace" && outcome.shows.length < MIN_ACTIVE_FEED_NIGHTS) {
        if (outcome.shows.length > 0) {
          skippedSources.push(
            `Skipped replace for ${comedian.name}: feed returned ${outcome.shows.length} night(s), below minimum ${MIN_ACTIVE_FEED_NIGHTS}`,
          );
        }
        continue;
      }

      if (outcome.shows.length > 0) {
        workingRows = mergeComedianShows(workingRows, outcome.shows, {
          mode: outcome.mode,
          idPrefix: entry.idPrefix,
          comedianName: comedian.name,
        });
      }
    }

    const diff = diffComedianShows(entry.comedianId, beforeRows, workingRows);
    const hasChanges =
      diff.added.length > 0 || diff.removed.length > 0 || diff.updated.length > 0;

    if (hasChanges) {
      seedFileData.shows = replaceComedianRowsInFile(
        seedFileData.shows,
        entry.comedianId,
        workingRows,
      );
      seedFileData.generatedAt = today;
      changedFiles.add(entry.seedFile);
    }

    reports.push({
      comedianId: entry.comedianId,
      comedianName: comedian.name,
      seedFile: entry.seedFile,
      beforeCount: beforeRows.length,
      afterCount: workingRows.length,
      sourcesChecked,
      manualSources,
      skippedSources,
      skippedAmbiguous,
      errors,
      diff,
    });

    const delta = hasChanges
      ? ` (+${diff.added.length} / -${diff.removed.length} / ~${diff.updated.length})`
      : " (no change)";
    console.log(
      `  ${comedian.name}: ${beforeRows.length} -> ${workingRows.length}${delta} [${sourcesChecked.join(", ")}]`,
    );
  }

  // Structural validation across ALL seed shows in all seed files.
  const allShows: Show[] = [];
  for (const relPath of allSeedFiles) {
    allShows.push(...fileCache.get(relPath)!.shows);
  }
  const validation = validateSeedShows(allShows, comediansFile.comedians);
  const activeFeedComedianIds = TOUR_SOURCES.comedians
    .filter((entry) => entry.sources.some((s) => s.type === "laylo" || (s.type === "seated" && s.mode === "replace")))
    .map((entry) => entry.comedianId);
  const seedValidation = validateSeedData({
    comedians: comediansFile.comedians,
    shows: allShows,
    activeFeedComedianIds,
    minActiveFeedNights: MIN_ACTIVE_FEED_NIGHTS,
  });
  for (const feed of seedValidation.belowFloorFeeds) {
    validation.errors.push(
      `Active feed below minimum nights for ${feed.comedianId}: found ${feed.count}, minimum ${feed.min}`,
    );
  }

  const hasFetchErrors = reports.some((r) => r.errors.length > 0);
  const requiresCuratorReview =
    validation.missingCityPins.length > 0 || hasFetchErrors;

  const summary: RefreshReportSummary = {
    generatedAt: today,
    comedians: reports,
    validation,
    changedFiles: [...changedFiles].sort(),
    requiresCuratorReview,
  };

  const markdown = formatRefreshMarkdown(summary);
  if (args.reportFile) {
    writeFileSync(resolve(root, args.reportFile), markdown, "utf8");
  }
  if (args.summaryJson) {
    writeFileSync(
      resolve(root, args.summaryJson),
      `${JSON.stringify(summary, null, 2)}\n`,
      "utf8",
    );
  }

  console.log(`\nTotal seed shows across ${allSeedFiles.length} files: ${allShows.length}`);
  console.log(`Changed files: ${summary.changedFiles.length ? summary.changedFiles.join(", ") : "none"}`);
  console.log(`Missing city pins: ${validation.missingCityPins.length}`);

  if (validation.errors.length > 0 || !seedValidation.ok) {
    console.error("\nStructural validation failed:");
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    if (seedValidation.sampleRows.length) {
      console.error(`  - Sample / placeholder rows: ${seedValidation.sampleRows.join(", ")}`);
    }
    process.exit(1);
  }

  if (!args.dryRun && changedFiles.size > 0) {
    for (const relPath of changedFiles) {
      const absPath = resolve(root, relPath);
      writeFileSync(absPath, `${JSON.stringify(fileCache.get(relPath), null, 2)}\n`, "utf8");
    }
    console.log(`Wrote ${changedFiles.size} updated seed file(s).`);
  }

  console.log("Validation OK.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
