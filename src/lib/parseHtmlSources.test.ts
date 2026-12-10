import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractTourHtml } from "./parseHtmlSources";

describe("extractTourHtml", () => {
  it("extracts ComedyEvent JSON-LD and collapses two shows on the same night to the earliest time", () => {
    const html = `
      <html>
        <head>
          <script type="application/ld+json">
            [
              {
                "@type": "ComedyEvent",
                "name": "Chris D'Elia",
                "startDate": "2027-05-01T21:00:00",
                "location": {
                  "@type": "Place",
                  "name": "Comix Roadhouse",
                  "address": { "addressLocality": "Uncasville", "addressRegion": "CT", "addressCountry": "United States" }
                },
                "offers": { "url": "https://example.com/late" }
              },
              {
                "@type": "ComedyEvent",
                "name": "Chris D'Elia",
                "startDate": "2027-05-01T18:00:00",
                "location": {
                  "@type": "Place",
                  "name": "Comix Roadhouse",
                  "address": { "addressLocality": "Uncasville", "addressRegion": "CT", "addressCountry": "United States" }
                },
                "offers": { "url": "https://example.com/early" }
              }
            ]
          </script>
        </head>
      </html>
    `;

    const result = extractTourHtml("chris-delia", html, { title: "Chris D'Elia" });
    assert.equal(result.nights.length, 1);
    assert.deepEqual(result.nights[0], {
      date: "2027-05-01",
      time: "18:00",
      title: "Chris D'Elia",
      venue: "Comix Roadhouse",
      city: "Uncasville",
      region: "CT",
      country: "US",
      ticketUrl: "https://example.com/early",
    });
    assert.equal(result.skippedAmbiguous.length, 0);
  });

  it("extracts explicit-year tour rows and skips yearless rows without guessing", () => {
    const html = `
      <div class="tour-list">
        <div class="tour-row">
          <span class="date">Sat, Jan 16, 2027 7:30 PM</span>
          <span class="venue">Funny Bone</span>
          <span class="city">Tampa, FL</span>
          <a href="https://tickets.example.com/tampa">Tickets</a>
        </div>
        <div class="tour-row">
          <span class="date">Fri, Feb 12</span>
          <span class="venue">Comedy Works</span>
          <span class="city">Denver, CO</span>
          <a href="https://tickets.example.com/denver">Tickets</a>
        </div>
      </div>
    `;

    const result = extractTourHtml("jimmy-o-yang", html, {
      title: "Jimmy O. Yang: Has No Friends Tour",
      requiresExplicitYear: true,
    });

    assert.equal(result.nights.length, 1);
    assert.equal(result.nights[0].date, "2027-01-16");
    assert.equal(result.nights[0].time, "19:30");
    assert.equal(result.nights[0].city, "Tampa");
    assert.equal(result.nights[0].region, "FL");
    assert.equal(result.nights[0].country, "US");
    assert.equal(result.skippedAmbiguous.length, 1);
    assert.match(result.skippedAmbiguous[0], /Missing explicit year/);
  });

  it("handles Theo Von's coming-soon page cleanly with zero nights and zero errors", () => {
    const html = `
      <main>
        <h1>Return of the Rat Tour</h1>
        <p>New tour dates are coming soon. Sign up for updates.</p>
      </main>
    `;
    const result = extractTourHtml("theo-von", html, {
      title: "Theo Von: Return of the Rat Tour",
    });
    assert.deepEqual(result.nights, []);
    assert.deepEqual(result.skippedAmbiguous, []);
    assert.equal(result.notes.length, 1);
  });
});
