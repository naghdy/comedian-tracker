import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  generateSeedManifest,
  isShowSeedFileName,
  sortShowFileNames,
  toImportIdentifier,
} from "./seedManifest";

describe("seedManifest", () => {
  it("identifies shows.json and *-shows.json files only", () => {
    assert.equal(isShowSeedFileName("shows.json"), true);
    assert.equal(isShowSeedFileName("morgan-jay-shows.json"), true);
    assert.equal(isShowSeedFileName("cities.json"), false);
    assert.equal(isShowSeedFileName("comedians.json"), false);
    assert.equal(isShowSeedFileName("venue-pages.json"), false);
  });

  it("sorts show file names deterministically and filters non-show files", () => {
    assert.deepEqual(
      sortShowFileNames([
        "zarna-garg-shows.json",
        "cities.json",
        "shows.json",
        "aaron-chen-shows.json",
        "comedians.json",
        "morgan-jay-shows.json",
      ]),
      [
        "aaron-chen-shows.json",
        "morgan-jay-shows.json",
        "shows.json",
        "zarna-garg-shows.json",
      ],
    );
  });

  it("converts filenames into valid camelCase ES import identifiers", () => {
    assert.equal(toImportIdentifier("shows.json"), "shows");
    assert.equal(toImportIdentifier("morgan-jay-shows.json"), "morganJayShows");
    assert.equal(toImportIdentifier("jimmy-o-yang-shows.json"), "jimmyOYangShows");
    assert.equal(toImportIdentifier("50-cent-shows.json"), "shows50CentShows");
  });

  it("generates deterministic static ES imports without import.meta.glob", () => {
    const first = generateSeedManifest([
      "shows.json",
      "morgan-jay-shows.json",
      "aaron-chen-shows.json",
    ]);
    const second = generateSeedManifest([
      "aaron-chen-shows.json",
      "shows.json",
      "morgan-jay-shows.json",
    ]);

    assert.equal(first, second);
    assert.ok(!first.includes("import.meta.glob"));
    assert.ok(first.includes('import aaronChenShows from "../../data/aaron-chen-shows.json";'));
    assert.ok(first.includes('import morganJayShows from "../../data/morgan-jay-shows.json";'));
    assert.ok(first.includes('import shows from "../../data/shows.json";'));
    assert.ok(first.includes('"aaron-chen-shows.json",'));
    assert.ok(first.includes("aaronChenShows as ShowSeedBundle,"));
  });
});
