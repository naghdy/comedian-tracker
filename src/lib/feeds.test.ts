import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Comedian, Show } from "../types";
import {
  atomFeedXml,
  calendarIcs,
  calendarPath,
  escapeIcsText,
  escapeXml,
  feedPath,
  foldIcsLine,
  showUid,
  subscriptionLinks,
  webcalUrl,
} from "./feeds";

const ricky: Comedian = {
  id: "ricky-gervais",
  name: "Ricky Gervais",
  color: "#e2b93b",
  tourUrl: "https://example.com/ricky",
};
const theo: Comedian = {
  id: "theo-von",
  name: "Theo Von",
  color: "#a8a29e",
  tourUrl: "https://example.com/theo",
};
const roster = [ricky, theo];

function show(partial: Partial<Show> & Pick<Show, "id" | "date">): Show {
  return {
    comedianId: "ricky-gervais",
    title: "Ricky Gervais: Legend",
    venue: "Utilita Arena",
    city: "Sheffield",
    region: "England",
    country: "UK",
    ...partial,
  };
}

const shows: Show[] = [
  show({ id: "past-1", date: "2026-11-01" }),
  show({
    id: "rg-2026-12-03-sheffield",
    date: "2026-12-03",
    time: "19:30",
    ticketUrl: "https://tickets.example/a?x=1&y=2",
  }),
  show({
    id: "rg-2027-01-05-guildford",
    date: "2027-01-05",
    venue: "G Live; Main Hall, West\\East",
    city: "Guildford",
  }),
  show({
    id: "rg-2027-01-06-late",
    date: "2027-01-06",
    time: "23:00",
    city: "Montréal",
    region: "QC",
    country: "CA",
    venue: "Théâtre Saint-Denis & Friends <Live>",
  }),
  show({ id: "sample-1", date: "2027-02-01", sample: true }),
];

describe("RFC 5545 helpers", () => {
  it("escapes backslashes, semicolons, commas, and newlines", () => {
    assert.equal(
      escapeIcsText("A\\B; C, D\nLine 2\r\nLine 3"),
      "A\\\\B\\; C\\, D\\nLine 2\\nLine 3",
    );
  });

  it("folds lines to at most 75 UTF-8 octets without breaking multi-byte chars", () => {
    const line = `SUMMARY:${"Montréal — ".repeat(12)}`;
    const folded = foldIcsLine(line);
    const parts = folded.split("\r\n");
    assert.ok(parts.length > 1);
    const enc = new TextEncoder();
    for (const part of parts) {
      assert.ok(enc.encode(part).length <= 75, `Line exceeded 75 bytes: ${enc.encode(part).length}`);
    }
    for (const part of parts.slice(1)) {
      assert.ok(part.startsWith(" "), "Continuation line must start with a space");
    }
    // Unfolding recovers the exact original string.
    assert.equal(folded.replace(/\r\n /g, ""), line);
  });

  it("formats stable UIDs from show id", () => {
    assert.equal(showUid("rg-2026-12-03-sheffield"), "rg-2026-12-03-sheffield@comediantracker.com");
    assert.equal(showUid(" id with spaces "), "id-with-spaces@comediantracker.com");
  });
});

describe("calendarIcs", () => {
  it("generates valid RFC 5545 output with CRLF endings, escaped text, timed & all-day events", () => {
    const ics = calendarIcs({
      shows,
      roster,
      today: "2026-11-26",
      updated: "2026-11-26",
      comedian: ricky,
    });

    assert.ok(ics.endsWith("\r\n"));
    assert.equal(ics.replace(/\r\n/g, "").includes("\n"), false, "Must use CRLF only");
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /VERSION:2\.0\r\n/);
    assert.match(ics, /X-WR-CALNAME:Ricky Gervais Tour Dates\r\n/);

    // Excludes past and sample shows.
    assert.doesNotMatch(ics, /past-1@comediantracker\.com/);
    assert.doesNotMatch(ics, /sample-1@comediantracker\.com/);

    // Includes stable UIDs for upcoming verified shows.
    const unfolded = ics.replace(/\r\n /g, "");
    assert.match(unfolded, /UID:rg-2026-12-03-sheffield@comediantracker\.com/);
    assert.match(unfolded, /DTSTART:20261203T193000/);
    assert.match(unfolded, /DTEND:20261203T213000/);

    // Untimed show uses all-day VALUE=DATE with next-day exclusive DTEND and escapes punctuation.
    assert.match(unfolded, /DTSTART;VALUE=DATE:20270105/);
    assert.match(unfolded, /DTEND;VALUE=DATE:20270106/);
    assert.match(unfolded, /LOCATION:G Live\\; Main Hall\\, West\\\\East\\, Guildford\\, England/);

    // Late-night timed show rolls DTEND over to next day.
    assert.match(unfolded, /DTSTART:20270106T230000/);
    assert.match(unfolded, /DTEND:20270107T010000/);

    // Every folded line is <= 75 UTF-8 bytes.
    const enc = new TextEncoder();
    for (const line of ics.split("\r\n")) {
      assert.ok(enc.encode(line).length <= 75, `Line exceeded 75 bytes: ${line}`);
    }
  });

  it("produces a valid empty VCALENDAR for resting comedians with zero shows", () => {
    const ics = calendarIcs({
      shows,
      roster,
      today: "2026-11-26",
      updated: "2026-11-26",
      comedian: theo,
    });
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /X-WR-CALNAME:Theo Von Tour Dates\r\n/);
    assert.match(ics, /END:VCALENDAR\r\n$/);
    assert.doesNotMatch(ics, /BEGIN:VEVENT/);
  });

  it("generates city-scoped VCALENDAR feeds including canonical alias matches and empty cities", () => {
    const sheffield = { city: "Sheffield", slug: "sheffield" };
    const ics = calendarIcs({
      shows,
      roster,
      today: "2026-11-26",
      updated: "2026-11-26",
      city: sheffield,
    });
    assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
    assert.match(ics, /X-WR-CALNAME:Sheffield Comedy Shows\r\n/);
    const unfolded = ics.replace(/\r\n /g, "");
    assert.match(unfolded, /UID:rg-2026-12-03-sheffield@comediantracker\.com/);
    assert.doesNotMatch(unfolded, /rg-2027-01-05-guildford/);
    assert.doesNotMatch(unfolded, /past-1@comediantracker\.com/);

    const emptyCity = { city: "Aberdeen", slug: "aberdeen" };
    const emptyIcs = calendarIcs({
      shows,
      roster,
      today: "2026-11-26",
      updated: "2026-11-26",
      city: emptyCity,
    });
    assert.match(emptyIcs, /^BEGIN:VCALENDAR\r\n/);
    assert.match(emptyIcs, /X-WR-CALNAME:Aberdeen Comedy Shows\r\n/);
    assert.match(emptyIcs, /END:VCALENDAR\r\n$/);
    assert.doesNotMatch(emptyIcs, /BEGIN:VEVENT/);
  });
});

describe("atomFeedXml", () => {
  it("escapes XML special characters", () => {
    assert.equal(escapeXml(`A & B <"C"> 'D'`), "A &amp; B &lt;&quot;C&quot;&gt; &apos;D&apos;");
  });

  it("generates a valid Atom 1.0 feed with canonical URLs and escaped entries", () => {
    const xml = atomFeedXml({
      shows,
      roster,
      today: "2026-11-26",
      updated: "2026-11-26",
    });

    assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.match(xml, /<feed xmlns="http:\/\/www\.w3\.org\/2005\/Atom">/);
    assert.match(xml, /<id>https:\/\/comediantracker\.com\/feed\.xml<\/id>/);
    assert.match(xml, /<link href="https:\/\/comediantracker\.com\/feed\.xml" rel="self" type="application\/atom\+xml" \/>/);
    assert.match(xml, /<updated>2026-11-26T00:00:00Z<\/updated>/);
    assert.equal(xml.match(/<entry>/g)?.length, 3);
    assert.match(xml, /https:\/\/tickets\.example\/a\?x=1&amp;y=2/);
    assert.match(xml, /Théâtre Saint-Denis &amp; Friends &lt;Live&gt;/);
    assert.doesNotMatch(xml, /past-1/);
    assert.doesNotMatch(xml, /sample-1/);
  });

  it("produces a valid empty Atom feed for resting comedians", () => {
    const xml = atomFeedXml({
      shows,
      roster,
      today: "2026-11-26",
      updated: "2026-11-26",
      comedian: theo,
    });
    assert.match(xml, /<id>https:\/\/comediantracker\.com\/comedians\/theo-von\/feed\.xml<\/id>/);
    assert.match(xml, /<title>Theo Von Tour Dates — Comedian Tracker<\/title>/);
    assert.doesNotMatch(xml, /<entry>/);
    assert.match(xml, /<\/feed>\n$/);
  });

  it("generates city-scoped Atom 1.0 feeds for populated and empty cities", () => {
    const sheffield = { city: "Sheffield", slug: "sheffield" };
    const xml = atomFeedXml({
      shows,
      roster,
      today: "2026-11-26",
      updated: "2026-11-26",
      city: sheffield,
      cityIndexed: true,
    });
    assert.match(xml, /<id>https:\/\/comediantracker\.com\/cities\/sheffield\/feed\.xml<\/id>/);
    assert.match(xml, /<title>Sheffield Comedy Shows — Comedian Tracker<\/title>/);
    assert.match(xml, /<link href="https:\/\/comediantracker\.com\/cities\/sheffield\/feed\.xml" rel="self" type="application\/atom\+xml" \/>/);
    assert.match(xml, /<link href="https:\/\/comediantracker\.com\/cities\/sheffield\/" rel="alternate" type="text\/html" \/>/);
    assert.equal(xml.match(/<entry>/g)?.length, 1);

    const aberdeen = { city: "Aberdeen", slug: "aberdeen" };
    const emptyXml = atomFeedXml({
      shows,
      roster,
      today: "2026-11-26",
      updated: "2026-11-26",
      city: aberdeen,
      cityIndexed: false,
    });
    assert.match(emptyXml, /<id>https:\/\/comediantracker\.com\/cities\/aberdeen\/feed\.xml<\/id>/);
    assert.match(emptyXml, /<title>Aberdeen Comedy Shows — Comedian Tracker<\/title>/);
    assert.match(emptyXml, /<link href="https:\/\/comediantracker\.com\/\?city=Aberdeen" rel="alternate" type="text\/html" \/>/);
    assert.doesNotMatch(emptyXml, /<entry>/);
    assert.match(emptyXml, /<\/feed>\n$/);
  });
});

describe("subscriptionLinks and path helpers", () => {
  it("builds comedian, city, and global paths and webcal URLs", () => {
    assert.equal(feedPath(), "/feed.xml");
    assert.equal(feedPath("ricky-gervais"), "/comedians/ricky-gervais/feed.xml");
    assert.equal(feedPath({ citySlug: "new-york" }), "/cities/new-york/feed.xml");
    assert.equal(calendarPath({ citySlug: "new-york" }), "/cities/new-york/calendar.ics");
    assert.equal(webcalUrl({ citySlug: "new-york" }), "webcal://comediantracker.com/cities/new-york/calendar.ics");
  });

  it("scopes links to city, single comedian, or falls back to all comics", () => {
    const all = subscriptionLinks(null);
    assert.equal(all.scope, "all");
    assert.equal(all.label, null);
    assert.equal(all.webcalUrl, "webcal://comediantracker.com/calendar.ics");
    assert.equal(all.icsHref, "calendar.ics");
    assert.equal(all.atomHref, "feed.xml");

    const one = subscriptionLinks(ricky);
    assert.equal(one.scope, "comedian");
    assert.equal(one.label, "Ricky Gervais");
    assert.equal(one.webcalUrl, "webcal://comediantracker.com/comedians/ricky-gervais/calendar.ics");
    assert.equal(one.icsHref, "comedians/ricky-gervais/calendar.ics");
    assert.equal(one.atomHref, "comedians/ricky-gervais/feed.xml");

    const london = { city: "London", slug: "london" };
    const cityOnly = subscriptionLinks({ comedian: null, city: london });
    assert.equal(cityOnly.scope, "city");
    assert.equal(cityOnly.label, "London");
    assert.equal(cityOnly.webcalUrl, "webcal://comediantracker.com/cities/london/calendar.ics");
    assert.equal(cityOnly.icsHref, "cities/london/calendar.ics");
    assert.equal(cityOnly.icsDownloadName, "london-comedy-shows.ics");
    assert.equal(cityOnly.atomHref, "cities/london/feed.xml");

    // When both a comedian and a canonical city are active, city feed is the closest live feed.
    const both = subscriptionLinks({ comedian: ricky, city: london });
    assert.equal(both.scope, "city");
    assert.equal(both.label, "London");
    assert.equal(both.webcalUrl, "webcal://comediantracker.com/cities/london/calendar.ics");

    // When city is unresolved (null) and comedian is single, falls back to comedian feed.
    const comedianFallback = subscriptionLinks({ comedian: ricky, city: null });
    assert.equal(comedianFallback.scope, "comedian");
    assert.equal(comedianFallback.label, "Ricky Gervais");

    // When neither single comedian nor canonical city is resolved, falls back to global.
    const globalFallback = subscriptionLinks({ comedian: null, city: null });
    assert.equal(globalFallback.scope, "all");
    assert.equal(globalFallback.label, null);
  });
});
