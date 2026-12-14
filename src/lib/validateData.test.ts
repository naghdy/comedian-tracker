import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { validateSeedData } from "../../scripts/validate-data";
import { SEED_COMEDIANS, SEED_SHOWS } from "./seedData";
import { KEY, LEGACY_KEYS } from "./storage";
import type { Comedian, Show } from "../types";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function withTempFixture(
  setup: (dir: string) => void,
  fn: (dataDir: string, seedDataPath: string) => void,
) {
  const dir = mkdtempSync(join(tmpdir(), "comedian-tracker-validate-"));
  try {
    setup(dir);
    fn(dir, join(dir, "seedData.ts"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("validateSeedData", () => {
  it("passes on the committed repository seed data", () => {
    const errors = validateSeedData({
      dataDir: join(root, "data"),
      seedDataPath: join(root, "src", "lib", "seedData.ts"),
      comedians: SEED_COMEDIANS,
      shows: SEED_SHOWS,
      storageKey: KEY,
      legacyKeys: LEGACY_KEYS,
    });
    assert.deepEqual(errors, []);
  });

  it("reports unimported *-shows.json files and missing shows", () => {
    const comedians: Comedian[] = [
      { id: "alice", name: "Alice", color: "#fff" },
    ];
    const shows: Show[] = [
      {
        id: "al-2027-01-01-austin",
        comedianId: "alice",
        title: "Alice Live",
        venue: "Paramount",
        city: "Austin",
        date: "2027-01-01",
        source: "listed",
      },
    ];

    withTempFixture(
      (dir) => {
        writeFileSync(join(dir, "shows.json"), JSON.stringify({ shows }));
        writeFileSync(
          join(dir, "test-shows.json"),
          JSON.stringify({
            shows: [
              {
                id: "unimported-2027-01-02-austin",
                comedianId: "alice",
                title: "Test",
                venue: "Club",
                city: "Austin",
                date: "2027-01-02",
                source: "listed",
              },
            ],
          }),
        );
        writeFileSync(
          join(dir, "seedData.ts"),
          `import showSeed from "../../data/shows.json";\n`,
        );
      },
      (dataDir, seedDataPath) => {
        const errors = validateSeedData({
          dataDir,
          seedDataPath,
          comedians,
          shows,
          storageKey: "comedian-tracker:v99",
          legacyKeys: ["comedian-tracker:v98"],
        });
        assert.ok(
          errors.some((e) => e.includes("data/test-shows.json") && e.includes("not imported")),
          `Expected unimported file error, got: ${errors.join("; ")}`,
        );
        assert.ok(
          errors.some((e) => e.includes("unimported-2027-01-02-austin")),
          `Expected missing show ID error, got: ${errors.join("; ")}`,
        );
      },
    );
  });

  it("collects all violations in a single run instead of stopping at the first", () => {
    const comedians: Comedian[] = [
      { id: "alice", name: "Alice", color: "#fff" },
      { id: "bob", name: "", color: "" },
    ];
    const shows: Show[] = [
      {
        id: "dup-id",
        comedianId: "alice",
        title: "Show 1",
        venue: "Club A",
        city: "Austin",
        date: "2027-02-10",
        source: "listed",
      },
      {
        id: "dup-id",
        comedianId: "alice",
        title: "Show 2",
        venue: "Club B",
        city: "Austin",
        date: "2027-02-10",
        source: "listed",
      },
      {
        id: "bad-show",
        comedianId: "ghost-comedian",
        title: "",
        venue: "Nowhere Hall",
        city: "Atlantis-Not-A-Real-City",
        date: "2027-02-30",
        source: "listed",
      },
    ];

    withTempFixture(
      (dir) => {
        writeFileSync(join(dir, "shows.json"), JSON.stringify({ shows }));
        writeFileSync(
          join(dir, "seedData.ts"),
          `import showSeed from "../../data/shows.json";\n`,
        );
      },
      (dataDir, seedDataPath) => {
        const errors = validateSeedData({
          dataDir,
          seedDataPath,
          comedians,
          shows,
          storageKey: "comedian-tracker:v22",
          legacyKeys: ["comedian-tracker:v22", "comedian-tracker:v21"],
        });

        assert.ok(errors.some((e) => e.includes('Comedian bob') && e.includes('"name"')));
        assert.ok(errors.some((e) => e.includes('Comedian bob') && e.includes('"color"')));
        assert.ok(errors.some((e) => e.includes('Duplicate show ID "dup-id"')));
        assert.ok(errors.some((e) => e.includes('Multiple listed shows for comedian "alice" on 2027-02-10')));
        assert.ok(errors.some((e) => e.includes('unknown comedianId "ghost-comedian"')));
        assert.ok(errors.some((e) => e.includes('Show bad-show') && e.includes('"title"')));
        assert.ok(errors.some((e) => e.includes('Show bad-show') && e.includes('invalid date "2027-02-30"')));
        assert.ok(errors.some((e) => e.includes('Atlantis-Not-A-Real-City')));
        assert.ok(errors.some((e) => e.includes('Storage KEY "comedian-tracker:v22" must not appear in LEGACY_KEYS')));
      },
    );
  });

  it("rejects empty storage KEY", () => {
    withTempFixture(
      (dir) => {
        writeFileSync(join(dir, "shows.json"), JSON.stringify({ shows: [] }));
        writeFileSync(
          join(dir, "seedData.ts"),
          `import showSeed from "../../data/shows.json";\n`,
        );
      },
      (dataDir, seedDataPath) => {
        const errors = validateSeedData({
          dataDir,
          seedDataPath,
          comedians: [],
          shows: [],
          storageKey: "   ",
          legacyKeys: [],
        });
        assert.equal(errors.length, 1);
        assert.match(errors[0], /Storage KEY/);
      },
    );
  });
});
