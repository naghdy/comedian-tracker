import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bumpStorageSeedKey } from "./seedKeyBump";

describe("bumpStorageSeedKey", () => {
  it("increments KEY and prepends the previous key to LEGACY_KEYS", () => {
    const sample = [
      'const KEY = "comedian-tracker:v23";',
      "const LEGACY_KEYS = [",
      '  "comedian-tracker:v22",',
      '  "comedian-tracker:v21",',
      "];",
    ].join("\n");

    const result = bumpStorageSeedKey(sample);
    assert.equal(result.previousKey, "comedian-tracker:v23");
    assert.equal(result.nextKey, "comedian-tracker:v24");
    assert.equal(
      result.nextSource,
      [
        'const KEY = "comedian-tracker:v24";',
        "const LEGACY_KEYS = [",
        '  "comedian-tracker:v23",',
        '  "comedian-tracker:v22",',
        '  "comedian-tracker:v21",',
        "];",
      ].join("\n"),
    );
  });

  it("throws when KEY declaration is missing", () => {
    assert.throws(() => bumpStorageSeedKey("const FOO = 1;"), /Could not find/);
  });
});
