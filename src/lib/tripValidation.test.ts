import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { validateTripForm } from "./tripValidation";

describe("validateTripForm", () => {
  it("flags an empty or whitespace-only city and focuses city first", () => {
    const empty = validateTripForm({
      city: "",
      start: "2026-12-10",
      end: "2026-12-17",
    });
    assert.equal(empty.firstInvalidField, "city");
    assert.equal(empty.errors.city, "Enter a city to check who is playing.");
    assert.equal(empty.errors.start, undefined);
    assert.equal(empty.errors.end, undefined);

    const spaces = validateTripForm({
      city: "   ",
      start: "2026-12-10",
      end: "2026-12-17",
    });
    assert.equal(spaces.firstInvalidField, "city");
    assert.equal(spaces.errors.city, "Enter a city to check who is playing.");
  });

  it("flags missing start and end dates in DOM order", () => {
    const missingBoth = validateTripForm({
      city: "Houston",
      start: "",
      end: "",
    });
    assert.equal(missingBoth.firstInvalidField, "start");
    assert.equal(missingBoth.errors.city, undefined);
    assert.equal(missingBoth.errors.start, "Choose a start date.");
    assert.equal(missingBoth.errors.end, "Choose an end date.");

    const missingEnd = validateTripForm({
      city: "Houston",
      start: "2026-12-10",
      end: "",
    });
    assert.equal(missingEnd.firstInvalidField, "end");
    assert.equal(missingEnd.errors.end, "Choose an end date.");
  });

  it("returns no errors when all fields are filled", () => {
    const valid = validateTripForm({
      city: "Houston",
      start: "2026-12-10",
      end: "2026-12-17",
    });
    assert.equal(valid.firstInvalidField, null);
    assert.deepEqual(valid.errors, {});
  });
});
