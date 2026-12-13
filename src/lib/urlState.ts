import type { TripQuery } from "../types";
import { MAX_CITY_LENGTH, sanitizeCity } from "./viewState";

export { MAX_CITY_LENGTH };

export type UrlFilterState = {
  selectedIds: string[];
  cityFilter: string;
  trip: TripQuery | null;
};

const FILTER_PARAMS = ["comedian", "city", "tripCity", "from", "to"] as const;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Parse comedian, city, and trip filters from a URL query string.
 * Supports single or comma-separated `comedian` IDs, filters unknown IDs,
 * validates YYYY-MM-DD dates (swapping if reversed), and falls back to `city`
 * when `tripCity` is absent.
 */
export function parseUrlState(
  search: string,
  validComedianIds: Iterable<string>,
): UrlFilterState {
  const params = new URLSearchParams(search);
  const validSet =
    validComedianIds instanceof Set
      ? validComedianIds
      : new Set(validComedianIds);

  const selectedIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of params.getAll("comedian")) {
    for (const part of raw.split(",")) {
      const id = part.trim();
      if (!id || seen.has(id) || !validSet.has(id)) continue;
      seen.add(id);
      selectedIds.push(id);
    }
  }

  const cityFilter = sanitizeCity(params.get("city"));

  const tripCity = sanitizeCity(params.get("tripCity")) || cityFilter;
  const rawFrom = (params.get("from") ?? "").trim();
  const rawTo = (params.get("to") ?? "").trim();

  let trip: TripQuery | null = null;
  if (tripCity && isValidIsoDate(rawFrom) && isValidIsoDate(rawTo)) {
    const [start, end] =
      rawFrom <= rawTo ? [rawFrom, rawTo] : [rawTo, rawFrom];
    trip = { city: tripCity, start, end };
  }

  return { selectedIds, cityFilter, trip };
}

/**
 * Serialize active filter state to a query string (with leading `?`),
 * or `""` when no query parameters are active. Preserves non-filter query
 * parameters from `existingSearch` when provided.
 */
export function serializeUrlState(
  state: UrlFilterState,
  existingSearch = "",
): string {
  const params = new URLSearchParams(existingSearch);
  for (const key of FILTER_PARAMS) {
    params.delete(key);
  }

  const uniqueIds = Array.from(
    new Set(state.selectedIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length > 0) {
    params.set("comedian", uniqueIds.join(","));
  }

  const city = sanitizeCity(state.cityFilter);
  if (city) {
    params.set("city", city);
  }

  const tripCity = state.trip ? sanitizeCity(state.trip.city) : "";
  if (
    state.trip &&
    tripCity &&
    isValidIsoDate(state.trip.start) &&
    isValidIsoDate(state.trip.end)
  ) {
    const [from, to] =
      state.trip.start <= state.trip.end
        ? [state.trip.start, state.trip.end]
        : [state.trip.end, state.trip.start];
    params.set("tripCity", tripCity);
    params.set("from", from);
    params.set("to", to);
  }

  const query = params.toString();
  return query ? `?${query}` : "";
}
