import type { CityCoord, Show } from "../types";
import { coordsForShow } from "./geo";
import { DEFAULT_FETCH_TIMEOUT_MS, fetchJsonWithTimeout } from "./seedValidation";

export const DEFAULT_NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
export const DEFAULT_NOMINATIM_USER_AGENT =
  "comedian-tracker-geocoder/1.0 (https://github.com/naghdy/comedian-tracker)";
export const MIN_NOMINATIM_INTERVAL_MS = 1100;

export type PlaceQuery = {
  city: string;
  region?: string;
  country?: string;
};

export type UnmappedCityGroup = PlaceQuery & {
  key: string;
  query: string;
  showIds: string[];
};

export type NominatimCandidate = {
  displayName: string;
  lat: number;
  lng: number;
};

export type GeocodedCityMatch = {
  query: string;
  place: PlaceQuery;
  showIds: string[];
  entry: CityCoord;
  displayName: string;
  ambiguous: boolean;
  candidates: NominatimCandidate[];
};

export type GeocodeFailure = {
  query: string;
  place: PlaceQuery;
  showIds: string[];
  error: string;
};

export type GeocodeResult = {
  resolved: GeocodedCityMatch[];
  failed: GeocodeFailure[];
  updatedCities: CityCoord[];
};

export type GeocodeOptions = {
  endpoint?: string;
  userAgent?: string;
  minIntervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\./g, "");
}

export function roundCoord(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function cityEndsWithQualifier(city: string, qualifier: string): boolean {
  const c = norm(city);
  const q = norm(qualifier);
  return Boolean(q) && (c.endsWith(`, ${q}`) || c.endsWith(` ${q}`));
}

/**
 * Formats a Nominatim search query string from city, region, and country,
 * avoiding duplicate region suffixes when `city` already includes the region.
 */
export function formatNominatimQuery(place: PlaceQuery): string {
  const city = place.city.trim();
  const region = place.region?.trim();
  const country = place.country?.trim();
  const parts: string[] = [city];

  if (region && !cityEndsWithQualifier(city, region)) {
    parts.push(region);
  }
  if (country && !cityEndsWithQualifier(city, country) && norm(country) !== norm(region ?? "")) {
    parts.push(country);
  }

  return parts.filter(Boolean).join(", ");
}

export function placeQueryKey(place: PlaceQuery): string {
  return [
    norm(place.city),
    norm(place.region ?? ""),
    norm(place.country ?? ""),
  ].join("|");
}

/**
 * Returns every show that does not resolve to map coordinates via `coordsForShow`.
 */
export function findUnmappedShows(
  shows: readonly Show[],
  cities: readonly CityCoord[],
): Show[] {
  return shows.filter((show) => coordsForShow(show, cities) === null);
}

/**
 * Groups unmapped shows by normalized (city, region, country) so each unique
 * place is geocoded at most once per run.
 */
export function groupUnmappedShows(
  shows: readonly Show[],
  cities: readonly CityCoord[],
): UnmappedCityGroup[] {
  const unmapped = findUnmappedShows(shows, cities);
  const groups = new Map<string, UnmappedCityGroup>();

  for (const show of unmapped) {
    const place: PlaceQuery = {
      city: show.city.trim(),
      region: show.region?.trim() || undefined,
      country: show.country?.trim() || undefined,
    };
    const key = placeQueryKey(place);
    let group = groups.get(key);
    if (!group) {
      group = {
        ...place,
        key,
        query: formatNominatimQuery(place),
        showIds: [],
      };
      groups.set(key, group);
    }
    group.showIds.push(show.id);
  }

  return [...groups.values()];
}

function bareCityExists(
  cityName: string,
  existingCities: readonly CityCoord[],
): boolean {
  const target = norm(cityName);
  return existingCities.some((entry) => norm(entry.city) === target);
}

/**
 * Builds a `data/cities.json` entry with rounded coordinates, duplicate-city
 * disambiguation (qualifying `city` with `region` or `country` when a bare
 * city name already exists or collides within the same batch), and qualified
 * aliases.
 */
export function buildCityEntry(
  place: PlaceQuery,
  lat: number,
  lng: number,
  existingCities: readonly CityCoord[],
  hasBatchNameCollision = false,
): CityCoord {
  const rawCity = place.city.trim();
  const region = place.region?.trim();
  const country = place.country?.trim();
  const qualifier = region || country;

  const needsDisambiguation =
    Boolean(qualifier) &&
    !cityEndsWithQualifier(rawCity, qualifier ?? "") &&
    (bareCityExists(rawCity, existingCities) || hasBatchNameCollision);

  const city = needsDisambiguation ? `${rawCity}, ${qualifier}` : rawCity;
  const aliases: string[] = [];

  if (needsDisambiguation && qualifier) {
    // e.g. city: "Portland, ME" -> alias: "portland me" (matches existing cities.json style)
    aliases.push(`${norm(rawCity)} ${norm(qualifier)}`);
  } else if (region && !cityEndsWithQualifier(rawCity, region)) {
    aliases.push(`${norm(rawCity)}, ${norm(region)}`);
  } else if (country && !cityEndsWithQualifier(rawCity, country)) {
    aliases.push(`${norm(rawCity)}, ${norm(country)}`);
  }

  const dedupedAliases = [...new Set(aliases.filter((alias) => alias && alias !== norm(city)))];

  const entry: CityCoord = {
    city,
    lat: roundCoord(lat),
    lng: roundCoord(lng),
  };

  if (dedupedAliases.length > 0) {
    entry.aliases = dedupedAliases;
  }

  return entry;
}

function parseNominatimCandidates(payload: unknown): NominatimCandidate[] {
  if (!Array.isArray(payload)) {
    throw new Error("Unexpected Nominatim response: expected a JSON array");
  }

  const candidates: NominatimCandidate[] = [];
  for (const item of payload) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const lat = Number(record.lat);
    const lng = Number(record.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const displayName =
      typeof record.display_name === "string" && record.display_name.trim()
        ? record.display_name.trim()
        : `${roundCoord(lat)}, ${roundCoord(lng)}`;
    candidates.push({
      displayName,
      lat: roundCoord(lat),
      lng: roundCoord(lng),
    });
  }

  return candidates;
}

/**
 * Returns true when Nominatim returned multiple geographically distinct
 * candidates (more than ~0.5 degrees apart), signaling a match that a human
 * reviewer should verify.
 */
function isAmbiguousResult(candidates: readonly NominatimCandidate[]): boolean {
  if (candidates.length <= 1) return false;
  const [first, ...rest] = candidates;
  return rest.some(
    (other) =>
      Math.abs(other.lat - first.lat) > 0.5 || Math.abs(other.lng - first.lng) > 0.5,
  );
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Geocodes all unmapped show cities using OpenStreetMap Nominatim with a
 * descriptive User-Agent header, >= 1100 ms spacing between network requests,
 * and in-run query caching.
 */
export async function geocodeMissingCities(
  shows: readonly Show[],
  existingCities: readonly CityCoord[],
  options: GeocodeOptions = {},
): Promise<GeocodeResult> {
  const endpoint = options.endpoint ?? DEFAULT_NOMINATIM_URL;
  const userAgent = options.userAgent ?? DEFAULT_NOMINATIM_USER_AGENT;
  const minIntervalMs = Math.max(
    MIN_NOMINATIM_INTERVAL_MS,
    options.minIntervalMs ?? MIN_NOMINATIM_INTERVAL_MS,
  );
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;

  const groups = groupUnmappedShows(shows, existingCities);
  const workingCities: CityCoord[] = [...existingCities];
  const resolved: GeocodedCityMatch[] = [];
  const failed: GeocodeFailure[] = [];

  // Count how many distinct unmapped groups share the same bare city name so
  // e.g. "Springfield, IL" and "Springfield, MA" both get qualified.
  const bareCityCounts = new Map<string, number>();
  for (const group of groups) {
    const key = norm(group.city);
    bareCityCounts.set(key, (bareCityCounts.get(key) ?? 0) + 1);
  }

  const queryCache = new Map<string, NominatimCandidate[]>();
  let lastRequestAt: number | null = null;

  for (const group of groups) {
    const cacheKey = norm(group.query);
    try {
      let candidates = queryCache.get(cacheKey);
      if (!candidates) {
        if (lastRequestAt !== null) {
          const elapsed = now() - lastRequestAt;
          if (elapsed < minIntervalMs) {
            await sleep(minIntervalMs - elapsed);
          }
        }
        lastRequestAt = now();

        const url = new URL(endpoint);
        url.searchParams.set("q", group.query);
        url.searchParams.set("format", "jsonv2");
        url.searchParams.set("limit", "5");
        url.searchParams.set("addressdetails", "1");

        const payload = await fetchJsonWithTimeout(url.toString(), {
          headers: {
            "User-Agent": userAgent,
            Accept: "application/json",
          },
          timeoutMs,
          fetchImpl,
        });

        candidates = parseNominatimCandidates(payload);
        queryCache.set(cacheKey, candidates);
      }

      if (candidates.length === 0) {
        failed.push({
          query: group.query,
          place: { city: group.city, region: group.region, country: group.country },
          showIds: group.showIds,
          error: "No geocoding results returned by Nominatim",
        });
        continue;
      }

      const best = candidates[0];
      const hasBatchCollision = (bareCityCounts.get(norm(group.city)) ?? 0) > 1;
      const entry = buildCityEntry(
        { city: group.city, region: group.region, country: group.country },
        best.lat,
        best.lng,
        workingCities,
        hasBatchCollision,
      );

      workingCities.push(entry);
      resolved.push({
        query: group.query,
        place: { city: group.city, region: group.region, country: group.country },
        showIds: group.showIds,
        entry,
        displayName: best.displayName,
        ambiguous: isAmbiguousResult(candidates),
        candidates,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failed.push({
        query: group.query,
        place: { city: group.city, region: group.region, country: group.country },
        showIds: group.showIds,
        error: message,
      });
    }
  }

  return {
    resolved,
    failed,
    updatedCities: workingCities,
  };
}
