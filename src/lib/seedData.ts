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

type ShowSeedBundle = {
  generatedAt?: string;
  shows: Show[];
};

const SHOW_BUNDLES: ShowSeedBundle[] = [
  showSeed as ShowSeedBundle,
  jeffArcuriShows as ShowSeedBundle,
  chrisDeliaShows as ShowSeedBundle,
  moAmerShows as ShowSeedBundle,
  aaronChenShows as ShowSeedBundle,
  jimmyOYangShows as ShowSeedBundle,
  zarnaGargShows as ShowSeedBundle,
  andrewSantinoShows as ShowSeedBundle,
  morganJayShows as ShowSeedBundle,
];

export function extractFreshness(bundles: ShowSeedBundle[]) {
  let latest = "";
  const byComedian: Record<string, string> = {};

  for (const bundle of bundles) {
    const date = typeof bundle.generatedAt === "string" ? bundle.generatedAt : "";
    if (!date) continue;
    if (date > latest) latest = date;
    for (const show of bundle.shows) {
      if (!byComedian[show.comedianId] || date > byComedian[show.comedianId]) {
        byComedian[show.comedianId] = date;
      }
    }
  }

  return { latest, byComedian };
}

const freshness = extractFreshness(SHOW_BUNDLES);

export const CATALOG_LAST_CHECKED = freshness.latest;
export const COMEDIAN_LAST_CHECKED: Record<string, string> = freshness.byComedian;

export const SEED_COMEDIANS = comedianSeed.comedians as Comedian[];
export const SEED_SHOWS = SHOW_BUNDLES.flatMap((bundle) => bundle.shows);
