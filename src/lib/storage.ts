import { useEffect, useState } from "react";
import type { Comedian, StoredState } from "../types";
import { mergeShows } from "./lookupShows";
import { namesMatch } from "./names";
import { SEED_COMEDIANS, SEED_HASH, SEED_SHOWS } from "./seedData";

export const STORAGE_KEY = "comedian-tracker:state";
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

  return { comedians, shows };
}

/** @deprecated Use hydrateSeedShows */
export const hydrateJeffSeed = hydrateSeedShows;

function parseState(raw: string | null): StoredState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    if (!Array.isArray(parsed.comedians) || !Array.isArray(parsed.shows)) {
      return null;
    }
    return {
      comedians: parsed.comedians,
      shows: parsed.shows,
      seedHash:
        typeof parsed.seedHash === "string" && parsed.seedHash.length > 0
          ? parsed.seedHash
          : undefined,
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

export function pruneLegacyKeys(activeKey = STORAGE_KEY) {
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

function serializeState(state: StoredState, seedHash: string) {
  return JSON.stringify({
    comedians: state.comedians,
    shows: state.shows,
    seedHash,
  });
}

export function load(expectedSeedHash: string = SEED_HASH): StoredState {
  const current = parseState(readKey(STORAGE_KEY));
  if (current) {
    if (current.seedHash === expectedSeedHash) {
      return { comedians: current.comedians, shows: current.shows };
    }
    const hydrated = hydrateSeedShows(current);
    writeKey(STORAGE_KEY, serializeState(hydrated, expectedSeedHash));
    return hydrated;
  }
  for (const legacyKey of LEGACY_KEYS) {
    const legacy = parseState(readKey(legacyKey));
    if (legacy) {
      const hydrated = hydrateSeedShows(legacy);
      writeKey(STORAGE_KEY, serializeState(hydrated, expectedSeedHash));
      return hydrated;
    }
  }
  return structuredClone(seed);
}

export function useTrackerState() {
  const [state, setState] = useState<StoredState>(() =>
    typeof window === "undefined" ? seed : load(),
  );

  useEffect(() => {
    writeKey(STORAGE_KEY, serializeState(state, SEED_HASH));
  }, [state]);

  return [state, setState] as const;
}

export function resetSeed(): StoredState {
  const next = structuredClone(seed);
  writeKey(STORAGE_KEY, serializeState(next, SEED_HASH));
  return next;
}
