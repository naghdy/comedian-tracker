import { useEffect, useState } from "react";
import type { Comedian, StoredState } from "../types";
import { mergeShows } from "./lookupShows";
import { namesMatch } from "./names";
import { safeHttpUrl } from "./safeUrl";
import { SEED_COMEDIANS, SEED_SHOWS } from "./seedData";

const KEY = "comedian-tracker:v23";
const LEGACY_KEYS = [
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
];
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
  savedShowIds: [],
};

function sanitizeSavedIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const id of ids) {
    if (typeof id === "string" && id && !seen.has(id)) {
      seen.add(id);
      clean.push(id);
    }
  }
  return clean;
}

function matchRoster(state: StoredState, seedComedian: Comedian) {
  return state.comedians.find(
    (item) =>
      item.id === seedComedian.id || namesMatch(item.name, seedComedian.name),
  );
}

function pickTourUrl(existing: string | undefined, seedUrl: string | undefined) {
  const safeExisting = safeHttpUrl(existing);
  const safeSeed = safeHttpUrl(seedUrl);
  if (!safeExisting) return safeSeed;
  const normalized = safeExisting.replace(/\/$/, "");
  if (STALE_TOUR_URLS.includes(normalized)) return safeSeed;
  return safeExisting;
}

export function hydrateSeedShows(
  state: Omit<StoredState, "savedShowIds"> & { savedShowIds?: string[] },
): StoredState {
  let comedians = [...state.comedians];
  let shows = [...state.shows];
  const savedShowIds = sanitizeSavedIds(state.savedShowIds);

  for (const seedComedian of seed.comedians) {
    const existing = matchRoster({ comedians, shows, savedShowIds }, seedComedian);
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
      return show.source === "user" || show.source === "lookup";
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

  return { comedians, shows, savedShowIds };
}

/** @deprecated Use hydrateSeedShows */
export const hydrateJeffSeed = hydrateSeedShows;

export function parseState(raw: string | null): StoredState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    if (!Array.isArray(parsed.comedians) || !Array.isArray(parsed.shows)) {
      return null;
    }
    return {
      comedians: parsed.comedians.map((comedian) => ({
        ...comedian,
        tourUrl: safeHttpUrl(comedian?.tourUrl),
      })),
      shows: parsed.shows.map((show) => ({
        ...show,
        ticketUrl: safeHttpUrl(show?.ticketUrl),
      })),
      savedShowIds: sanitizeSavedIds(parsed.savedShowIds),
    };
  } catch {
    return null;
  }
}

const SNAPSHOT_KEY_PATTERN = /^comedian-tracker:v\d+$/;

// Storage can throw (private windows, blocked site data); the tracker still
// works from the seed in that case, it just won't remember changes.
function readKey(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeKey(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function pruneLegacyKeys(activeKey = KEY) {
  const keysToRemove = new Set<string>(
    LEGACY_KEYS.filter((legacyKey) => legacyKey !== activeKey),
  );
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const candidate = localStorage.key(i);
      if (
        candidate &&
        candidate !== activeKey &&
        SNAPSHOT_KEY_PATTERN.test(candidate)
      ) {
        keysToRemove.add(candidate);
      }
    }
  } catch {
    /* ignore */
  }
  for (const key of keysToRemove) {
    removeKey(key);
  }
}

export function writeKey(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    pruneLegacyKeys(key);
    return;
  } catch {
    /* retry once after pruning superseded snapshots */
  }
  pruneLegacyKeys(key);
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

export function load(): StoredState {
  const current = parseState(readKey(KEY));
  if (current) return current;
  for (const legacyKey of LEGACY_KEYS) {
    const legacy = parseState(readKey(legacyKey));
    if (legacy) return hydrateSeedShows(legacy);
  }
  return structuredClone(seed);
}

export function useTrackerState() {
  const [state, setState] = useState<StoredState>(() =>
    typeof window === "undefined" ? seed : load(),
  );

  useEffect(() => {
    writeKey(KEY, JSON.stringify(state));
  }, [state]);

  return [state, setState] as const;
}

export function resetSeed(): StoredState {
  const next = structuredClone(seed);
  writeKey(KEY, JSON.stringify(next));
  return next;
}
