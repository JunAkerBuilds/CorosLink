import { randomBytes } from "node:crypto";
import http from "node:http";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { checkPublic, isNonPublicAddress, pinnedFetch, publicFetch, publicOnly, type ResolvedAddress } from "./publicFetch";

describe("fetches for addresses a stranger picked", () => {
  it("knows this computer and its network, however the address is written", () => {
    for (const inside of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.1.1", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fd00::1",
      // IPv4 inside IPv6: dotted, as a URL rewrites it, and NAT64.
      "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:c0a8:101", "64:ff9b::7f00:1", "::7f00:1"]) {
      expect(isNonPublicAddress(inside), inside).toBe(true);
    }
    for (const outside of ["8.8.8.8", "93.184.216.34", "2606:4700::1111", "::ffff:8.8.8.8", "::ffff:808:808"]) {
      expect(isNonPublicAddress(outside), outside).toBe(false);
    }
  });

  it("refuses a URL that names loopback as an IPv4-mapped address, and anything that isn't the web", async () => {
    await expect(checkPublic("http://[::ffff:127.0.0.1]:47410/feed")).rejects.toThrow();
    await expect(checkPublic("http://[::ffff:c0a8:101]/")).rejects.toThrow();
    await expect(checkPublic("file:///etc/passwd")).rejects.toThrow();
    await expect(checkPublic("http://8.8.8.8/feed")).resolves.toBeUndefined();
  });

  it("checks every redirect, and stops one that turns into this network", async () => {
    const asked: string[] = [];
    const get = publicOnly(async (url) => {
      asked.push(url);
      return new Response(null, { status: 302, headers: { location: "http://[::ffff:7f00:1]:8080/admin" } });
    });
    await expect(get("http://8.8.8.8/feed")).rejects.toThrow();
    expect(asked).toEqual(["http://8.8.8.8/feed"]);
  });

  it("resolves DNS once per hop and pins the validated public IP (immune to DNS rebinding)", async () => {
    let lookups = 0;
    const seen: { host: string; addresses: ResolvedAddress[] }[] = [];
    // Simulate a TTL=0 rebinding host: first lookup returns public 93.184.216.34, second returns loopback 127.0.0.1.
    const rebindingLookup = async (_host: string): Promise<ResolvedAddress[]> => {
      lookups += 1;
      return lookups === 1
        ? [{ address: "93.184.216.34", family: 4 }]
        : [{ address: "127.0.0.1", family: 4 }];
    };
    const get = publicFetch({
      lookup: rebindingLookup,
      transport: async (parsed, addresses) => {
        seen.push({ host: parsed.hostname, addresses });
        return new Response("ok", { status: 200 });
      },
    });
    const res = await get("https://rebind.example/feed.xml");
    expect(await res.text()).toBe("ok");
    // Only ONE DNS lookup occurred, and the transport received the exact validated public IP.
    expect(lookups).toBe(1);
    expect(seen).toEqual([{ host: "rebind.example", addresses: [{ address: "93.184.216.34", family: 4 }] }]);

    // A subsequent request whose lookup now resolves to 127.0.0.1 is rejected before transport runs.
    await expect(get("https://rebind.example/episode.mp3")).rejects.toThrow(/network/);
    expect(lookups).toBe(2);
    expect(seen).toHaveLength(1);
  });

  it("pinnedFetch connects directly to the pinned address while preserving the Host header", async () => {
    let receivedHost: string | undefined;
    const server = http.createServer((req, res) => {
      receivedHost = req.headers.host;
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("hello-pinned");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      // Unresolvable hostname `.invalid` proves pinnedFetch does not perform a second DNS lookup.
      const res = await pinnedFetch(
        new URL(`http://podcast.invalid:${port}/rss.xml`),
        [{ address: "127.0.0.1", family: 4 }],
      );
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("hello-pinned");
      expect(receivedHost).toBe(`podcast.invalid:${port}`);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each([["gzip", gzipSync], ["deflate", deflateSync], ["br", brotliCompressSync]] as const)("ends a stalled %s download when its time is up", async (encoding, pack) => {
    const packed = pack(randomBytes(200_000));
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Encoding": encoding });
      res.write(packed.subarray(0, packed.length / 2)); // and never the rest
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    try {
      const res = await pinnedFetch(new URL(`http://podcast.invalid:${port}/rss.xml`), [{ address: "127.0.0.1", family: 4 }], { signal: AbortSignal.timeout(300) });
      await expect(res.arrayBuffer()).rejects.toThrow();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 3000);

  it("still unpacks a whole compressed answer", async () => {
    const server = http.createServer((_req, res) => { res.writeHead(200, { "Content-Encoding": "gzip" }); res.end(gzipSync("feed")); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    try {
      const res = await pinnedFetch(new URL(`http://podcast.invalid:${port}/`), [{ address: "127.0.0.1", family: 4 }]);
      expect(await res.text()).toBe("feed");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
