// Fetches for addresses a stranger picked: a podcast's feed and its episodes come from whoever publishes the show. They
// may go to any host on the internet, through as many redirects as a CDN likes, but never to this computer or the
// network it's on (a router's admin page, a printer, another app on 127.0.0.1).
//
// Each hop resolves DNS once, checks every returned IP against `isNonPublicAddress`, and pins the TCP connection to
// that validated IP via a custom `lookup` callback so a TTL=0 DNS rebinding attack cannot switch to a private IP
// between validation and connect.
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline, Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { t } from "@/lib/i18n";

export type Get = (url: string, init?: RequestInit) => Promise<Response>;
export type ResolvedAddress = { address: string; family: 4 | 6 };
export type LookupAddresses = (host: string) => Promise<ResolvedAddress[]>;

const MAX_REDIRECTS = 10;
const NO_BODY_STATUS = new Set([204, 205, 304]);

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

const defaultLookup: LookupAddresses = async (host) => {
  const rows = await dnsLookup(host, { all: true, verbatim: true });
  return rows.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
};

/**
 * Resolves `url` and refuses anything that isn't http(s) or whose host is (or resolves to) a non-public address.
 * Returns the parsed URL and validated IP addresses so the caller can pin the socket without a second DNS lookup.
 */
export async function resolvePublic(
  url: string,
  lookup: LookupAddresses = defaultLookup,
): Promise<{ parsed: URL; addresses: ResolvedAddress[] }> {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error(t("That address isn't on the web."));
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const ipVersion = isIP(host);
  const addresses: ResolvedAddress[] = ipVersion
    ? [{ address: host, family: ipVersion === 6 ? 6 : 4 }]
    : await lookup(host);
  if (!addresses.length || addresses.some((a) => isNonPublicAddress(a.address))) {
    throw new Error(t("That address points into this network, so it wasn't opened."));
  }
  return { parsed, addresses };
}

/** Refuses a URL that isn't http(s) or whose host is (or resolves to) a non-public address. */
export async function checkPublic(url: string, lookup: LookupAddresses = defaultLookup): Promise<void> {
  await resolvePublic(url, lookup);
}

/** A Node `net.connect` lookup callback pinned strictly to pre-validated addresses (no second DNS resolution). */
function pinnedLookup(addresses: ResolvedAddress[]): LookupFunction {
  return ((_hostname, options, callback) => {
    process.nextTick(() => {
      if (typeof options === "object" && options !== null && options.all) {
        callback(null, addresses);
        return;
      }
      const wantFamily = typeof options === "number" ? options : options?.family;
      const picked = (wantFamily === 4 || wantFamily === 6 ? addresses.find((a) => a.family === wantFamily) : undefined) ?? addresses[0];
      callback(null, picked.address, picked.family);
    });
  }) as LookupFunction;
}

/**
 * Sends one HTTP(S) request pinned to `addresses` (already validated as public), preserving the original hostname
 * for TLS SNI / certificate validation and the HTTP `Host` header.
 */
export function pinnedFetch(parsed: URL, addresses: ResolvedAddress[], init?: RequestInit): Promise<Response> {
  return new Promise((resolve, reject) => {
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("The operation was aborted.", "AbortError"));
      return;
    }
    const headers: Record<string, string> = { "accept-encoding": "gzip, deflate, br" };
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
    }
    const method = (init?.method ?? "GET").toUpperCase();
    const transport = parsed.protocol === "https:" ? https : http;
    const req = transport.request(parsed, {
      method,
      headers,
      lookup: pinnedLookup(addresses),
      ...(parsed.protocol === "https:" ? { servername: parsed.hostname.replace(/^\[|\]$/g, "") } : {}),
    });

    const onAbort = () => {
      const err = signal?.reason ?? new DOMException("The operation was aborted.", "AbortError");
      req.destroy(err instanceof Error ? err : new Error(String(err)));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    req.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    });

    req.on("response", (res) => {
      const responseHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) responseHeaders.append(k, item);
        } else {
          responseHeaders.set(k, v);
        }
      }
      const status = res.statusCode ?? 200;
      const encoding = (res.headers["content-encoding"] ?? "").toLowerCase().trim();
      let stream: Readable = res;
      // `pipeline`, not `pipe`: an aborted or dropped download then ends the unpacked stream too, instead of leaving
      // its reader waiting forever. The reader gets the error from the stream itself.
      const passed = () => {};
      if (!NO_BODY_STATUS.has(status) && method !== "HEAD") {
        if (encoding === "gzip" || encoding === "x-gzip") {
          const gunzip = createGunzip();
          pipeline(res, gunzip, passed);
          stream = gunzip;
          responseHeaders.delete("content-encoding");
          responseHeaders.delete("content-length");
        } else if (encoding === "deflate") {
          const inflate = createInflate();
          pipeline(res, inflate, passed);
          stream = inflate;
          responseHeaders.delete("content-encoding");
          responseHeaders.delete("content-length");
        } else if (encoding === "br") {
          const brotli = createBrotliDecompress();
          pipeline(res, brotli, passed);
          stream = brotli;
          responseHeaders.delete("content-encoding");
          responseHeaders.delete("content-length");
        }
      }
      const cleanup = () => { signal?.removeEventListener("abort", onAbort); };
      stream.once("end", cleanup);
      stream.once("close", cleanup);
      stream.once("error", cleanup);
      const body = NO_BODY_STATUS.has(status) || method === "HEAD"
        ? null
        : (Readable.toWeb(stream) as unknown as BodyInit);
      resolve(new Response(body, { status, statusText: res.statusMessage ?? "", headers: responseHeaders }));
    });

    if (init?.body !== undefined && init?.body !== null) {
      if (typeof init.body === "string" || init.body instanceof Uint8Array || Buffer.isBuffer(init.body)) {
        req.end(init.body);
      } else {
        req.destroy(new Error("Unsupported request body for pinnedFetch."));
      }
    } else {
      req.end();
    }
  });
}

export interface PublicFetchOptions {
  /** Default per-request timeout when `init?.signal` is not provided. */
  timeoutMs?: number;
  /** Tests: stand-in DNS resolver. */
  lookup?: LookupAddresses;
  /** Tests: stand-in pinned transport. */
  transport?: (parsed: URL, addresses: ResolvedAddress[], init?: RequestInit) => Promise<Response>;
}

/**
 * Safe public-internet `fetch`: every hop (initial URL and each redirect) resolves DNS once, rejects non-public IPs,
 * and connects strictly to the resolved public IP so DNS rebinding cannot redirect the socket to a private host.
 */
export function publicFetch(options: PublicFetchOptions = {}): Get {
  const lookup = options.lookup ?? defaultLookup;
  const transport = options.transport ?? pinnedFetch;
  return async (url, init) => {
    const requestInit: RequestInit = options.timeoutMs && !init?.signal
      ? { ...init, signal: AbortSignal.timeout(options.timeoutMs) }
      : { ...init };
    let at = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const { parsed, addresses } = await resolvePublic(at, lookup);
      const answer = await transport(parsed, addresses, { ...requestInit, redirect: "manual" });
      const location = answer.status >= 300 && answer.status < 400 ? answer.headers.get("location") : null;
      if (!location) return answer;
      await answer.body?.cancel().catch(() => undefined);
      at = new URL(location, at).href;
    }
    throw new Error(t("That address redirected too many times."));
  };
}

/**
 * `get`, with every hop (the first address and each redirect) required to be a public http(s) host.
 * When `get` is omitted, uses the DNS-pinning `publicFetch` transport (immune to DNS rebinding).
 */
export function publicOnly(get?: Get, lookup: LookupAddresses = defaultLookup): Get {
  if (!get) return publicFetch({ lookup });
  return async (url, init) => {
    let at = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await resolvePublic(at, lookup);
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
