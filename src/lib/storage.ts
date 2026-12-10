import { useEffect, useState } from "react";
import type { Comedian, Show, StoredState } from "../types";
import { mergeShows } from "./lookupShows";
import { namesMatch } from "./names";
import { SEED_COMEDIANS, SEED_SHOWS } from "./seedData";

export const DELTA_KEY = "comedian-tracker:user-shows";
export const LEGACY_KEYS = [
  "comedian-tracker:v23",
  "comedian-tracker:v22",
  "comedian-tracker:v21",
  "comedian-tracker:v20",
  "comedian-tracker:v19",
  "comedian-tracker:v18",
  "comedian-tracker:v17",
  "comedian-tracker:v16",
  "comedian-tracker:v15",
  "comedian-tracker:v14",
  "comedian-tracker:v13",
  "comedian-tracker:v12",
  "comedian-tracker:v11",
  "comedian-tracker:v10",
  "comedian-tracker:v9",
  "comedian-tracker:v8",
  "comedian-tracker:v7",
  "comedian-tracker:v6",
  "comedian-tracker:v5",
  "comedian-tracker:v4",
] as const;

const LEGACY_KEY_PATTERN = /^comedian-tracker:v\d+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VALID_SOURCES = new Set(["listed", "sample", "user", "lookup"]);

const STALE_TOUR_URLS = [
  "https://www.ticketmaster.com/jeff-arcuri-tickets/artist/2569710",
  "https://www.ticketmaster.com/dave-chappelle-tickets/artist/803682",
  "https://www.jeffarcuri.com",
  "https://www.jeffarcuri.com/shows",
  "https://theandrewschulz.com",
];

const seed: StoredState = {
  comedians: SEED_COMEDIANS,
  shows: SEED_SHOWS,
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return (
    value === undefined ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

export function isValidShow(value: unknown): value is Show {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (
    !isNonEmptyString(item.id) ||
    !isNonEmptyString(item.comedianId) ||
    !isNonEmptyString(item.title) ||
    !isNonEmptyString(item.venue) ||
    !isNonEmptyString(item.city) ||
    typeof item.date !== "string" ||
    !ISO_DATE_PATTERN.test(item.date)
  ) {
    return false;
  }
  if (
    item.source !== undefined &&
    (typeof item.source !== "string" || !VALID_SOURCES.has(item.source))
  ) {
    return false;
  }
  if (
    !isOptionalString(item.region) ||
    !isOptionalString(item.country) ||
    !isOptionalString(item.time) ||
    !isOptionalString(item.ticketUrl) ||
    !isOptionalString(item.notes) ||
    (item.sample !== undefined && typeof item.sample !== "boolean") ||
    !isOptionalFiniteNumber(item.lat) ||
    !isOptionalFiniteNumber(item.lng)
  ) {
    return false;
  }
  return true;
}

function isValidComedian(value: unknown): value is Comedian {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return isNonEmptyString(item.id) && isNonEmptyString(item.name);
}

export function isDeltaShow(show: Show): boolean {
  return show.source === "user" || show.source === "lookup";
}

function matchRoster(state: StoredState, seedComedian: Comedian) {
  return state.comedians.find(
    (item) =>
      item.id === seedComedian.id || namesMatch(item.name, seedComedian.name),
  );
}

function pickTourUrl(existing: string | undefined, seedUrl: string | undefined) {
  if (!existing) return seedUrl;
  const normalized = existing.replace(/\/$/, "");
  if (STALE_TOUR_URLS.includes(normalized)) return seedUrl;
  return existing;
}

export function hydrateSeedShows(state: StoredState): StoredState {
  let comedians = [...state.comedians];
  let shows = [...state.shows];

  for (const seedComedian of seed.comedians) {
    const existing = matchRoster({ comedians, shows }, seedComedian);
    const seedRows = seed.shows.filter((show) => show.comedianId === seedComedian.id);
    if (!existing) {
      comedians = [...comedians, seedComedian];
      shows = [...shows, ...seedRows];
      continue;
    }

    const remapped = seedRows.map((show) => ({
      ...show,
      comedianId: existing.id,
      id:
        existing.id === seedComedian.id
          ? show.id
          : show.id.replaceAll(seedComedian.id, existing.id),
    }));
    const kept = shows.filter((show) => {
      if (show.comedianId !== existing.id) return true;
      return isDeltaShow(show);
    });
    shows = mergeShows(kept, remapped);
    comedians = comedians.map((item) =>
      item.id === existing.id
        ? {
            ...item,
            tourUrl: pickTourUrl(item.tourUrl, seedComedian.tourUrl),
            notes: item.notes || seedComedian.notes,
            aliases: item.aliases?.length ? item.aliases : seedComedian.aliases,
          }
        : item,
    );
  }

  return { comedians, shows };
}

/** @deprecated Use hydrateSeedShows */
export const hydrateJeffSeed = hydrateSeedShows;

export function parseState(raw: string | null): StoredState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredState> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray(parsed.comedians) ||
      !Array.isArray(parsed.shows)
    ) {
      return null;
    }
    return {
      comedians: parsed.comedians.filter(isValidComedian),
      shows: parsed.shows.filter(isValidShow),
    };
  } catch {
    return null;
  }
}

export function parseDeltaShows(raw: string | null): Show[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is Show => isValidShow(item) && isDeltaShow(item));
  } catch {
    return [];
  }
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: unknown; code?: unknown };
  return (
    err.name === "QuotaExceededError" ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 22 ||
    err.code === 1014
  );
}

// Storage can throw (private windows, blocked site data); the tracker still
// works from the seed in that case, it just won't remember changes.
function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function evictLegacyKeys(): void {
  try {
    const keysToRemove = new Set<string>(LEGACY_KEYS);
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && LEGACY_KEY_PATTERN.test(key)) {
        keysToRemove.add(key);
      }
    }
    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
}

export function writeKey(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      evictLegacyKeys();
      try {
        localStorage.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

export function persistDeltaShows(shows: Show[]): boolean {
  const delta = shows.filter((show) => isValidShow(show) && isDeltaShow(show));
  if (delta.length === 0) {
    removeKey(DELTA_KEY);
    return true;
  }
  return writeKey(DELTA_KEY, JSON.stringify(delta));
}

export function clearStoredUserShows(): void {
  removeKey(DELTA_KEY);
  evictLegacyKeys();
}

function extractLegacyDeltaShows(legacy: StoredState): Show[] {
  const idMap = new Map<string, string>();
  for (const seedComedian of seed.comedians) {
    const existing = matchRoster(legacy, seedComedian);
    if (existing && existing.id !== seedComedian.id) {
      idMap.set(existing.id, seedComedian.id);
    }
  }
  return legacy.shows
    .filter(isDeltaShow)
    .map((show) => {
      const mappedId = idMap.get(show.comedianId);
      return mappedId ? { ...show, comedianId: mappedId } : show;
    });
}

export function load(): StoredState {
  const rawDelta = readKey(DELTA_KEY);
  let deltaShows: Show[];

  if (rawDelta !== null) {
    deltaShows = parseDeltaShows(rawDelta);
  } else {
    deltaShows = [];
    for (const legacyKey of LEGACY_KEYS) {
      const legacy = parseState(readKey(legacyKey));
      if (legacy) {
        deltaShows = extractLegacyDeltaShows(legacy);
        break;
      }
    }
    if (deltaShows.length > 0) {
      writeKey(DELTA_KEY, JSON.stringify(deltaShows));
    }
    evictLegacyKeys();
  }

  const base = structuredClone(seed);
  return {
    comedians: base.comedians,
    shows: deltaShows.length ? mergeShows(base.shows, deltaShows) : base.shows,
  };
}

export function useTrackerState() {
  const [state, setState] = useState<StoredState>(() =>
    typeof window === "undefined" ? seed : load(),
  );

  useEffect(() => {
    persistDeltaShows(state.shows);
  }, [state.shows]);

  return [state, setState] as const;
}
