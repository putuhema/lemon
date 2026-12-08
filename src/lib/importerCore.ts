import { isIP } from "node:net";
import sanitizeHtml from "sanitize-html";

/** Parse an IPv6 address into 8 16-bit hextets (expanding `::` and dotted-quad IPv4 tails). */
function parseIpv6Hextets(ip: string): number[] | null {
  const clean = ip.toLowerCase().split("%")[0];
  let work = clean;
  // Convert embedded IPv4 tail (e.g. ::ffff:127.0.0.1) to two hex groups
  const lastColon = work.lastIndexOf(":");
  if (lastColon !== -1 && work.slice(lastColon + 1).includes(".")) {
    const v4 = work.slice(lastColon + 1);
    if (isIP(v4) !== 4) return null;
    const [a, b, c, d] = v4.split(".").map(Number);
    work = `${work.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = work.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const parts = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (parts.length !== 8) return null;
  const nums = parts.map((p) => (/^[0-9a-f]{1,4}$/.test(p) ? parseInt(p, 16) : NaN));
  return nums.some(Number.isNaN) ? null : nums;
}

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const h = parseIpv6Hextets(ip);
  if (!h) return true; // unparseable IP: fail closed
  // :: (unspecified) and ::1 (loopback)
  const first7Zero = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0;
  if (first7Zero && (h[7] === 0 || h[7] === 1)) return true;
  // ::ffff:0:0/96 (IPv4-mapped IPv6, both dotted-quad and hex-pair forms)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    const v4 = `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
    return isPrivateIp(v4);
  }
  // 64:ff9b::/96 (NAT64 well-known prefix embedding IPv4)
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    const v4 = `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
    return isPrivateIp(v4);
  }
  // fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast), 100::/64 (discard)
  if ((h[0] & 0xfe00) === 0xfc00) return true;
  if ((h[0] & 0xffc0) === 0xfe80) return true;
  if ((h[0] & 0xff00) === 0xff00) return true;
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
  return false;
}

export function isPdf(bytes: Uint8Array, contentType: string) {
  const magic = String.fromCharCode(...bytes.subarray(0, 5));
  return magic === "%PDF-" || (contentType.includes("application/pdf") && magic.startsWith("%PDF"));
}

/** "Purr - Wikipedia" → "Purr": drops a trailing site name after " - ", " | " or " — ". */
export function withoutSiteSuffix(title: string, url: URL, site: string | null) {
  const parts = title.split(/\s+[|\-–—]\s+/);
  if (parts.length < 2) return title;
  const last = parts.at(-1)!.toLowerCase().replace(/\s+/g, "");
  const host = url.hostname.toLowerCase();
  const isSite = last.length > 0 && (host.includes(last) || (site && site.toLowerCase().replace(/\s+/g, "") === last));
  return isSite ? parts.slice(0, -1).join(" - ").trim() : title;
}

const ALLOWED_TAGS = [
  "p",
  "h2",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "blockquote",
  "em",
  "strong",
  "b",
  "i",
  "a",
  "figure",
  "figcaption",
  "img",
  "br",
  "sup",
  "sub",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "pre",
  "code",
  "hr",
];
const ALLOWED_ATTRIBUTES: sanitizeHtml.IOptions["allowedAttributes"] = {
  a: ["href", "target", "rel"],
  img: ["src", "alt", "loading"],
};
const ALLOWED_SCHEMES = ["http", "https"];
const EXCLUSIVE_FILTER: sanitizeHtml.IOptions["exclusiveFilter"] = (frame) =>
  (frame.tag === "img" && !frame.attribs.src) ||
  (frame.tag === "p" && !frame.text.trim() && !frame.mediaChildren.length);

export function cleanArticleHtml(html: string, base: URL) {
  const absolute = (value: string | undefined) => {
    if (!value) return undefined;
    try {
      const u = new URL(value, base);
      return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
    } catch {
      return undefined;
    }
  };
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedSchemes: ALLOWED_SCHEMES,
    transformTags: {
      h1: "h2",
      h5: "h4",
      h6: "h4",
      a: (_tag, attribs) => ({
        tagName: "a",
        attribs: {
          href: absolute(attribs.href) ?? "#",
          target: "_blank",
          rel: "noopener noreferrer",
        },
      }),
      img: (_tag, attribs) => ({
        tagName: "img",
        attribs: {
          src: absolute(attribs.src) ?? "",
          alt: attribs.alt ?? "",
          loading: "lazy",
        },
      }),
    },
    exclusiveFilter: EXCLUSIVE_FILTER,
  } as sanitizeHtml.IOptions);
}
