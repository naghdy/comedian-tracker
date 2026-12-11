import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Comedian, Show } from "../types";
import {
  comedianPageHtml,
  comediansIndexHtml,
  eventJsonLd,
  homeHeadAndNoscript,
  jsonLdScript,
  notFoundHtml,
  sitemapXml,
  upcomingFor,
  yearsLabel,
} from "./seo";

const ricky: Comedian = { id: "ricky-gervais", name: "Ricky Gervais", color: "#e2b93b", tourUrl: "https://example.com/tour" };
const theo: Comedian = { id: "theo-von", name: "Theo Von", color: "#888" };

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
  show({ id: "past", date: "2026-11-01" }),
  show({ id: "a", date: "2026-12-03", time: "19:30", ticketUrl: "https://tickets.example/a" }),
  show({ id: "b", date: "2027-01-05", city: "Guildford" }),
  show({ id: "s", date: "2027-02-01", sample: true }),
];
const opts = { today: "2026-11-26" };

describe("upcomingFor", () => {
  it("keeps upcoming, non-sample nights for that comedian, in order", () => {
    assert.deepEqual(
      upcomingFor(shows, "ricky-gervais", opts.today).map((s) => s.id),
      ["a", "b"],
    );
    assert.deepEqual(upcomingFor(shows, "theo-von", opts.today), []);
  });
});

describe("yearsLabel", () => {
  it("spans the first and last year", () => {
    assert.equal(yearsLabel(upcomingFor(shows, "ricky-gervais", opts.today)), "2026–2027");
    assert.equal(yearsLabel([shows[2]]), "2027");
    assert.equal(yearsLabel([]), "");
  });
});

describe("eventJsonLd", () => {
  it("builds a ComedyEvent from the seed fields", () => {
    const event = eventJsonLd(ricky, shows[1]) as Record<string, any>;
    assert.equal(event["@type"], "ComedyEvent");
    assert.equal(event.name, "Ricky Gervais: Legend");
    assert.equal(event.startDate, "2026-12-03T19:30");
    assert.equal(event.location.name, "Utilita Arena");
    assert.equal(event.location.address.addressCountry, "GB");
    assert.equal(event.offers.url, "https://tickets.example/a");
  });

  it("uses a plain date and no offer when the seed has neither", () => {
    const event = eventJsonLd(ricky, shows[2]) as Record<string, any>;
    assert.equal(event.startDate, "2027-01-05");
    assert.equal(event.offers, undefined);
  });
});

describe("jsonLdScript", () => {
  it("cannot be closed early by data", () => {
    const html = jsonLdScript({ name: "</script><script>alert(1)</script>" });
    assert.equal(html.match(/<\/script>/g)?.length, 1);
  });
});

describe("comedianPageHtml", () => {
  it("puts the dates, canonical and event data in the HTML", () => {
    const html = comedianPageHtml(ricky, shows, [ricky, theo], opts);
    assert.match(html, /<title>Ricky Gervais Tour Dates 2026–2027 \| Comedian Tracker<\/title>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/comediantracker.com\/comedians\/ricky-gervais\/" \/>/);
    assert.match(html, /<h1>Ricky Gervais tour dates<\/h1>/);
    assert.match(html, /Guildford/);
    assert.doesNotMatch(html, /2026-11-01/);
    assert.equal(html.match(/"ComedyEvent"/g)?.length, 2);
    assert.match(html, /href="\/\?comedian=ricky-gervais"/);
    assert.match(html, /href="\/comedians\/theo-von\/"/);
    assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/);
    assert.match(
      html,
      /<link rel="alternate" type="application\/atom\+xml" title="Ricky Gervais Tour Dates — Comedian Tracker" href="\/comedians\/ricky-gervais\/feed\.xml" \/>/,
    );
    assert.match(html, /href="webcal:\/\/comediantracker\.com\/comedians\/ricky-gervais\/calendar\.ics">Subscribe to calendar<\/a>/);
    assert.match(html, /href="\/comedians\/ricky-gervais\/feed\.xml">Atom feed<\/a>/);
  });

  it("still makes a page when nothing is announced", () => {
    const html = comedianPageHtml(theo, shows, [ricky, theo], opts);
    assert.match(html, /<title>Theo Von Tour Dates \| Comedian Tracker<\/title>/);
    assert.match(html, /No upcoming dates/);
    assert.doesNotMatch(html, /ComedyEvent/);
    assert.match(html, /href="webcal:\/\/comediantracker\.com\/comedians\/theo-von\/calendar\.ics">Subscribe to calendar<\/a>/);
    assert.match(html, /href="\/comedians\/theo-von\/feed\.xml">Atom feed<\/a>/);
  });

  it("adds analytics only for well-formed IDs", () => {
    const withTags = comedianPageHtml(ricky, shows, [ricky], { ...opts, gaId: "G-ABC123", clarityId: "abc123" });
    assert.match(withTags, /googletagmanager\.com\/gtag\/js\?id=G-ABC123/);
    assert.match(withTags, /clarity\.ms\/tag\/abc123/);
    const without = comedianPageHtml(ricky, shows, [ricky], { ...opts, gaId: "bad\"><x", clarityId: "" });
    assert.doesNotMatch(without, /googletagmanager|clarity\.ms/);
  });

  it("escapes names and venues", () => {
    const html = comedianPageHtml(ricky, [show({ id: "x", date: "2027-01-01", venue: "<b>Club</b>" })], [ricky], opts);
    assert.match(html, /&lt;b&gt;Club&lt;\/b&gt;/);
  });

  it("omits the signup form when alertFormAction is absent or invalid", () => {
    const unset = comedianPageHtml(theo, shows, [ricky, theo], opts);
    assert.doesNotMatch(unset, /<form\b/);
    const invalid = comedianPageHtml(theo, shows, [ricky, theo], {
      ...opts,
      alertFormAction: "javascript:alert(1)",
    });
    assert.doesNotMatch(invalid, /<form\b/);
  });

  it("places a native signup form prominently above actions on resting comedian pages", () => {
    const action = "https://buttondown.com/api/emails/embed-subscribe/comediantracker";
    const html = comedianPageHtml(theo, shows, [ricky, theo], { ...opts, alertFormAction: action });
    assert.match(html, /<form action="https:\/\/buttondown\.com\/api\/emails\/embed-subscribe\/comediantracker" method="post"/);
    assert.match(html, /<input[^>]+type="email"[^>]+name="email"/);
    assert.match(html, /<input type="hidden" name="tag" value="comedian:theo-von" \/>/);
    assert.match(html, />Notify me<\/button>/);
    const formPos = html.indexOf("<form ");
    const actionsPos = html.indexOf('<div class="actions">');
    assert.ok(formPos > -1 && actionsPos > -1 && formPos < actionsPos);
  });

  it("places the signup form below listings on touring comedian pages", () => {
    const action = "https://buttondown.com/api/emails/embed-subscribe/comediantracker";
    const html = comedianPageHtml(ricky, shows, [ricky, theo], { ...opts, alertFormAction: action });
    assert.match(html, /<input type="hidden" name="tag" value="comedian:ricky-gervais" \/>/);
    const listEnd = html.lastIndexOf("</ol>");
    const formPos = html.indexOf("<form ");
    assert.ok(listEnd > -1 && formPos > listEnd);
  });

  it("escapes comedian tags and form action attributes", () => {
    const tricky: Comedian = { id: 'a"b<c>', name: 'O\'Brien & "Co"', color: "#888" };
    const html = comedianPageHtml(tricky, shows, [tricky], {
      ...opts,
      alertFormAction: "https://example.com/subscribe?a=1&b=2",
    });
    assert.match(html, /action="https:\/\/example\.com\/subscribe\?a=1&amp;b=2"/);
    assert.match(html, /value="comedian:a&quot;b&lt;c&gt;"/);
    assert.match(html, /Get an email when O&#39;Brien &amp; &quot;Co&quot; announces new dates/);
  });

  it("includes accessible show context and new-tab warnings on external links", () => {
    const html = comedianPageHtml(ricky, shows, [ricky, theo], opts);
    assert.match(
      html,
      /<a class="tickets" href="https:\/\/tickets\.example\/a" target="_blank" rel="noopener noreferrer">Tickets<span class="visually-hidden"> for Ricky Gervais at Utilita Arena, Thu, Dec 3, 2026 \(opens in a new tab\)<\/span><\/a>/,
    );
    assert.match(
      html,
      /<a class="btn btn-quiet" href="https:\/\/example\.com\/tour" target="_blank" rel="noopener noreferrer">Their official tour page<span class="visually-hidden"> \(opens in a new tab\)<\/span><\/a>/,
    );
  });

  it("escapes comedian names and venues inside visually hidden ticket context", () => {
    const specialComedian: Comedian = { id: "a-b", name: `A & "B" <C>`, color: "#fff" };
    const html = comedianPageHtml(
      specialComedian,
      [show({ id: "x", comedianId: "a-b", date: "2026-12-03", venue: `O'Brien's <Club> & Bar`, ticketUrl: "https://tickets.example/x" })],
      [specialComedian],
      opts,
    );
    assert.match(
      html,
      /Tickets<span class="visually-hidden"> for A &amp; &quot;B&quot; &lt;C&gt; at O&#39;Brien&#39;s &lt;Club&gt; &amp; Bar, Thu, Dec 3, 2026 \(opens in a new tab\)<\/span>/,
    );
  });
});

describe("static page accessibility landmarks and focus styles", () => {
  const pages = [
    { name: "comedianPageHtml", html: comedianPageHtml(ricky, shows, [ricky, theo], opts), hasOthers: true },
    { name: "comediansIndexHtml", html: comediansIndexHtml([ricky, theo], shows, opts), hasOthers: false },
    { name: "notFoundHtml", html: notFoundHtml([ricky, theo], opts), hasOthers: true },
  ];

  for (const { name, html, hasOthers } of pages) {
    it(`${name} renders skip link before header, main#main, and focus/a11y CSS`, () => {
      const skipLink = '<a class="skip-link" href="#main">Skip to main content</a>';
      const header = '<header class="bar">';
      const skipIdx = html.indexOf(skipLink);
      const headerIdx = html.indexOf(header);
      assert.ok(skipIdx > -1, `${name} should include skip link`);
      assert.ok(headerIdx > skipIdx, `${name} skip link should precede header`);
      assert.match(html, /<main id="main" tabindex="-1">/);

      if (hasOthers) {
        const mainCloseIdx = html.indexOf("</main>");
        const othersIdx = html.indexOf('<nav class="others"');
        assert.ok(mainCloseIdx > -1 && othersIdx > mainCloseIdx, `${name} should keep nav.others outside main`);
      }

      assert.match(html, /:focus-visible\{outline:2px solid var\(--accent\);outline-offset:3px;border-radius:1px\}/);
      assert.match(html, /main:focus\{outline:none\}/);
      assert.match(html, /\.visually-hidden\{[^}]*clip:rect\(0 0 0 0\);clip-path:inset\(50%\)/);
      assert.match(html, /\.skip-link\{[^}]*left:clamp\(16px,4vw,48px\)[^}]*z-index:30/);
      assert.match(html, /\.skip-link:focus\{transform:none\}/);
    });
  }
});

describe("notFoundHtml", () => {
  it("is not indexed", () => {
    const html = notFoundHtml([ricky], opts);
    assert.match(html, /<meta name="robots" content="noindex" \/>/);
    assert.doesNotMatch(html, /rel="canonical"/);
  });
});

describe("sitemapXml", () => {
  it("lists the home page, the hub and each comedian", () => {
    const xml = sitemapXml([ricky, theo], "2026-11-23");
    assert.match(xml, /<loc>https:\/\/comediantracker.com\/<\/loc>/);
    assert.match(xml, /<loc>https:\/\/comediantracker.com\/comedians\/<\/loc>/);
    assert.match(xml, /<loc>https:\/\/comediantracker.com\/comedians\/theo-von\/<\/loc><lastmod>2026-11-23<\/lastmod>/);
    assert.equal(xml.match(/<url>/g)?.length, 4);
  });
});

describe("homeHeadAndNoscript", () => {
  it("names the busiest comedians and links every page", () => {
    const home = homeHeadAndNoscript([theo, ricky], shows, opts.today);
    assert.match(home.description, /^Upcoming global tour dates for the comedians you love: Ricky Gervais and more/);
    assert.match(home.jsonLd, /"WebSite"/);
    assert.match(home.noscript, /\/comedians\/ricky-gervais\//);
    assert.match(home.noscript, /\/comedians\/theo-von\//);
  });
});
