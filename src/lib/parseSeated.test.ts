import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { convertUtcToLocal, parseSeatedTour } from "./parseSeated";

describe("convertUtcToLocal", () => {
  it("converts UTC timestamps to local date and 24-hour time using IANA timezone", () => {
    // 2027-02-13T00:00:00Z is 2027-02-12 19:00 EST (America/New_York)
    assert.deepEqual(
      convertUtcToLocal("2027-02-13T00:00:00Z", "America/New_York"),
      { date: "2027-02-12", time: "19:00" },
    );
    // 2027-05-22T15:00:00Z is 2027-05-22 17:00 CEST (Europe/Paris)
    assert.deepEqual(
      convertUtcToLocal("2027-05-22T15:00:00Z", "Europe/Paris"),
      { date: "2027-05-22", time: "17:00" },
    );
  });

  it("applies fixed UTC offset overrides (e.g. Alberta UTC-7)", () => {
    // 2027-01-18T02:00:00Z at UTC-7 (-420m) is 2027-01-17 19:00
    assert.deepEqual(
      convertUtcToLocal("2027-01-18T02:00:00Z", "America/Edmonton", {
        "America/Edmonton": -420,
      }),
      { date: "2027-01-17", time: "19:00" },
    );
  });

  it("returns null for invalid or missing timestamps", () => {
    assert.equal(convertUtcToLocal("", "America/New_York"), null);
    assert.equal(convertUtcToLocal("Jan 17", "America/New_York"), null);
  });
});

describe("parseSeatedTour", () => {
  it("collapses multiple shows on the same local night to the earliest start time", () => {
    const payload = {
      included: [
        {
          id: "late-show",
          type: "tour-events",
          attributes: {
            "starts-at": "2027-01-17T03:30:00Z",
            timezone: "America/Edmonton",
            "venue-name": "River Cree Resort & Casino",
            "formatted-address": "Enoch, AB",
          },
        },
        {
          id: "early-show",
          type: "tour-events",
          attributes: {
            "starts-at": "2027-01-17T01:00:00Z",
            timezone: "America/Edmonton",
            "venue-name": "River Cree Resort & Casino",
            "formatted-address": "Enoch, AB",
          },
        },
        {
          id: "cancelled-show",
          type: "tour-events",
          attributes: {
            "starts-at": "2027-01-19T02:00:00Z",
            timezone: "America/Edmonton",
            "venue-name": "Cancelled Room",
            "formatted-address": "Calgary, AB",
            status: "cancelled",
          },
        },
        {
          id: "bad-date",
          type: "tour-events",
          attributes: {
            "starts-at": "TBA",
            timezone: "America/New_York",
            "venue-name": "Mystery Venue",
            "formatted-address": "New York, NY",
          },
        },
      ],
    };

    const result = parseSeatedTour(payload, {
      title: "Morgan Jay",
      timezoneOffsets: { "America/Edmonton": -420 },
      cityOverrides: { "River Cree Resort & Casino": "Edmonton" },
    });

    assert.equal(result.nights.length, 1);
    assert.deepEqual(result.nights[0], {
      date: "2027-01-16",
      time: "18:00",
      title: "Morgan Jay",
      venue: "River Cree Resort & Casino",
      city: "Edmonton",
      region: "AB",
      country: "Canada",
      ticketUrl: "https://link.seated.com/early-show",
    });
    assert.equal(result.skipped.length, 1);
    assert.match(result.skipped[0], /bad-date/);
  });

  it("applies titleByYear for multi-year tours (e.g. Jeff Arcuri)", () => {
    const payload = {
      included: [
        {
          id: "evt-2026",
          type: "tour-events",
          attributes: {
            "starts-at": "2026-12-18T02:00:00Z",
            timezone: "America/Denver",
            "venue-name": "Comedy Works",
            "formatted-address": "Denver, CO",
          },
        },
        {
          id: "evt-2027",
          type: "tour-events",
          attributes: {
            "starts-at": "2027-06-07T00:00:00Z",
            timezone: "America/New_York",
            "venue-name": "Beacon Theatre",
            "formatted-address": "New York, NY",
          },
        },
      ],
    };

    const result = parseSeatedTour(payload, {
      title: "Jeff Arcuri",
      titleByYear: {
        "2026": "Jeff Arcuri: Fresh Cut",
        "2027": "Jeff Arcuri: The Road Trip Tour",
      },
    });

    assert.equal(result.nights.length, 2);
    assert.equal(result.nights[0].date, "2026-12-17");
    assert.equal(result.nights[0].title, "Jeff Arcuri: Fresh Cut");
    assert.equal(result.nights[1].date, "2027-06-06");
    assert.equal(result.nights[1].title, "Jeff Arcuri: The Road Trip Tour");
  });
});
