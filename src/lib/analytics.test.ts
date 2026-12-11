import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gaMeasurementId, initGoogleAnalytics, trackAlertSignup } from "./analytics";

describe("gaMeasurementId", () => {
  it("accepts a GA4 measurement ID", () => {
    assert.equal(gaMeasurementId("G-ABC123XYZ9"), "G-ABC123XYZ9");
    assert.equal(gaMeasurementId("  g-abc123  "), "G-ABC123");
  });

  it("rejects empty or malformed values", () => {
    assert.equal(gaMeasurementId(undefined), null);
    assert.equal(gaMeasurementId(""), null);
    assert.equal(gaMeasurementId("UA-12345-1"), null);
    assert.equal(gaMeasurementId("G-"), null);
    assert.equal(gaMeasurementId("G-abc\"><script>"), null);
  });
});

describe("initGoogleAnalytics", () => {
  it("does nothing when disabled or without an ID", () => {
    assert.equal(initGoogleAnalytics("G-ABC123", false), false);
    assert.equal(initGoogleAnalytics("", true), false);
    assert.equal(initGoogleAnalytics(undefined, true), false);
  });
});

describe("trackAlertSignup", () => {
  it("returns false when gtag is absent", () => {
    assert.equal(trackAlertSignup({ source: "footer" }, {}), false);
  });

  it("sends an alert_signup event without any email field", () => {
    const calls: unknown[][] = [];
    const fakeWin = {
      gtag: (...args: unknown[]) => {
        calls.push(args);
      },
    };
    const ok = trackAlertSignup(
      { source: "trip_checker", city: "Reykjavik", hasTripWindow: true },
      fakeWin,
    );
    assert.equal(ok, true);
    assert.deepEqual(calls, [
      [
        "event",
        "alert_signup",
        {
          signup_source: "trip_checker",
          city: "Reykjavik",
          has_trip_window: true,
        },
      ],
    ]);
  });
});
