// Fetches for addresses a stranger picked: a podcast's feed and its episodes come from whoever publishes the show. They
// may go to any host on the internet, through as many redirects as a CDN likes, but never to this computer or the
// network it's on (a router's admin page, a printer, another app on 127.0.0.1).
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { t } from "@/lib/i18n";

type Get = (url: string, init?: RequestInit) => Promise<Response>;
const MAX_REDIRECTS = 10;

/**
 * The IPv4 address an IPv6 one stands for: IPv4-mapped (`::ffff:127.0.0.1`, or `::ffff:7f00:1` as a URL spells it) and
 * NAT64 (`64:ff9b::7f00:1`). Without this, loopback written that way would pass for a public IPv6 host.
 */
function embeddedIPv4(address: string): string | null {
  const m = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(address);
  if (!m) return null;
  if (m[1]) return m[1];
  const high = parseInt(m[2], 16), low = parseInt(m[3], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

/** Whether an address is on this computer or a private network: loopback, private, link-local, CGNAT, multicast, unspecified. */
export function isNonPublicAddress(address: string): boolean {
  const ip = embeddedIPv4(address) ?? address;
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  // An IPv4 address inside an IPv6 one that couldn't be read above is refused rather than guessed at.
  if (/^(::ffff:|64:ff9b:|::[0-9a-f])/.test(v6) && v6 !== "::1") return true;
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || v6.startsWith("ff");
}

/** Refuses a URL that isn't http(s) or whose host is (or resolves to) a non-public address. */
export async function checkPublic(url: string): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error(t("That address isn't on the web."));
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isNonPublicAddress)) throw new Error(t("That address points into this network, so it wasn't opened."));
}

/** `get`, but every hop (the first address and each redirect) must be a public http(s) host. */
export function publicOnly(get: Get): Get {
  return async (url, init) => {
    let at = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await checkPublic(at);
      const answer = await get(at, { ...init, redirect: "manual" });
      const location = answer.status >= 300 && answer.status < 400 ? answer.headers.get("location") : null;
      if (!location) return answer;
      await answer.body?.cancel().catch(() => undefined);
      at = new URL(location, at).href;
    }
    throw new Error(t("That address redirected too many times."));
  };
}

/** A response's text, refused past `max` bytes (a feed that never ends can't fill memory). */
export async function limitedText(answer: Response, max: number): Promise<string> {
  if (Number(answer.headers.get("content-length")) > max) { await answer.body?.cancel(); throw new Error(t("That feed is too big.")); }
  if (!answer.body) return "";
  const reader = answer.body.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel(); throw new Error(t("That feed is too big.")); }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}
