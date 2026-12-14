export type SeedKeyBumpResult = {
  previousKey: string;
  nextKey: string;
  nextSource: string;
};

/**
 * Increment `KEY = "comedian-tracker:vN"` to `v(N+1)` and prepend the previous
 * key to `LEGACY_KEYS` in `src/lib/storage.ts`.
 */
export function bumpStorageSeedKey(source: string): SeedKeyBumpResult {
  const keyMatch = source.match(/const KEY = "(comedian-tracker:v(\d+))";/);
  if (!keyMatch) {
    throw new Error('Could not find `const KEY = "comedian-tracker:vN";` in storage.ts');
  }

  const previousKey = keyMatch[1];
  const currentVersion = Number.parseInt(keyMatch[2], 10);
  if (!Number.isFinite(currentVersion)) {
    throw new Error(`Invalid seed key version in "${previousKey}"`);
  }

  const nextKey = `comedian-tracker:v${currentVersion + 1}`;
  let nextSource = source.replace(
    `const KEY = "${previousKey}";`,
    `const KEY = "${nextKey}";`,
  );

  const legacyHeader = "const LEGACY_KEYS = [\n";
  const legacyIndex = nextSource.indexOf(legacyHeader);
  if (legacyIndex === -1) {
    throw new Error("Could not find `const LEGACY_KEYS = [` block in storage.ts");
  }

  const insertAt = legacyIndex + legacyHeader.length;
  const entryLine = `  "${previousKey}",\n`;
  if (!nextSource.slice(insertAt, insertAt + 80).includes(`"${previousKey}"`)) {
    nextSource =
      nextSource.slice(0, insertAt) + entryLine + nextSource.slice(insertAt);
  }

  return {
    previousKey,
    nextKey,
    nextSource,
  };
}
