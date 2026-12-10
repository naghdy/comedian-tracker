import type { CityCoord, Show } from "../types";

export type ShowsSeedFile = {
  generatedAt?: string;
  sourceNotes?: string;
  shows: Show[];
  [key: string]: unknown;
};

export const REQUIRED_SHOW_FIELDS = [
  "id",
  "comedianId",
  "title",
  "venue",
  "city",
  "date",
] as const;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates that a show entry contains all required non-empty string fields
 * (`id`, `comedianId`, `title`, `venue`, `city`, `date`) and a YYYY-MM-DD date.
 */
export function validateShow(show: unknown, index?: number): string[] {
  const prefix = index === undefined ? "Show" : `Show[${index}]`;
  if (!isRecord(show)) {
    return [`${prefix}: expected an object`];
  }

  const label =
    typeof show.id === "string" && show.id.trim()
      ? `${prefix} (${show.id})`
      : prefix;
  const errors: string[] = [];

  for (const field of REQUIRED_SHOW_FIELDS) {
    const value = show[field];
    if (typeof value !== "string" || value.trim().length === 0) {
      errors.push(`${label}: missing or empty required field "${field}"`);
    }
  }

  if (typeof show.date === "string" && show.date.trim().length > 0 && !ISO_DATE_RE.test(show.date)) {
    errors.push(`${label}: invalid date "${show.date}" (expected YYYY-MM-DD)`);
  }

  return errors;
}

/**
 * Validates a shows seed file envelope (`{ shows: Show[] }`), every show row,
 * and ensures show IDs are unique within the file.
 */
export function validateShowsFile(data: unknown): string[] {
  if (!isRecord(data)) {
    return ["Expected a JSON object with a \"shows\" array"];
  }
  if (!Array.isArray(data.shows)) {
    return ["Missing or non-array \"shows\" property"];
  }

  const errors: string[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < data.shows.length; i += 1) {
    const row = data.shows[i];
    errors.push(...validateShow(row, i));
    if (isRecord(row) && typeof row.id === "string" && row.id.trim().length > 0) {
      if (seenIds.has(row.id)) {
        errors.push(`Show[${i}] (${row.id}): duplicate id`);
      } else {
        seenIds.add(row.id);
      }
    }
  }

  return errors;
}

/**
 * Returns a new array of shows sorted by `date` ascending, breaking ties by `id`.
 * Never mutates or rewrites existing show IDs or optional fields.
 */
export function sortShows(shows: readonly Show[]): Show[] {
  return [...shows].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
}

/**
 * Validates and formats a shows seed file into canonical 2-space JSON with a
 * trailing newline, preserving top-level metadata and all optional show fields.
 */
export function formatShowsFile(data: ShowsSeedFile): string {
  const errors = validateShowsFile(data);
  if (errors.length > 0) {
    throw new Error(`Invalid shows seed file:\n- ${errors.join("\n- ")}`);
  }

  const formatted: ShowsSeedFile = {
    ...data,
    shows: sortShows(data.shows),
  };

  return `${JSON.stringify(formatted, null, 2)}\n`;
}

/**
 * Validates a single city coordinate entry.
 */
export function validateCity(city: unknown, index?: number): string[] {
  const prefix = index === undefined ? "City" : `City[${index}]`;
  if (!isRecord(city)) {
    return [`${prefix}: expected an object`];
  }

  const label =
    typeof city.city === "string" && city.city.trim()
      ? `${prefix} (${city.city})`
      : prefix;
  const errors: string[] = [];

  if (typeof city.city !== "string" || city.city.trim().length === 0) {
    errors.push(`${label}: missing or empty required field "city"`);
  }
  if (typeof city.lat !== "number" || !Number.isFinite(city.lat)) {
    errors.push(`${label}: "lat" must be a finite number`);
  }
  if (typeof city.lng !== "number" || !Number.isFinite(city.lng)) {
    errors.push(`${label}: "lng" must be a finite number`);
  }
  if (
    city.aliases !== undefined &&
    (!Array.isArray(city.aliases) ||
      city.aliases.some((alias) => typeof alias !== "string"))
  ) {
    errors.push(`${label}: "aliases" must be an array of strings`);
  }

  return errors;
}

/**
 * Validates a `cities.json` array.
 */
export function validateCities(data: unknown): string[] {
  if (!Array.isArray(data)) {
    return ["Expected a JSON array of cities"];
  }

  const errors: string[] = [];
  for (let i = 0; i < data.length; i += 1) {
    errors.push(...validateCity(data[i], i));
  }
  return errors;
}

/**
 * Returns a new array of cities sorted alphabetically by `city`.
 */
export function sortCities(cities: readonly CityCoord[]): CityCoord[] {
  return [...cities].sort((a, b) => a.city.localeCompare(b.city));
}

/**
 * Validates and formats `data/cities.json` with one compact JSON object per line
 * to preserve its diff-friendly layout.
 */
export function formatCitiesFile(cities: readonly CityCoord[]): string {
  const errors = validateCities(cities);
  if (errors.length > 0) {
    throw new Error(`Invalid cities file:\n- ${errors.join("\n- ")}`);
  }

  const sorted = sortCities(cities);
  if (sorted.length === 0) {
    return "[]\n";
  }

  const body = sorted.map((city) => `  ${JSON.stringify(city)}`).join(",\n");
  return `[\n${body}\n]\n`;
}
