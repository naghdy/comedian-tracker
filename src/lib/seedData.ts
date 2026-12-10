import type { Comedian, Show } from "../types";
import comedianSeed from "../../data/comedians.json";
import showSeed from "../../data/shows.json";
import jeffArcuriShows from "../../data/jeff-arcuri-shows.json";
import chrisDeliaShows from "../../data/chris-delia-shows.json";
import moAmerShows from "../../data/mo-amer-shows.json";
import aaronChenShows from "../../data/aaron-chen-shows.json";
import jimmyOYangShows from "../../data/jimmy-o-yang-shows.json";
import zarnaGargShows from "../../data/zarna-garg-shows.json";
import andrewSantinoShows from "../../data/andrew-santino-shows.json";
import morganJayShows from "../../data/morgan-jay-shows.json";

export const SEED_COMEDIANS = comedianSeed.comedians as Comedian[];
export const SEED_SHOWS = [
  ...(showSeed.shows as Show[]),
  ...(jeffArcuriShows.shows as Show[]),
  ...(chrisDeliaShows.shows as Show[]),
  ...(moAmerShows.shows as Show[]),
  ...(aaronChenShows.shows as Show[]),
  ...(jimmyOYangShows.shows as Show[]),
  ...(zarnaGargShows.shows as Show[]),
  ...(andrewSantinoShows.shows as Show[]),
  ...(morganJayShows.shows as Show[]),
];

const FNV1A_64_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV1A_64_PRIME = 0x100000001b3n;
const FNV1A_64_MASK = 0xffffffffffffffffn;

/**
 * Deterministic 64-bit FNV-1a hex digest over the bundled roster and shows.
 * Runs identically in Node and browsers with zero runtime dependencies.
 */
export function computeSeedHash(
  comedians: readonly Comedian[],
  shows: readonly Show[],
): string {
  const bytes = new TextEncoder().encode(JSON.stringify({ comedians, shows }));
  let hash = FNV1A_64_OFFSET_BASIS;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * FNV1A_64_PRIME) & FNV1A_64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

export const SEED_HASH = computeSeedHash(SEED_COMEDIANS, SEED_SHOWS);
