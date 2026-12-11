import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatCheckedDate } from "./display";
import {
  CATALOG_LAST_CHECKED,
  COMEDIAN_LAST_CHECKED,
  extractFreshness,
} from "./seedData";
import type { Show } from "../types";

function stubShow(id: string, comedianId: string): Show {
  return {
    id,
    comedianId,
    title: comedianId,
    venue: "Club",
    city: "Austin",
    date: "2027-01-10",
    source: "listed",
  };
}

describe("seedData freshness metadata", () => {
  it("computes the latest generatedAt date across all 9 show JSON files", () => {
    assert.equal(CATALOG_LAST_CHECKED, "2026-12-07");
  });

  it("exposes per-comedian check dates from each show bundle", () => {
    assert.equal(COMEDIAN_LAST_CHECKED["ricky-gervais"], "2026-12-07");
    assert.equal(COMEDIAN_LAST_CHECKED["andrew-santino"], "2026-12-07");
    assert.equal(COMEDIAN_LAST_CHECKED["morgan-jay"], "2026-12-05");
    assert.equal(COMEDIAN_LAST_CHECKED["jeff-arcuri"], "2026-11-30");
    assert.equal(COMEDIAN_LAST_CHECKED["zarna-garg"], "2026-11-19");
  });

  it("extractFreshness picks the newest date per comedian and ignores missing generatedAt", () => {
    const result = extractFreshness([
      { generatedAt: "2026-11-10", shows: [stubShow("a1", "comic-a")] },
      { generatedAt: "2026-12-01", shows: [stubShow("a2", "comic-a"), stubShow("b1", "comic-b")] },
      { shows: [stubShow("c1", "comic-c")] },
    ]);
    assert.equal(result.latest, "2026-12-01");
    assert.deepEqual(result.byComedian, {
      "comic-a": "2026-12-01",
      "comic-b": "2026-12-01",
    });
  });

  it("formats ISO check dates for display", () => {
    assert.equal(formatCheckedDate("2026-12-07"), "Dec 7, 2026");
    assert.equal(formatCheckedDate("2027-01-05"), "Jan 5, 2027");
  });
});
