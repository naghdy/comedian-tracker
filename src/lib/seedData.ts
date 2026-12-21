import type { Comedian } from "../types";
import comedianSeed from "../../data/comedians.json";
import {
  SEED_SHOW_BUNDLES,
  SEED_SHOW_FILES,
  type ShowSeedBundle,
} from "./seedManifest.generated";

export { SEED_SHOW_FILES, type ShowSeedBundle };

const SHOW_BUNDLES: ShowSeedBundle[] = SEED_SHOW_BUNDLES;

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
