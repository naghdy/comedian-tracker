import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gaMeasurementId, initGoogleAnalytics, trackTicketClick } from "./analytics";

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

describe("trackTicketClick", () => {
  it("returns false safely when window or gtag is unavailable", () => {
    assert.equal(
      trackTicketClick({
        comedianId: "ricky-gervais",
        showDate: "2026-12-10",
        destinationDomain: "ticketmaster.com",
        linkType: "primary",
      }),
      false,
    );
  });

  it("sends a structured outbound_ticket_click event when gtag is present", () => {
    const calls: unknown[][] = [];
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: {
        gtag: (...args: unknown[]) => {
          calls.push(args);
        },
      },
      configurable: true,
    });
    try {
      const sent = trackTicketClick({
        comedianId: "ricky-gervais",
        showDate: "2026-12-10",
        destinationDomain: "seatgeek.com",
        linkType: "resale",
      });
      assert.equal(sent, true);
      assert.deepEqual(calls, [
        [
          "event",
          "outbound_ticket_click",
          {
            comedian_id: "ricky-gervais",
            show_date: "2026-12-10",
            destination_domain: "seatgeek.com",
            link_type: "resale",
            transport_type: "beacon",
          },
        ],
      ]);
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: originalWindow,
        configurable: true,
      });
    }
  });
});
