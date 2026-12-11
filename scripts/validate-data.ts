import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { coordsForShow } from "../src/lib/geo";
import { SEED_COMEDIANS, SEED_SHOWS } from "../src/lib/seedData";
import { KEY, LEGACY_KEYS } from "../src/lib/storage";
import type { Comedian, Show } from "../src/types";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export type ValidateOptions = {
  dataDir: string;
  seedDataPath: string;
  comedians: Comedian[];
  shows: Show[];
  storageKey: string;
  legacyKeys: readonly string[];
  resolveCoords?: (show: Show) => { lat: number; lng: number } | null;
};

export function validateSeedData(options: ValidateOptions): string[] {
  const {
    dataDir,
    seedDataPath,
    comedians,
    shows,
    storageKey,
    legacyKeys,
    resolveCoords = coordsForShow,
  } = options;
  const errors: string[] = [];

  // 1. Validate that every data/shows.json and data/*-shows.json file is imported into SEED_SHOWS.
  const seedDataSource = readFileSync(seedDataPath, "utf8");
  const showFiles = readdirSync(dataDir)
    .filter((name) => name === "shows.json" || name.endsWith("-shows.json"))
    .sort((a, b) => a.localeCompare(b));

  const seedShowIds = new Set(shows.map((show) => show.id));

  for (const fileName of showFiles) {
    const importRe = new RegExp(
      `from\\s+["']\\.\\.\\/\\.\\.\\/data\\/${escapeRegExp(fileName)}["']`,
    );
    if (!importRe.test(seedDataSource)) {
      errors.push(
        `Seed file data/${fileName} is not imported in src/lib/seedData.ts`,
      );
    }

    const filePath = join(dataDir, fileName);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(filePath, "utf8"));
    } catch (err) {
      errors.push(
        `Seed file data/${fileName} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }

    const fileShows =
      parsed && typeof parsed === "object" && "shows" in parsed
        ? (parsed as { shows?: unknown }).shows
        : undefined;

    if (!Array.isArray(fileShows)) {
      errors.push(`Seed file data/${fileName} is missing a "shows" array`);
      continue;
    }

    const missingIds: string[] = [];
    for (const row of fileShows) {
      const id =
        row && typeof row === "object" && "id" in row
          ? (row as { id?: unknown }).id
          : undefined;
      if (typeof id === "string" && !seedShowIds.has(id)) {
        missingIds.push(id);
      }
    }
    if (missingIds.length > 0) {
      const preview = missingIds.slice(0, 5).join(", ");
      const suffix = missingIds.length > 5 ? ` (+${missingIds.length - 5} more)` : "";
      errors.push(
        `Seed file data/${fileName} contains ${missingIds.length} show(s) missing from SEED_SHOWS: ${preview}${suffix}`,
      );
    }
  }

  // 2. Validate every comedian in SEED_COMEDIANS has required non-empty fields and unique IDs.
  const comedianIds = new Set<string>();
  for (let i = 0; i < comedians.length; i++) {
    const comedian = comedians[i];
    const label = isNonEmptyString(comedian?.id) ? comedian.id : `SEED_COMEDIANS[${i}]`;

    if (!isNonEmptyString(comedian?.id)) {
      errors.push(`Comedian ${label} is missing required non-empty field "id"`);
    } else if (comedianIds.has(comedian.id)) {
      errors.push(`Duplicate comedian ID "${comedian.id}" in SEED_COMEDIANS`);
    } else {
      comedianIds.add(comedian.id);
    }

    if (!isNonEmptyString(comedian?.name)) {
      errors.push(`Comedian ${label} is missing required non-empty field "name"`);
    }

    if (!isNonEmptyString(comedian?.color)) {
      errors.push(`Comedian ${label} is missing required non-empty field "color"`);
    }
  }

  // 3. Validate every show in SEED_SHOWS: required fields, YYYY-MM-DD date, unique IDs,
  //    valid comedianId, at most one listed row per comedian per calendar night, and map pin coverage.
  const seenShowIds = new Set<string>();
  const listedNights = new Map<string, string>();
  const requiredShowFields: (keyof Pick<Show, "id" | "comedianId" | "title" | "venue" | "city">)[] = [
    "id",
    "comedianId",
    "title",
    "venue",
    "city",
  ];

  for (let i = 0; i < shows.length; i++) {
    const show = shows[i];
    const label = isNonEmptyString(show?.id) ? show.id : `SEED_SHOWS[${i}]`;

    for (const field of requiredShowFields) {
      if (!isNonEmptyString(show?.[field])) {
        errors.push(`Show ${label} is missing required non-empty field "${field}"`);
      }
    }

    if (!isValidIsoDate(show?.date)) {
      errors.push(
        `Show ${label} has invalid date "${String(show?.date)}" (expected YYYY-MM-DD)`,
      );
    }

    if (isNonEmptyString(show?.id)) {
      if (seenShowIds.has(show.id)) {
        errors.push(`Duplicate show ID "${show.id}" in SEED_SHOWS`);
      } else {
        seenShowIds.add(show.id);
      }
    }

    if (isNonEmptyString(show?.comedianId) && !comedianIds.has(show.comedianId)) {
      errors.push(
        `Show ${label} references unknown comedianId "${show.comedianId}"`,
      );
    }

    if (
      show?.source === "listed" &&
      isNonEmptyString(show?.comedianId) &&
      isValidIsoDate(show?.date)
    ) {
      const nightKey = `${show.comedianId}|${show.date}`;
      const existingId = listedNights.get(nightKey);
      if (existingId) {
        errors.push(
          `Multiple listed shows for comedian "${show.comedianId}" on ${show.date}: "${existingId}" and "${label}"`,
        );
      } else {
        listedNights.set(nightKey, label);
      }
    }

    if (isNonEmptyString(show?.city)) {
      const coords = resolveCoords(show);
      if (
        !coords ||
        typeof coords.lat !== "number" ||
        typeof coords.lng !== "number" ||
        !Number.isFinite(coords.lat) ||
        !Number.isFinite(coords.lng)
      ) {
        const location = [show.city, show.region].filter(Boolean).join(", ");
        errors.push(
          `Show ${label} has no map pin coordinates (coordsForShow returned null/non-finite for "${location}")`,
        );
      }
    }
  }

  // 4. Validate storage KEY is non-empty and does not appear in LEGACY_KEYS.
  if (!isNonEmptyString(storageKey)) {
    errors.push(`Storage KEY in src/lib/storage.ts must be a non-empty string`);
  } else if (legacyKeys.includes(storageKey)) {
    errors.push(
      `Storage KEY "${storageKey}" must not appear in LEGACY_KEYS in src/lib/storage.ts`,
    );
  }

  return errors;
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const errors = validateSeedData({
    dataDir: join(root, "data"),
    seedDataPath: join(root, "src", "lib", "seedData.ts"),
    comedians: SEED_COMEDIANS,
    shows: SEED_SHOWS,
    storageKey: KEY,
    legacyKeys: LEGACY_KEYS,
  });

  if (errors.length > 0) {
    console.error(`Seed data validation failed with ${errors.length} error(s):`);
    for (const error of errors) {
      console.error(`  - ${error}`);
    }
    process.exit(1);
  }

  console.log(
    `Seed data valid: ${SEED_COMEDIANS.length} comedians, ${SEED_SHOWS.length} shows, storage key "${KEY}".`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main();
}
