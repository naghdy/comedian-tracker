import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alertFormAction, buildAlertTags } from "./alerts";

describe("alertFormAction", () => {
  it("accepts a valid https endpoint URL", () => {
    assert.equal(
      alertFormAction("  https://buttondown.com/api/emails/embed-subscribe/comediantracker  "),
      "https://buttondown.com/api/emails/embed-subscribe/comediantracker",
    );
  });

  it("rejects empty, non-https, or malformed URLs", () => {
    assert.equal(alertFormAction(undefined), null);
    assert.equal(alertFormAction(null), null);
    assert.equal(alertFormAction(""), null);
    assert.equal(alertFormAction("   "), null);
    assert.equal(alertFormAction("http://example.com/subscribe"), null);
    assert.equal(alertFormAction("javascript:alert(1)"), null);
    assert.equal(alertFormAction("not-a-url"), null);
  });
});

describe("buildAlertTags", () => {
  it("falls back to weekly-digest when no specific tags are provided", () => {
    assert.deepEqual(buildAlertTags(), ["weekly-digest"]);
    assert.deepEqual(buildAlertTags({ city: "   " }), ["weekly-digest"]);
  });

  it("includes comedian, city, and trip window tags when provided", () => {
    assert.deepEqual(buildAlertTags({ comedianId: "theo-von" }), ["comedian:theo-von"]);
    assert.deepEqual(buildAlertTags({ city: " Reykjavik " }), ["city:Reykjavik"]);
    assert.deepEqual(
      buildAlertTags({ city: "Reykjavik", tripWindow: "2026-12-10/2026-12-17" }),
      ["city:Reykjavik", "trip:2026-12-10/2026-12-17"],
    );
  });
});
