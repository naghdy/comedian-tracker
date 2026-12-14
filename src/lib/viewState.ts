import type { TripQuery } from "../types";

export const VIEW_STATE_KEY = "comedian-tracker:prefs:v1";
export const MAX_SHARED_SAVED_IDS = 50;

export type ViewState = {
  selectedIds: string[];
  cityFilter: string;
  trip: TripQuery | null;
  savedShowIds?: string[];
};

export type ViewStateSource = "url" | "storage" | "default";

const MANAGED_PARAMS = [
  "comedian",
  "comedians",
  "city",
  "tripCity",
  "tripFrom",
  "tripTo",
  "saved",
] as const;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHOW_ID_RE = /^[a-z0-9][a-z0-9._-]{0,120}$/i;

export function emptyViewState(): ViewState {
  return {
    selectedIds: [],
    cityFilter: "",
    trip: null,
  };
}

export function hasViewState(state: ViewState): boolean {
  return (
    state.selectedIds.length > 0 ||
    state.cityFilter.trim() !== "" ||
    state.trip !== null ||
    (state.savedShowIds?.length ?? 0) > 0
  );
}

/** Validates YYYY-MM-DD format and checks that it represents a real calendar date. */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function sanitizeTrip(
  raw: Partial<TripQuery> | null | undefined,
  today: string,
): TripQuery | null {
  if (!raw || typeof raw !== "object") return null;
  const city = typeof raw.city === "string" ? raw.city.trim() : "";
  if (!city) return null;
  if (!isValidIsoDate(raw.start) || !isValidIsoDate(raw.end)) return null;
  const [start, end] = raw.start <= raw.end ? [raw.start, raw.end] : [raw.end, raw.start];
  if (end < today) return null;
  return { city, start, end };
}

export function sanitizeSelectedIds(
  raw: unknown,
  validIds: ReadonlySet<string>,
): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id) || !validIds.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function sanitizeSavedShowIds(
  raw: unknown,
  validShowIds?: ReadonlySet<string>,
): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || !SHOW_ID_RE.test(id) || seen.has(id)) continue;
    if (validShowIds && !validShowIds.has(id)) continue;
    seen.add(id);
    result.push(id);
    if (result.length >= MAX_SHARED_SAVED_IDS) break;
  }
  return result;
}

export function sanitizeViewState(
  raw: Partial<ViewState> | null | undefined,
  validIds: ReadonlySet<string>,
  today: string,
): ViewState {
  if (!raw || typeof raw !== "object") return emptyViewState();
  const selectedIds = sanitizeSelectedIds(raw.selectedIds, validIds);
  const cityFilter = typeof raw.cityFilter === "string" ? raw.cityFilter.trim() : "";
  const trip = sanitizeTrip(raw.trip, today);
  return { selectedIds, cityFilter, trip };
}

/**
 * Parses URL query parameters into a validated ViewState.
 * Supports `comedians` (comma-separated), legacy `comedian` (single ID),
 * `city`, `tripCity`, `tripFrom`, `tripTo`, and `saved` (comma-separated show IDs).
 * Returns null if no valid view state fields are present in the URL.
 */
export function parseViewStateFromSearch(
  search: string,
  validIds: ReadonlySet<string>,
  today: string,
  validShowIds?: ReadonlySet<string>,
): ViewState | null {
  const params = new URLSearchParams(search);
  const comediansParam = params.get("comedians");
  const legacyComedian = params.get("comedian");

  const rawIds =
    comediansParam !== null
      ? comediansParam.split(",")
      : legacyComedian !== null
        ? [legacyComedian]
        : [];

  const selectedIds = sanitizeSelectedIds(rawIds, validIds);
  const cityFilter = (params.get("city") ?? "").trim();

  const tripCity = params.get("tripCity");
  const tripFrom = params.get("tripFrom");
  const tripTo = params.get("tripTo");
  const trip =
    tripCity !== null || tripFrom !== null || tripTo !== null
      ? sanitizeTrip(
          {
            city: tripCity ?? "",
            start: tripFrom ?? "",
            end: tripTo ?? "",
          },
          today,
        )
      : null;

  const savedParam = params.get("saved");
  const savedShowIds =
    savedParam !== null
      ? sanitizeSavedShowIds(savedParam.split(","), validShowIds)
      : [];

  const state: ViewState = { selectedIds, cityFilter, trip };
  if (savedShowIds.length > 0) {
    state.savedShowIds = savedShowIds;
  }
  return hasViewState(state) ? state : null;
}

/**
 * Serializes ViewState into a query string (including leading `?` when non-empty),
 * preserving any unrelated query parameters already present in `currentSearch`.
 */
export function buildSearchFromViewState(
  state: ViewState,
  currentSearch = "",
): string {
  const params = new URLSearchParams(currentSearch);
  for (const key of MANAGED_PARAMS) {
    params.delete(key);
  }

  if (state.selectedIds.length > 0) {
    params.set("comedians", state.selectedIds.join(","));
  }
  const city = state.cityFilter.trim();
  if (city) {
    params.set("city", city);
  }
  if (state.trip) {
    const tripCity = state.trip.city.trim();
    if (tripCity && state.trip.start && state.trip.end) {
      params.set("tripCity", tripCity);
      params.set("tripFrom", state.trip.start);
      params.set("tripTo", state.trip.end);
    }
  }
  const savedShowIds = sanitizeSavedShowIds(state.savedShowIds);
  if (savedShowIds.length > 0) {
    params.set("saved", savedShowIds.join(","));
  }

  const next = params.toString();
  return next ? `?${next}` : "";
}

type StorageReader = Pick<Storage, "getItem">;
type StorageWriter = Pick<Storage, "setItem" | "removeItem">;

function defaultStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStoredViewState(
  validIds: ReadonlySet<string>,
  today: string,
  storage: StorageReader | null = defaultStorage(),
): ViewState | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(VIEW_STATE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const state = sanitizeViewState(parsed as Partial<ViewState>, validIds, today);
    return hasViewState(state) ? state : null;
  } catch {
    return null;
  }
}

export function writeStoredViewState(
  state: ViewState,
  storage: StorageWriter | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    if (!hasViewState(state)) {
      storage.removeItem(VIEW_STATE_KEY);
    } else {
      const payload: ViewState = {
        selectedIds: state.selectedIds,
        cityFilter: state.cityFilter.trim(),
        trip: state.trip,
      };
      storage.setItem(VIEW_STATE_KEY, JSON.stringify(payload));
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Loads initial view state with strict precedence:
 * valid URL query parameters > localStorage > empty defaults.
 */
export function loadInitialViewState(opts: {
  search: string;
  validIds: ReadonlySet<string>;
  today: string;
  validShowIds?: ReadonlySet<string>;
  storage?: StorageReader | null;
}): { state: ViewState; source: ViewStateSource } {
  const fromUrl = parseViewStateFromSearch(
    opts.search,
    opts.validIds,
    opts.today,
    opts.validShowIds,
  );
  if (fromUrl) {
    return { state: fromUrl, source: "url" };
  }

  const fromStorage = readStoredViewState(
    opts.validIds,
    opts.today,
    opts.storage !== undefined ? opts.storage : defaultStorage(),
  );
  if (fromStorage) {
    return { state: fromStorage, source: "storage" };
  }

  return { state: emptyViewState(), source: "default" };
}

/**
 * Updates the browser URL with `history.replaceState` without polluting Back history,
 * preserving pathname, hash, and unrelated query parameters.
 */
export function syncViewStateToUrl(state: ViewState): void {
  if (typeof window === "undefined") return;
  try {
    const search = buildSearchFromViewState(state, window.location.search);
    const nextUrl = `${window.location.pathname}${search}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  } catch {
    /* ignore in restricted contexts */
  }
}
