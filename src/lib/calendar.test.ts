import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Comedian, Show } from "../types";
import {
  comedianBacklink,
  escapeIcsText,
  foldIcsLine,
  formatShowIcs,
  formatShowsIcs,
  googleCalendarUrl,
  showIcsFilename,
} from "./calendar";

const jeff: Comedian = {
  id: "jeff-arcuri",
  name: "Jeff Arcuri",
  color: "#8cafff",
};

const zarn: Comedian = {
  id: "zarna-garg",
  name: "Zarna Garg",
  color: "#f5c542",
};

const timedShow: Show = {
  id: "ja-2026-12-17-boston",
  comedianId: "jeff-arcuri",
  title: "Jeff Arcuri: Whole Wide World",
  venue: "Wilbur Theatre",
  city: "Boston",
  region: "MA",
  country: "US",
  date: "2026-12-17",
  time: "19:00",
  ticketUrl: "https://tickets.example/jeff-boston",
};

const tbaShow: Show = {
  id: "zg-2027-01-23-portland",
  comedianId: "zarna-garg",
  title: "Zarna Garg",
  venue: "State Theatre; Main Hall, Mezzanine",
  city: "Portland",
  region: "ME",
  country: "US",
  date: "2027-01-23",
};

/** Unfolds RFC 5545 continuation lines (CRLF + space) for easy assertion. */
function unfold(ics: string): string {
  return ics.replace(/\r\n /g, "");
}

describe("escapeIcsText", () => {
  it("escapes backslashes, semicolons, commas, and newlines per RFC 5545", () => {
    assert.equal(
      escapeIcsText("Comedy\\Club; Room A, Floor 2\r\nLine 2\nLine 3"),
      "Comedy\\\\Club\\; Room A\\, Floor 2\\nLine 2\\nLine 3",
    );
  });
});

describe("foldIcsLine", () => {
  it("keeps short lines intact and folds long lines at 75 octets with CRLF + space", () => {
    const short = "SUMMARY:Jeff Arcuri";
    assert.equal(foldIcsLine(short), short);

    const long = `DESCRIPTION:${"Montréal, ".repeat(15)}`;
    const folded = foldIcsLine(long);
    assert.ok(folded.includes("\r\n "));
    for (const part of folded.split("\r\n")) {
      assert.ok(Buffer.byteLength(part, "utf8") <= 75, `line exceeded 75 octets: ${part}`);
    }
    assert.equal(unfold(folded), long);
  });
});

describe("formatShowIcs", () => {
  it("formats a timed show with CRLF endings, 2h duration, escaped fields, and backlink", () => {
    const ics = formatShowIcs(timedShow, jeff, { dtstamp: "20261210T000000Z" });
    assert.ok(ics.endsWith("\r\n"));
    assert.equal(ics.replace(/\r\n/g, "").includes("\n"), false);

    const flat = unfold(ics);
    assert.ok(flat.includes("BEGIN:VCALENDAR\r\n"));
    assert.ok(flat.includes("VERSION:2.0\r\n"));
    assert.ok(flat.includes("BEGIN:VEVENT\r\n"));
    assert.ok(flat.includes("UID:ja-2026-12-17-boston@comediantracker.com\r\n"));
    assert.ok(flat.includes("DTSTAMP:20261210T000000Z\r\n"));
    assert.ok(flat.includes("DTSTART:20261217T190000\r\n"));
    assert.ok(flat.includes("DTEND:20261217T210000\r\n"));
    assert.ok(flat.includes("SUMMARY:Jeff Arcuri: Whole Wide World\r\n"));
    assert.ok(flat.includes("LOCATION:Wilbur Theatre\\, Boston\\, MA\r\n"));
    assert.ok(flat.includes(`URL:${comedianBacklink("jeff-arcuri")}\r\n`));
    assert.ok(flat.includes("https://tickets.example/jeff-boston"));
    assert.ok(flat.includes("https://comediantracker.com/?comedian=jeff-arcuri"));
    assert.ok(flat.includes("END:VEVENT\r\n"));
    assert.ok(flat.includes("END:VCALENDAR\r\n"));
  });

  it("handles late-night midnight rollover cleanly", () => {
    const late: Show = { ...timedShow, date: "2026-12-31", time: "23:00" };
    const flat = unfold(formatShowIcs(late, jeff, { dtstamp: "20261210T000000Z" }));
    assert.ok(flat.includes("DTSTART:20261231T230000\r\n"));
    assert.ok(flat.includes("DTEND:20270101T010000\r\n"));
  });

  it("formats an all-day event when time is omitted / TBA", () => {
    const flat = unfold(formatShowIcs(tbaShow, zarn, { dtstamp: "20261210T000000Z" }));
    assert.ok(flat.includes("DTSTART;VALUE=DATE:20270123\r\n"));
    assert.ok(flat.includes("DTEND;VALUE=DATE:20270124\r\n"));
    assert.ok(flat.includes("SUMMARY:Zarna Garg\r\n"));
    assert.ok(flat.includes("LOCATION:State Theatre\\; Main Hall\\, Mezzanine\\, Portland\\, ME\r\n"));
    assert.ok(flat.includes("URL:https://comediantracker.com/?comedian=zarna-garg\r\n"));
  });
});

describe("formatShowsIcs", () => {
  it("exports multiple shows in one VCALENDAR with optional calendar name", () => {
    const ics = formatShowsIcs(
      [timedShow, tbaShow],
      { "jeff-arcuri": jeff, "zarna-garg": zarn },
      { calName: "Saved Shows, 2026", dtstamp: "20261210T000000Z" },
    );
    const flat = unfold(ics);
    assert.ok(flat.includes("X-WR-CALNAME:Saved Shows\\, 2026\r\n"));
    assert.equal(flat.match(/BEGIN:VEVENT/g)?.length, 2);
    assert.equal(flat.match(/END:VEVENT/g)?.length, 2);
  });
});

describe("googleCalendarUrl", () => {
  it("builds valid Google Calendar URLs for timed and all-day events", () => {
    const timed = new URL(googleCalendarUrl(timedShow, jeff));
    assert.equal(timed.origin, "https://calendar.google.com");
    assert.equal(timed.searchParams.get("action"), "TEMPLATE");
    assert.equal(timed.searchParams.get("text"), "Jeff Arcuri: Whole Wide World");
    assert.equal(timed.searchParams.get("dates"), "20261217T190000/20261217T210000");
    assert.equal(timed.searchParams.get("location"), "Wilbur Theatre, Boston, MA");
    assert.ok(timed.searchParams.get("details")?.includes("https://comediantracker.com/?comedian=jeff-arcuri"));

    const allDay = new URL(googleCalendarUrl(tbaShow, zarn));
    assert.equal(allDay.searchParams.get("dates"), "20270123/20270124");
    assert.equal(allDay.searchParams.get("text"), "Zarna Garg");
  });
});

describe("showIcsFilename", () => {
  it("creates a clean slugged filename", () => {
    assert.equal(showIcsFilename(timedShow, jeff), "jeff-arcuri-2026-12-17-boston.ics");
  });
});

describe("iCalendar injection hardening", () => {
  it("strips embedded CR and LF characters in foldIcsLine", () => {
    const folded = foldIcsLine("SUMMARY:Hello\r\nX-INJECTED-FOLD:canary\nNext");
    assert.equal(folded.includes("\r\nX-INJECTED-"), false);
    assert.equal(folded.includes("\n"), false);
    assert.equal(folded, "SUMMARY:HelloX-INJECTED-FOLD:canaryNext");
  });

  it("never emits injected property lines from show.id, show.date, or opts.dtstamp", () => {
    const injectedIdIcs = formatShowIcs(
      { ...timedShow, id: "a\r\nX-INJECTED-UID:canary\x00" },
      jeff,
      { dtstamp: "20261210T000000Z" },
    );
    const injectedIdLines = unfold(injectedIdIcs).split("\r\n");
    assert.equal(
      injectedIdLines.some((line) => line.startsWith("X-INJECTED-")),
      false,
    );
    assert.equal(injectedIdIcs.includes("\x00"), false);

    const injectedDtstampIcs = formatShowIcs(timedShow, jeff, {
      dtstamp: "20261210T000000Z\r\nX-INJECTED-DTSTAMP:canary",
    });
    const injectedDtstampLines = unfold(injectedDtstampIcs).split("\r\n");
    assert.equal(
      injectedDtstampLines.some((line) => line.startsWith("X-INJECTED-")),
      false,
    );
    assert.ok(
      injectedDtstampLines.some((line) => /^DTSTAMP:\d{8}T\d{6}Z$/.test(line)),
      "falls back to a valid RFC 5545 DTSTAMP",
    );

    const injectedTimedDateIcs = formatShowIcs(
      { ...timedShow, date: "2099-01-01\r\nX-INJECTED-DATE:canary" },
      jeff,
      { dtstamp: "20261210T000000Z" },
    );
    const injectedAllDayDateIcs = formatShowIcs(
      { ...tbaShow, date: "2099-01-01\r\nX-INJECTED-ALLDAY:canary" },
      zarn,
      { dtstamp: "20261210T000000Z" },
    );

    for (const ics of [injectedTimedDateIcs, injectedAllDayDateIcs]) {
      const lines = unfold(ics).split("\r\n");
      assert.equal(
        lines.some((line) => line.startsWith("X-INJECTED-")),
        false,
      );
      assert.equal(ics.includes("NaN"), false);
      assert.equal(ics.includes("BEGIN:VEVENT"), false);
      assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
      assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
    }
  });

  it("omits invalid-date shows while keeping valid shows in formatShowsIcs", () => {
    const ics = formatShowsIcs(
      [
        timedShow,
        { ...tbaShow, id: "bad-date", date: "2099-02-30" },
        { ...timedShow, id: "bad-id\r\nX-INJECTED-MULTI:canary", date: "2099-01-01\r\nX-INJECTED-DATE2:canary" },
      ],
      { "jeff-arcuri": jeff, "zarna-garg": zarn },
      { dtstamp: "20261210T000000Z" },
    );
    const flat = unfold(ics);
    assert.equal(flat.match(/BEGIN:VEVENT/g)?.length, 1);
    assert.equal(
      flat.split("\r\n").some((line) => line.startsWith("X-INJECTED-")),
      false,
    );
  });

  it("handles malformed dates safely in googleCalendarUrl", () => {
    const url = new URL(
      googleCalendarUrl({ ...tbaShow, date: "2099-01-01\r\nX-INJECTED:1" }, zarn),
    );
    assert.equal(url.origin, "https://calendar.google.com");
    assert.equal(url.searchParams.get("dates"), null);
  });
});
