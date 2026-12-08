/**
 * Fast HTML-to-plain-text extraction for already-sanitized article HTML.
 * Avoids a full second linkedom DOM parse just to read `document.body.textContent`.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201C",
  rdquo: "\u201D",
  hellip: "\u2026",
  copy: "\u00A9",
  reg: "\u00AE",
  trade: "\u2122",
};

const TAG_RE = /<[^>]*>/g;
const ENTITY_RE = /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g;
const WS_RE = /\s+/g;

/** Strip tags and decode HTML entities in a single pass, normalizing whitespace. */
export function htmlToPlainText(html: string): string {
  if (!html) return "";
  const stripped = html.replace(TAG_RE, "");
  const decoded =
    stripped.indexOf("&") === -1
      ? stripped
      : stripped.replace(ENTITY_RE, (full, hex, dec, name) => {
          if (hex) {
            const cp = parseInt(hex, 16);
            return cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
          }
          if (dec) {
            const cp = parseInt(dec, 10);
            return cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
          }
          return NAMED_ENTITIES[name] ?? full;
        });
  return decoded.replace(WS_RE, " ").trim();
}
