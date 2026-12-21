/**
 * Format, validate, sync manifest, and optionally geocode committed seed files under data/.
 *
 * Usage:
 *   npm run format-seed                         # format seed JSON + sync seedManifest.generated.ts (offline)
 *   npm run format-seed -- --check              # verify formatting, manifest sync, and map coordinates (offline)
 *   npm run format-seed -- --geocode            # geocode unmapped cities, sync manifest, and format seed JSON
 *   npm run format-seed -- --geocode --dry-run  # preview proposed cities and ambiguous matches without writing
 *   npm run onboard-comedian                    # alias for format-seed -- --geocode
 *   npm run onboard-comedian -- --dry-run       # preview onboarding changes without writing
 *   npx tsx scripts/format-seed.ts [--check] [file ...]
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatCitiesFile,
  formatShowsFile,
  type ShowsSeedFile,
} from "../src/lib/formatSeed.ts";
import {
  findUnmappedShows,
  geocodeMissingCities,
} from "../src/lib/geocode.ts";
import {
  generateSeedManifest,
  isShowSeedFileName,
  sortShowFileNames,
} from "../src/lib/seedManifest.ts";
import type { CityCoord, Show } from "../src/types.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = resolve(root, "data");
const citiesPath = resolve(dataDir, "cities.json");
const manifestPath = resolve(root, "src/lib/seedManifest.generated.ts");

function discoverShowFileNames(): string[] {
  return sortShowFileNames(readdirSync(dataDir));
}

function discoverSeedFiles(): string[] {
  const entries = readdirSync(dataDir)
    .filter((name) => isShowSeedFileName(name) || name === "cities.json")
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return entries.map((name) => resolve(dataDir, name));
}

function formatFileContent(filePath: string, raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Malformed JSON: ${message}`);
  }

  if (basename(filePath) === "cities.json") {
    return formatCitiesFile(parsed as CityCoord[]);
  }
  return formatShowsFile(parsed as ShowsSeedFile);
}

function readAllDiscoveredShows(showFileNames: readonly string[]): Show[] {
  const shows: Show[] = [];
  for (const name of showFileNames) {
    const filePath = resolve(dataDir, name);
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as ShowsSeedFile;
    if (Array.isArray(parsed.shows)) {
      shows.push(...parsed.shows);
    }
  }
  return shows;
}

function formatPlaceLabel(show: Pick<Show, "city" | "region" | "country">): string {
  return [show.city, show.region, show.country].filter(Boolean).join(", ");
}

function extractManifestFiles(source: string): string[] {
  const match = source.match(/SEED_SHOW_FILES\s*=\s*\[([\s\S]*?)\]\s*as const/);
  if (!match) return [];
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const geocode = args.includes("--geocode");
  const dryRun = args.includes("--dry-run");
  const flagSet = new Set(["--check", "--geocode", "--dry-run"]);
  const unknownFlags = args.filter((arg) => arg.startsWith("-") && !flagSet.has(arg));

  if (unknownFlags.length > 0) {
    console.error(`Unknown flag(s): ${unknownFlags.join(", ")}`);
    process.exit(1);
  }
  if (check && geocode) {
    console.error("Cannot combine --check with --geocode (--check is strictly offline).");
    process.exit(1);
  }

  const explicitPaths = args
    .filter((arg) => !flagSet.has(arg))
    .map((arg) => resolve(process.cwd(), arg));

  // Explicit file paths mode (without --geocode): only format/check those files.
  if (explicitPaths.length > 0 && !geocode) {
    let hasErrors = false;
    let unformattedCount = 0;
    let updatedCount = 0;

    for (const filePath of explicitPaths) {
      const label = relative(root, filePath) || filePath;
      try {
        const raw = readFileSync(filePath, "utf8");
        const formatted = formatFileContent(filePath, raw);
        if (raw === formatted) continue;
        if (check) {
          console.error(`UNFORMATTED ${label}`);
          unformattedCount += 1;
        } else if (dryRun) {
          console.log(`WOULD FORMAT ${label}`);
          updatedCount += 1;
        } else {
          writeFileSync(filePath, formatted);
          console.log(`FORMATTED ${label}`);
          updatedCount += 1;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`ERROR ${label}: ${message}`);
        hasErrors = true;
      }
    }

    if (hasErrors || (check && unformattedCount > 0)) {
      if (check && unformattedCount > 0) {
        console.error(
          `\n${unformattedCount} file(s) need formatting. Run "npm run format-seed" to fix.`,
        );
      }
      process.exit(1);
    }

    console.log(
      check
        ? `Checked ${explicitPaths.length} seed file(s): all valid and formatted.`
        : `Checked ${explicitPaths.length} seed file(s): ${updatedCount} ${dryRun ? "would be " : ""}updated.`,
    );
    return;
  }

  const showFileNames = discoverShowFileNames();
  let hasErrors = false;
  let geocodeFailedCount = 0;

  // Step 1: Optional geocoding of unmapped cities (networked, rate-limited).
  if (geocode) {
    let cities: CityCoord[];
    let allShows: Show[];
    try {
      cities = JSON.parse(readFileSync(citiesPath, "utf8")) as CityCoord[];
      allShows = readAllDiscoveredShows(showFileNames);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`ERROR reading seed data for geocoding: ${message}`);
      process.exit(1);
    }

    const unmapped = findUnmappedShows(allShows, cities);
    if (unmapped.length === 0) {
      console.log("All seed shows already have map coordinates.");
    } else {
      console.log(
        `Geocoding unmapped cities for ${unmapped.length} show(s) via Nominatim${dryRun ? " (dry run)" : ""}...`,
      );
      const result = await geocodeMissingCities(allShows, cities);

      if (result.resolved.length > 0) {
        console.log(
          `\n${dryRun ? "Proposed" : "Added"} data/cities.json entries (${result.resolved.length}):`,
        );
        for (const match of result.resolved) {
          console.log(
            `  + ${JSON.stringify(match.entry)}  // ${match.displayName} (shows: ${match.showIds.join(", ")})`,
          );
        }

        const ambiguous = result.resolved.filter((m) => m.ambiguous);
        if (ambiguous.length > 0) {
          console.log(
            `\nAmbiguous matches to verify (${ambiguous.length}):`,
          );
          for (const match of ambiguous) {
            console.log(`  ! "${match.query}" -> selected ${match.displayName} (${match.entry.lat}, ${match.entry.lng})`);
            for (const candidate of match.candidates.slice(1, 4)) {
              console.log(
                `      candidate: ${candidate.displayName} (${candidate.lat}, ${candidate.lng})`,
              );
            }
          }
        }

        if (!dryRun) {
          const formattedCities = formatCitiesFile(result.updatedCities);
          writeFileSync(citiesPath, formattedCities);
          console.log(
            `\nUPDATED data/cities.json (+${result.resolved.length} ${result.resolved.length === 1 ? "city" : "cities"})`,
          );
        }
      }

      if (result.failed.length > 0) {
        geocodeFailedCount = result.failed.length;
        console.error(
          `\nFailed to geocode ${result.failed.length} place(s):`,
        );
        for (const failure of result.failed) {
          console.error(
            `  x "${failure.query}" (shows: ${failure.showIds.join(", ")}): ${failure.error}`,
          );
        }
      }
    }
  }

  // Step 2: Validate and format all discovered seed JSON files.
  const files = discoverSeedFiles();
  let unformattedCount = 0;
  let updatedCount = 0;

  for (const filePath of files) {
    const label = relative(root, filePath) || filePath;
    let raw: string;
    try {
      raw = readFileSync(filePath, "utf8");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`ERROR ${label}: ${message}`);
      hasErrors = true;
      continue;
    }

    let formatted: string;
    try {
      formatted = formatFileContent(filePath, raw);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`ERROR ${label}: ${message}`);
      hasErrors = true;
      continue;
    }

    if (raw === formatted) {
      continue;
    }

    if (check) {
      console.error(`UNFORMATTED ${label}`);
      unformattedCount += 1;
    } else if (dryRun) {
      console.log(`WOULD FORMAT ${label}`);
      updatedCount += 1;
    } else {
      writeFileSync(filePath, formatted);
      console.log(`FORMATTED ${label}`);
      updatedCount += 1;
    }
  }

  // Step 3: Sync or verify src/lib/seedManifest.generated.ts.
  const expectedManifest = generateSeedManifest(showFileNames);
  const currentManifest = existsSync(manifestPath)
    ? readFileSync(manifestPath, "utf8")
    : null;
  const manifestLabel = relative(root, manifestPath);
  let manifestOutOfSync = false;

  if (currentManifest !== expectedManifest) {
    if (check) {
      manifestOutOfSync = true;
      console.error(`OUT OF SYNC ${manifestLabel}`);
      if (currentManifest !== null) {
        const listed = new Set(extractManifestFiles(currentManifest));
        const discovered = new Set(showFileNames);
        const missing = showFileNames.filter((name) => !listed.has(name));
        const extra = [...listed].filter((name) => !discovered.has(name));
        if (missing.length > 0) {
          console.error(`  Missing from manifest: ${missing.join(", ")}`);
        }
        if (extra.length > 0) {
          console.error(`  Stale in manifest: ${extra.join(", ")}`);
        }
      } else {
        console.error(`  File does not exist.`);
      }
      console.error(
        `  Run "npm run format-seed" or "npm run onboard-comedian" to regenerate.`,
      );
    } else if (dryRun) {
      console.log(`WOULD UPDATE ${manifestLabel}`);
      updatedCount += 1;
    } else {
      writeFileSync(manifestPath, expectedManifest);
      console.log(`UPDATED ${manifestLabel}`);
      updatedCount += 1;
    }
  }

  // Step 4: In --check mode, verify every seed show resolves to map coordinates.
  let unmappedCount = 0;
  if (check && !hasErrors) {
    try {
      const cities = JSON.parse(readFileSync(citiesPath, "utf8")) as CityCoord[];
      const allShows = readAllDiscoveredShows(showFileNames);
      const unmapped = findUnmappedShows(allShows, cities);
      unmappedCount = unmapped.length;
      if (unmapped.length > 0) {
        console.error(
          `\nUNMAPPED CITIES (${unmapped.length} show(s) have no map coordinates):`,
        );
        for (const show of unmapped) {
          console.error(`  - ${show.id}: ${formatPlaceLabel(show)}`);
        }
        console.error(
          `  Run "npm run onboard-comedian" or "npm run format-seed -- --geocode" to resolve missing cities.`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`ERROR checking city coordinates: ${message}`);
      hasErrors = true;
    }
  }

  if (
    hasErrors ||
    geocodeFailedCount > 0 ||
    (check && (unformattedCount > 0 || manifestOutOfSync || unmappedCount > 0))
  ) {
    if (check && unformattedCount > 0) {
      console.error(
        `\n${unformattedCount} file(s) need formatting. Run "npm run format-seed" to fix.`,
      );
    }
    process.exit(1);
  }

  if (check) {
    console.log(
      `Checked ${files.length} seed file(s), ${manifestLabel}, and map coordinates: all valid and in sync.`,
    );
  } else if (dryRun) {
    console.log(
      `Dry run complete: ${updatedCount} file(s) would be updated. No files were modified.`,
    );
  } else {
    console.log(
      `Checked ${files.length} seed file(s) and ${manifestLabel}: ${updatedCount} updated.`,
    );
  }
}

main();
