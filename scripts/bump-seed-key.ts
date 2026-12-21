/**
 * Increment the localStorage seed KEY in src/lib/storage.ts and prepend the
 * previous key to LEGACY_KEYS so browsers re-hydrate updated seed JSON.
 *
 * Usage:
 *   npm run bump-seed-key
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bumpStorageSeedKey } from "../src/lib/seedKeyBump.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const storagePath = resolve(root, "src/lib/storage.ts");

const current = readFileSync(storagePath, "utf8");
const { previousKey, nextKey, nextSource } = bumpStorageSeedKey(current);

writeFileSync(storagePath, nextSource, "utf8");
console.log(`Bumped localStorage seed key: ${previousKey} -> ${nextKey}`);
