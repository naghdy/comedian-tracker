import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Comedian, Show } from "../types";
import { SEED_COMEDIANS, SEED_SHOWS } from "./seedData";
import {
  citiesByNights,
  citiesIndexHtml,
  cityPageHtml,
  comedianPageHtml,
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
  });

  it("still makes a page when nothing is announced", () => {
    const html = comedianPageHtml(theo, shows, [ricky, theo], opts);
    assert.match(html, /<title>Theo Von Tour Dates \| Comedian Tracker<\/title>/);
    assert.match(html, /No upcoming dates/);
    assert.doesNotMatch(html, /ComedyEvent/);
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
    assert.match(home.noscript, /href="\/cities\/"/);
  });
});

describe("citiesByNights", () => {
  const jeff: Comedian = { id: "jeff-arcuri", name: "Jeff Arcuri", color: "#4ade80" };
  const roster = [ricky, jeff, theo];
  const cityShows: Show[] = [
    // Past & sample shows should be ignored
    show({ id: "past-ny", date: "2026-11-01", city: "New York", region: "NY", country: "US" }),
    show({ id: "sample-ny", date: "2027-02-01", city: "New York", region: "NY", country: "US", sample: true }),
    // New York: 2 comedians, 2 nights (aliases "NYC" and "New York" canonicalize to "New York") -> indexed
    show({ id: "ny-1", date: "2027-04-09", time: "19:30", city: "NYC", region: "NY", country: "US", venue: "Radio City Music Hall", ticketUrl: "https://tickets.example/ny1" }),
    show({ id: "ny-2", comedianId: "jeff-arcuri", title: "Jeff Arcuri: Whole Wide World", date: "2027-05-07", time: "19:00", city: "New York", region: "NY", country: "US", venue: "Town Hall", ticketUrl: "https://tickets.example/ny2" }),
    // London: 1 comedian, 3 nights -> indexed by night count threshold
    show({ id: "lon-1", date: "2027-01-10", city: "London", region: "England", country: "UK", venue: "O2 Arena" }),
    show({ id: "lon-2", date: "2027-01-11", city: "London", region: "England", country: "UK", venue: "O2 Arena" }),
    show({ id: "lon-3", date: "2027-01-12", city: "London", region: "England", country: "UK", venue: "O2 Arena" }),
    // Sheffield: 1 comedian, 2 nights -> NOT indexed (below both thresholds)
    show({ id: "shf-1", date: "2027-02-10", city: "Sheffield", region: "England", country: "UK" }),
    show({ id: "shf-2", date: "2027-02-11", city: "Sheffield", region: "England", country: "UK" }),
    // Guildford: 1 comedian, 1 night -> NOT indexed
    show({ id: "gld-1", date: "2027-03-01", city: "Guildford", region: "England", country: "UK" }),
  ];

  it("groups by canonical city, excludes past/sample, orders by nights, and applies thresholds", () => {
    const grouped = citiesByNights(cityShows, roster, opts.today);
    assert.deepEqual(
      grouped.map((c) => ({ city: c.city, slug: c.slug, nights: c.shows.length, comics: c.comedianIds.length, indexed: c.indexed })),
      [
        { city: "London", slug: "london", nights: 3, comics: 1, indexed: true },
        { city: "New York", slug: "new-york", nights: 2, comics: 2, indexed: true },
        { city: "Sheffield", slug: "sheffield", nights: 2, comics: 1, indexed: false },
        { city: "Guildford", slug: "guildford", nights: 1, comics: 1, indexed: false },
      ],
    );
  });

  it("guarantees unique slugs even when synthetic cities collide", () => {
    const colliding: Show[] = [
      show({ id: "c1", date: "2027-01-01", city: "St. Fake", region: "" }),
      show({ id: "c2", date: "2027-01-02", city: "St Fake", region: "" }),
    ];
    const grouped = citiesByNights(colliding, roster, opts.today);
    assert.equal(grouped.length, 2);
    assert.equal(new Set(grouped.map((c) => c.slug)).size, 2);
  });

  it("produces unique slugs across all real seed shows", () => {
    const grouped = citiesByNights(SEED_SHOWS, SEED_COMEDIANS, "2026-12-10");
    const slugs = grouped.map((c) => c.slug);
    assert.equal(new Set(slugs).size, slugs.length);
    assert.ok(grouped.filter((c) => c.indexed).length >= 50);
  });
});

describe("cityPageHtml and citiesIndexHtml", () => {
  const jeff: Comedian = { id: "jeff-arcuri", name: "Jeff Arcuri", color: "#4ade80" };
  const roster = [ricky, jeff];
  const cityShows: Show[] = [
    show({ id: "ny-1", date: "2027-04-09", time: "19:30", city: "New York", region: "NY", country: "US", venue: "Radio City <Music> Hall", ticketUrl: "https://tickets.example/ny1" }),
    show({ id: "ny-2", comedianId: "jeff-arcuri", title: "Jeff Arcuri: Whole Wide World", date: "2027-05-07", time: "19:00", city: "New York", region: "NY", country: "US", venue: "Town Hall", ticketUrl: "https://tickets.example/ny2" }),
    show({ id: "lon-1", date: "2027-01-10", city: "London", region: "England", country: "UK", venue: "O2 Arena" }),
    show({ id: "lon-2", date: "2027-01-11", city: "London", region: "England", country: "UK", venue: "O2 Arena" }),
    show({ id: "lon-3", date: "2027-01-12", city: "London", region: "England", country: "UK", venue: "O2 Arena" }),
    show({ id: "gld-1", date: "2027-03-01", city: "Guildford", region: "England", country: "UK" }),
  ];

  it("renders a thresholded city page with canonical, map button, escaped HTML, More cities, and JSON-LD", () => {
    const cities = citiesByNights(cityShows, roster, opts.today);
    const ny = cities.find((c) => c.slug === "new-york")!;
    const html = cityPageHtml(ny, cities, roster, opts);

    assert.match(html, /<title>New York Comedy Shows 2027 \| Comedian Tracker<\/title>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/comediantracker.com\/cities\/new-york\/" \/>/);
    assert.match(html, /<h1>New York comedy shows<\/h1>/);
    assert.match(html, /href="\/\?city=New%20York"/);
    assert.match(html, /Radio City &lt;Music&gt; Hall/);
    assert.match(html, /href="\/comedians\/ricky-gervais\/"/);
    assert.match(html, /href="\/comedians\/jeff-arcuri\/"/);
    assert.match(html, /href="\/cities\/london\/"/);
    assert.doesNotMatch(html, /href="\/cities\/guildford\/"/);

    const ldMatch = html.match(/<script type="application\/ld\+json">(.+?)<\/script>/);
    assert.ok(ldMatch, "JSON-LD script should be present");
    const parsed = JSON.parse(ldMatch[1]) as { "@graph": Array<Record<string, unknown>> };
    const breadcrumb = parsed["@graph"].find((item) => item["@type"] === "BreadcrumbList");
    const events = parsed["@graph"].filter((item) => item["@type"] === "ComedyEvent");
    assert.ok(breadcrumb, "BreadcrumbList should be in @graph");
    assert.equal(events.length, 2);
  });

  it("renders /cities/ hub linking thresholded cities to /cities/<slug>/ and below-threshold to /?city=", () => {
    const cities = citiesByNights(cityShows, roster, opts.today);
    const html = citiesIndexHtml(cities, roster, opts);

    assert.match(html, /<link rel="canonical" href="https:\/\/comediantracker.com\/cities\/" \/>/);
    assert.match(html, /href="\/cities\/london\/"/);
    assert.match(html, /href="\/cities\/new-york\/"/);
    assert.match(html, /href="\/\?city=Guildford"/);
    assert.doesNotMatch(html, /href="\/cities\/guildford\/"/);
  });

  it("links thresholded city names on comedian pages and leaves thin cities unlinked", () => {
    const html = comedianPageHtml(ricky, cityShows, roster, opts);
    assert.match(html, /<a href="\/cities\/new-york\/">New York, NY<\/a>/);
    assert.match(html, /<a href="\/cities\/london\/">London, England<\/a>/);
    assert.doesNotMatch(html, /href="\/cities\/guildford\/"/);
    assert.match(html, /Guildford, England/);
  });

  it("includes /cities/ and only thresholded city URLs in sitemapXml", () => {
    const cities = citiesByNights(cityShows, roster, opts.today);
    const xml = sitemapXml(roster, "2026-12-10", cities);

    assert.match(xml, /<loc>https:\/\/comediantracker.com\/cities\/<\/loc>/);
    assert.match(xml, /<loc>https:\/\/comediantracker.com\/cities\/london\/<\/loc>/);
    assert.match(xml, /<loc>https:\/\/comediantracker.com\/cities\/new-york\/<\/loc>/);
    assert.doesNotMatch(xml, /guildford/);
    // /, /comedians/, 2 comedians, /cities/, 2 thresholded cities = 7 URLs
    assert.equal(xml.match(/<url>/g)?.length, 7);
  });

  it("adds city links to 404 page and home noscript when cities meet threshold", () => {
    const cities = citiesByNights(cityShows, roster, opts.today);
    const notFound = notFoundHtml(roster, opts, cities);
    assert.match(notFound, /href="\/cities\/"/);
    assert.match(notFound, /href="\/cities\/london\/"/);
    assert.doesNotMatch(notFound, /href="\/cities\/guildford\/"/);

    const home = homeHeadAndNoscript(roster, cityShows, opts.today);
    assert.match(home.noscript, /href="\/cities\/"/);
    assert.match(home.noscript, /href="\/cities\/new-york\/"/);
    assert.doesNotMatch(home.noscript, /guildford/);
  });
});
