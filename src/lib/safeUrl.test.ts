import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { safeHttpUrl } from "./safeUrl";

describe("safeHttpUrl", () => {
  it("accepts and normalizes http and https URLs", () => {
    assert.equal(
      safeHttpUrl("https://tickets.example.com/show/1?ref=home"),
      "https://tickets.example.com/show/1?ref=home",
    );
    assert.equal(
      safeHttpUrl("http://club.example.org/events"),
      "http://club.example.org/events",
    );
    assert.equal(
      safeHttpUrl("  HTTPS://Example.COM/tickets  "),
      "https://example.com/tickets",
    );
    assert.equal(
      safeHttpUrl("\t\n http://example.com/path \n"),
      "http://example.com/path",
    );
  });

  it("rejects non-HTTP schemes and obfuscated variants", () => {
    const blocked = [
      "javascript:/*inert-marker*/void(0)",
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "  javascript:alert(1)",
      "\t\njavascript:void(0)",
      "java\tscript:void(0)",
      "java\nscript:void(0)",
      "data:text/plain,inert-marker",
      "DATA:text/html,<script>alert(1)</script>",
      "  data:text/plain,hello",
      "vbscript:msgbox(1)",
      "VbScRiPt:msgbox(1)",
      "file:///etc/passwd",
      "blob:https://example.com/123",
      "mailto:test@example.com",
      "tel:+15551234567",
      "//evil.example.com/path",
      "/relative/path",
      "not a url",
      "",
      "   ",
    ];
    for (const candidate of blocked) {
      assert.equal(safeHttpUrl(candidate), undefined, `expected blocked: ${JSON.stringify(candidate)}`);
    }
    assert.equal(safeHttpUrl(undefined), undefined);
  });
});
