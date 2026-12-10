/**
 * Format and validate committed JSON seed files under data/.
 *
 * Reads data/shows.json, data/*-shows.json, and data/cities.json (or explicit
 * file paths passed as arguments), validates required fields, sorts shows by
 * date and id and cities alphabetically by city, and writes canonical JSON.
 *
 * Usage:
 *   npm run format-seed
 *   npm run format-seed -- --check
 *   npx tsx scripts/format-seed.ts [--check] [file ...]
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatCitiesFile,
  formatShowsFile,
  type ShowsSeedFile,
} from "../src/lib/formatSeed.ts";
import type { CityCoord } from "../src/types.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = resolve(root, "data");

function discoverSeedFiles(): string[] {
  const entries = readdirSync(dataDir)
    .filter(
      (name) =>
        name === "shows.json" ||
        name.endsWith("-shows.json") ||
        name === "cities.json",
    )
    .sort((a, b) => a.localeCompare(b));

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

function main() {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const explicitPaths = args
    .filter((arg) => arg !== "--check")
    .map((arg) => resolve(process.cwd(), arg));

  const files = explicitPaths.length > 0 ? explicitPaths : discoverSeedFiles();

  let hasErrors = false;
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
    } else {
      writeFileSync(filePath, formatted);
      console.log(`FORMATTED ${label}`);
      updatedCount += 1;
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

  if (check) {
    console.log(`Checked ${files.length} seed file(s): all valid and formatted.`);
  } else {
    console.log(
      `Checked ${files.length} seed file(s): ${updatedCount} updated.`,
    );
  }
}

main();
