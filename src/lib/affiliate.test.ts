import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildResaleSearchUrl,
  isSupportedPrimaryAffiliateHost,
  resolvePrimaryTicketLink,
} from "./affiliate";

const PRIMARY_TEMPLATE = "https://ticketmaster.evyy.net/c/12345/264167/4272?u={url}";
const RESALE_TEMPLATE = "https://seatgeek.com/search?search={query}&aid=98765";

describe("isSupportedPrimaryAffiliateHost", () => {
  it("matches Ticketmaster global and regional domains", () => {
    const hosts = [
      "ticketmaster.com",
      "www.ticketmaster.com",
      "concerts.ticketmaster.com",
      "www.ticketmaster.ca",
      "www.ticketmaster.co.uk",
      "www.ticketmaster.com.au",
      "www.ticketmaster.no",
      "www.ticketmaster.de",
      "www.ticketmaster.nl",
      "www.ticketmaster.ie",
    ];
    for (const host of hosts) {
      assert.equal(isSupportedPrimaryAffiliateHost(host), true, `expected ${host} to match`);
    }
  });

  it("matches Live Nation global and regional domains including Adria", () => {
    const hosts = [
      "livenation.com",
      "www.livenation.com",
      "www.livenation.co.uk",
      "www.livenation.be",
      "www.livenation.es",
      "www.livenation.hu",
      "www.livenation.pt",
      "www.livenation.at",
      "www.livenation.fr",
      "www.livenation.ch",
      "www.livenation.nl",
      "www.livenationadria.com",
      "www.livenation.asia",
      "www.livenation.com.au",
    ];
    for (const host of hosts) {
      assert.equal(isSupportedPrimaryAffiliateHost(host), true, `expected ${host} to match`);
    }
  });

  it("matches TicketWeb domains", () => {
    const hosts = [
      "ticketweb.com",
      "www.ticketweb.com",
      "www.ticketweb.ca",
      "www.ticketweb.uk",
      "www.ticketweb.co.uk",
    ];
    for (const host of hosts) {
      assert.equal(isSupportedPrimaryAffiliateHost(host), true, `expected ${host} to match`);
    }
  });

  it("rejects unsupported ticketing domains and lookalike hosts", () => {
    const unsupported = [
      "",
      "link.seated.com",
      "improv.com",
      "www.bandsintown.com",
      "www.etix.com",
      "www.axs.com",
      "www.tixr.com",
      "noticketmaster.com",
      "ticketmaster.evil.com",
      "ticketmaster.com.evil.org",
      "fakelivenation.com",
      "livenation.evil.org",
      "faketicketweb.com",
    ];
    for (const host of unsupported) {
      assert.equal(isSupportedPrimaryAffiliateHost(host), false, `expected ${host} not to match`);
    }
  });
});

describe("resolvePrimaryTicketLink", () => {
  it("wraps supported primary domains and preserves query strings and fragments", () => {
    const raw =
      "https://www.ticketmaster.com/event/12345?utm_source=tour&ref=abc#tickets";
    const resolved = resolvePrimaryTicketLink(raw, { primaryTemplate: PRIMARY_TEMPLATE });
    assert.equal(resolved.isAffiliate, true);
    assert.equal(resolved.domain, "ticketmaster.com");
    assert.equal(
      resolved.href,
      `https://ticketmaster.evyy.net/c/12345/264167/4272?u=${encodeURIComponent(raw)}`,
    );
    const parsed = new URL(resolved.href);
    assert.equal(parsed.searchParams.get("u"), raw);
  });

  it("wraps Live Nation regional and TicketWeb URLs", () => {
    const ln = resolvePrimaryTicketLink("https://www.livenation.co.uk/show/123", {
      primaryTemplate: PRIMARY_TEMPLATE,
    });
    assert.equal(ln.isAffiliate, true);
    assert.equal(ln.domain, "livenation.co.uk");

    const tw = resolvePrimaryTicketLink("https://www.ticketweb.com/event/456", {
      primaryTemplate: PRIMARY_TEMPLATE,
    });
    assert.equal(tw.isAffiliate, true);
    assert.equal(tw.domain, "ticketweb.com");
  });

  it("leaves unsupported domains unwrapped", () => {
    const raw = "https://link.seated.com/show/abc";
    const resolved = resolvePrimaryTicketLink(raw, { primaryTemplate: PRIMARY_TEMPLATE });
    assert.equal(resolved.isAffiliate, false);
    assert.equal(resolved.href, raw);
    assert.equal(resolved.domain, "link.seated.com");
  });

  it("falls back safely to the raw URL when env template is empty or invalid", () => {
    const raw = "https://www.ticketmaster.com/event/12345";
    for (const primaryTemplate of [undefined, "", "   ", "javascript:alert({url})", "https://partner.example/no-placeholder"]) {
      const resolved = resolvePrimaryTicketLink(raw, { primaryTemplate });
      assert.equal(resolved.isAffiliate, false);
      assert.equal(resolved.href, raw);
      assert.equal(resolved.domain, "ticketmaster.com");
    }
  });
});

describe("buildResaleSearchUrl", () => {
  it("builds a pre-filtered resale search URL from comedian, city, and date", () => {
    const resale = buildResaleSearchUrl(
      {
        comedianName: "Ricky Gervais",
        city: "Newcastle upon Tyne",
        date: "2026-12-10",
        venue: "Utilita Arena Newcastle",
      },
      { resaleTemplate: RESALE_TEMPLATE },
    );
    assert.ok(resale);
    assert.equal(resale.domain, "seatgeek.com");
    const parsed = new URL(resale.href);
    assert.equal(parsed.searchParams.get("search"), "Ricky Gervais Newcastle upon Tyne 2026-12-10");
    assert.equal(parsed.searchParams.get("aid"), "98765");
  });

  it("supports granular placeholders like {comedian}, {city}, {date}, and {venue}", () => {
    const resale = buildResaleSearchUrl(
      {
        comedianName: "Mo Amer",
        city: "Honolulu",
        date: "2026-12-11",
        venue: "Blue Note Hawaii",
      },
      {
        resaleTemplate:
          "https://www.stubhub.com/find/s/?q={comedian}&city={city}&date={date}&venue={venue}",
      },
    );
    assert.ok(resale);
    assert.equal(resale.domain, "stubhub.com");
    const parsed = new URL(resale.href);
    assert.equal(parsed.searchParams.get("q"), "Mo Amer");
    assert.equal(parsed.searchParams.get("city"), "Honolulu");
    assert.equal(parsed.searchParams.get("date"), "2026-12-11");
    assert.equal(parsed.searchParams.get("venue"), "Blue Note Hawaii");
  });

  it("returns null when resale template is unset, invalid, or comedian is empty", () => {
    assert.equal(
      buildResaleSearchUrl(
        { comedianName: "Ricky Gervais", city: "London", date: "2026-12-10" },
        { resaleTemplate: undefined },
      ),
      null,
    );
    assert.equal(
      buildResaleSearchUrl(
        { comedianName: "Ricky Gervais", city: "London", date: "2026-12-10" },
        { resaleTemplate: "" },
      ),
      null,
    );
    assert.equal(
      buildResaleSearchUrl(
        { comedianName: "Ricky Gervais", city: "London", date: "2026-12-10" },
        { resaleTemplate: "javascript:alert({query})" },
      ),
      null,
    );
    assert.equal(
      buildResaleSearchUrl(
        { comedianName: "   ", city: "London", date: "2026-12-10" },
        { resaleTemplate: RESALE_TEMPLATE },
      ),
      null,
    );
  });
});
