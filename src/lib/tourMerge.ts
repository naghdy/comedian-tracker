import type { Comedian, Show } from "../types";
import { coordsForShow } from "./geo";
import { slugify } from "./filters";

export type MergeMode = "replace" | "merge";

export type ComedianDiff = {
  comedianId: string;
  added: Show[];
  removed: Show[];
  updated: { before: Show; after: Show }[];
};

export type ValidationResult = {
  errors: string[];
  missingCityPins: { id: string; comedianId: string; city: string; region?: string }[];
};

export type ComedianRunReport = {
  comedianId: string;
  comedianName: string;
  seedFile: string;
  beforeCount: number;
  afterCount: number;
  sourcesChecked: string[];
  manualSources: { url: string; reason: string }[];
  skippedSources: string[];
  skippedAmbiguous: string[];
  errors: string[];
  diff: ComedianDiff;
};

export type RefreshReportSummary = {
  generatedAt: string;
  comedians: ComedianRunReport[];
  validation: ValidationResult;
  changedFiles: string[];
  requiresCuratorReview: boolean;
};

export function isValidCalendarDate(date: string): boolean {
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function buildSeedShowId(prefix: string, date: string, city: string): string {
  return `${prefix}-${date}-${slugify(city) || "city"}`;
}

/**
 * Collapse multiple showtimes on the same (comedianId, date) calendar night into one row,
 * keeping the earliest `time` (or the row with a `ticketUrl` when times tie).
 */
export function collapseNightsForComedian(shows: Show[]): Show[] {
  const byNight = new Map<string, Show>();
  for (const show of shows) {
    const key = `${show.comedianId}|${show.date}`;
    const prev = byNight.get(key);
    if (!prev) {
      byNight.set(key, show);
      continue;
    }
    const prevTime = prev.time ?? "99:99";
    const nextTime = show.time ?? "99:99";
    if (nextTime < prevTime) {
      byNight.set(key, show);
    } else if (nextTime === prevTime && !prev.ticketUrl && show.ticketUrl) {
      byNight.set(key, show);
    }
  }
  return [...byNight.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
}

function isGenericTitle(title: string, comedianName?: string): boolean {
  if (!comedianName) return false;
  return title.trim().toLowerCase() === comedianName.trim().toLowerCase();
}

function buildCanonicalShow(fields: {
  id: string;
  comedianId: string;
  title: string;
  venue: string;
  city: string;
  region?: string;
  country?: string;
  date: string;
  time?: string;
  ticketUrl?: string;
  notes?: string;
}): Show {
  const show: Show = {
    id: fields.id,
    comedianId: fields.comedianId,
    title: fields.title,
    venue: fields.venue,
    city: fields.city,
    ...(fields.region ? { region: fields.region } : {}),
    ...(fields.country ? { country: fields.country } : {}),
    date: fields.date,
    ...(fields.time ? { time: fields.time } : {}),
    ...(fields.ticketUrl ? { ticketUrl: fields.ticketUrl } : {}),
    ...(fields.notes ? { notes: fields.notes } : {}),
    source: "listed",
  };
  return show;
}

/**
 * Merge a single incoming night onto an existing seed night for the same (comedianId, date).
 * Preserves stable existing IDs (including hand-written legacy IDs), existing start times
 * when incoming omits a time, existing curator notes, and specific tour titles.
 */
function mergeMatchingNight(
  existing: Show,
  incoming: Show,
  comedianName?: string,
): Show {
  return buildCanonicalShow({
    id: existing.id,
    comedianId: existing.comedianId,
    title:
      incoming.title && !isGenericTitle(incoming.title, comedianName)
        ? incoming.title
        : existing.title || incoming.title,
    venue: incoming.venue || existing.venue,
    city: incoming.city || existing.city,
    region: incoming.region || existing.region,
    country: incoming.country || existing.country,
    date: existing.date,
    time: incoming.time || existing.time,
    ticketUrl: incoming.ticketUrl || existing.ticketUrl,
    notes: incoming.notes || existing.notes,
  });
}

/**
 * Normalize a new incoming Show into the committed seed format (no `sample`, `source: "listed"`,
 * no extraneous undefined keys).
 */
function normalizeNewSeedShow(incoming: Show, idPrefix: string): Show {
  return buildCanonicalShow({
    id: incoming.id || buildSeedShowId(idPrefix, incoming.date, incoming.city),
    comedianId: incoming.comedianId,
    title: incoming.title,
    venue: incoming.venue,
    city: incoming.city,
    region: incoming.region,
    country: incoming.country,
    date: incoming.date,
    time: incoming.time,
    ticketUrl: incoming.ticketUrl,
    notes: incoming.notes,
  });
}

/**
 * Merge incoming shows for one comedian into their existing seed rows.
 * - `mode: "merge"`: keeps all existing nights, enriches matching dates, adds new dates.
 * - `mode: "replace"`: replaces with incoming nights ONLY when `incoming.length > 0`,
 *   while preserving stable IDs, start times, and notes on matching dates.
 * Never prunes past nights solely by calendar date.
 */
export function mergeComedianShows(
  existing: Show[],
  incoming: Show[],
  options: {
    mode: MergeMode;
    idPrefix: string;
    comedianName?: string;
  },
): Show[] {
  const collapsedIncoming = collapseNightsForComedian(incoming);
  if (collapsedIncoming.length === 0) {
    return existing;
  }

  const existingByDate = new Map<string, Show>();
  for (const row of existing) {
    existingByDate.set(row.date, row);
  }

  if (options.mode === "replace") {
    const next: Show[] = [];
    for (const row of collapsedIncoming) {
      const prev = existingByDate.get(row.date);
      if (prev) {
        next.push(mergeMatchingNight(prev, row, options.comedianName));
      } else {
        next.push(normalizeNewSeedShow(row, options.idPrefix));
      }
    }
    return next.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  // mode === "merge"
  const resultByDate = new Map<string, Show>();
  for (const row of existing) {
    resultByDate.set(row.date, row);
  }
  for (const row of collapsedIncoming) {
    const prev = resultByDate.get(row.date);
    if (prev) {
      resultByDate.set(row.date, mergeMatchingNight(prev, row, options.comedianName));
    } else {
      resultByDate.set(row.date, normalizeNewSeedShow(row, options.idPrefix));
    }
  }
  return [...resultByDate.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
}

export function diffComedianShows(
  comedianId: string,
  before: Show[],
  after: Show[],
): ComedianDiff {
  const beforeByDate = new Map(before.map((s) => [s.date, s]));
  const afterByDate = new Map(after.map((s) => [s.date, s]));

  const added: Show[] = [];
  const removed: Show[] = [];
  const updated: { before: Show; after: Show }[] = [];

  for (const [date, show] of afterByDate) {
    const prev = beforeByDate.get(date);
    if (!prev) {
      added.push(show);
    } else if (JSON.stringify(prev) !== JSON.stringify(show)) {
      updated.push({ before: prev, after: show });
    }
  }
  for (const [date, show] of beforeByDate) {
    if (!afterByDate.has(date)) {
      removed.push(show);
    }
  }

  return {
    comedianId,
    added: added.sort((a, b) => a.date.localeCompare(b.date)),
    removed: removed.sort((a, b) => a.date.localeCompare(b.date)),
    updated: updated.sort((a, b) => a.after.date.localeCompare(b.after.date)),
  };
}

/**
 * Structural validation across all seed shows:
 * - Required fields: id, comedianId, title, venue, city, date
 * - Valid YYYY-MM-DD calendar date
 * - Unique id and unique (comedianId, date) pairs
 * - Valid comedianId in roster
 * - Zero sample rows
 * - City-pin check against data/cities.json via coordsForShow (reported as warnings)
 */
export function validateSeedShows(
  shows: Show[],
  comedians: Pick<Comedian, "id">[],
): ValidationResult {
  const errors: string[] = [];
  const missingCityPins: ValidationResult["missingCityPins"] = [];
  const validComedians = new Set(comedians.map((c) => c.id));
  const seenIds = new Set<string>();
  const seenComedianDates = new Set<string>();

  for (const show of shows) {
    const label = show.id || `${show.comedianId || "?"}@${show.date || "?"}`;

    if (!show.id || !show.comedianId || !show.title || !show.venue || !show.city || !show.date) {
      errors.push(`Incomplete required fields on show "${label}"`);
    }

    if (show.comedianId && !validComedians.has(show.comedianId)) {
      errors.push(`Unknown comedianId "${show.comedianId}" on show "${label}"`);
    }

    if (show.date && !isValidCalendarDate(show.date)) {
      errors.push(`Invalid YYYY-MM-DD date "${show.date}" on show "${label}"`);
    }

    if (show.sample || show.source === "sample") {
      errors.push(`Sample/placeholder show is not allowed in seed data: "${label}"`);
    }

    if (show.id) {
      if (seenIds.has(show.id)) {
        errors.push(`Duplicate show id "${show.id}"`);
      }
      seenIds.add(show.id);
    }

    if (show.comedianId && show.date) {
      const pair = `${show.comedianId}|${show.date}`;
      if (seenComedianDates.has(pair)) {
        errors.push(`Duplicate calendar night "${pair}" on show "${label}"`);
      }
      seenComedianDates.add(pair);
    }

    if (show.city && !coordsForShow(show)) {
      missingCityPins.push({
        id: show.id,
        comedianId: show.comedianId,
        city: show.city,
        region: show.region,
      });
    }
  }

  return { errors, missingCityPins };
}

export function formatRefreshMarkdown(summary: RefreshReportSummary): string {
  const lines: string[] = [];
  lines.push("# Weekly Tour Refresh Summary");
  lines.push("");
  lines.push(`- **Run date:** ${summary.generatedAt}`);
  lines.push(`- **Changed seed files:** ${summary.changedFiles.length ? summary.changedFiles.map((f) => `\`${f}\``).join(", ") : "None"}`);
  lines.push(`- **Curator review required:** ${summary.requiresCuratorReview ? "Yes (missing city pins or fetch errors detected — do not auto-merge)" : "No"}`);
  lines.push("");

  const totalAdded = summary.comedians.reduce((n, c) => n + c.diff.added.length, 0);
  const totalRemoved = summary.comedians.reduce((n, c) => n + c.diff.removed.length, 0);
  const totalUpdated = summary.comedians.reduce((n, c) => n + c.diff.updated.length, 0);

  lines.push("## Changes");
  lines.push("");
  lines.push(`- **Added nights:** ${totalAdded}`);
  lines.push(`- **Removed nights:** ${totalRemoved}`);
  lines.push(`- **Updated nights:** ${totalUpdated}`);
  lines.push("");

  for (const c of summary.comedians) {
    if (!c.diff.added.length && !c.diff.removed.length && !c.diff.updated.length) {
      continue;
    }
    lines.push(`### ${c.comedianName} (${c.beforeCount} → ${c.afterCount})`);
    for (const s of c.diff.added) {
      lines.push(`- **Added:** ${s.date} — ${s.city}${s.region ? `, ${s.region}` : ""} (${s.venue})${s.time ? ` at ${s.time}` : ""}`);
    }
    for (const s of c.diff.removed) {
      lines.push(`- **Removed:** ${s.date} — ${s.city}${s.region ? `, ${s.region}` : ""} (${s.venue})`);
    }
    for (const u of c.diff.updated) {
      lines.push(`- **Updated:** ${u.after.date} — ${u.after.city} (${u.after.venue})`);
    }
    lines.push("");
  }

  lines.push("## Missing City Pins");
  lines.push("");
  if (summary.validation.missingCityPins.length === 0) {
    lines.push("None — every seed show resolves to a city pin in `data/cities.json`.");
  } else {
    lines.push("Add these cities to `data/cities.json` before merging:");
    for (const pin of summary.validation.missingCityPins) {
      lines.push(`- \`${pin.id}\` (${pin.comedianId}): ${pin.city}${pin.region ? `, ${pin.region}` : ""}`);
    }
  }
  lines.push("");

  const skippedRows: string[] = [];
  for (const c of summary.comedians) {
    for (const m of c.manualSources) {
      skippedRows.push(`- **${c.comedianName}** (manual): ${m.url} — ${m.reason}`);
    }
    for (const s of c.skippedSources) {
      skippedRows.push(`- **${c.comedianName}** (skipped): ${s}`);
    }
    for (const a of c.skippedAmbiguous) {
      skippedRows.push(`- **${c.comedianName}** (ambiguous date skipped): ${a}`);
    }
  }

  lines.push("## Skipped & Manual Sources");
  lines.push("");
  if (skippedRows.length === 0) {
    lines.push("None.");
  } else {
    lines.push(...skippedRows);
  }
  lines.push("");

  const fetchErrors: string[] = [];
  for (const c of summary.comedians) {
    for (const err of c.errors) {
      fetchErrors.push(`- **${c.comedianName}:** ${err}`);
    }
  }
  if (fetchErrors.length > 0) {
    lines.push("## Adapter Fetch Errors");
    lines.push("");
    lines.push(...fetchErrors);
    lines.push("");
  }

  return `${lines.join("\n").trim()}\n`;
}
