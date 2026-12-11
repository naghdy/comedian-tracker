/**
 * Allowlist `http:` and `https:` URLs using the standard built-in URL parser.
 * Returns the normalized URL string for valid HTTP(S) URLs, or `undefined` for
 * empty input, parse errors, or any non-HTTP(S) scheme (such as `javascript:`,
 * `data:`, or `vbscript:`).
 */
export function safeHttpUrl(raw?: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return url.href;
    }
    return undefined;
  } catch {
    return undefined;
  }
}
