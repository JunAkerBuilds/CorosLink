import { describe, expect, it } from "vitest";
import { checkPublic, isNonPublicAddress, publicOnly } from "./publicFetch";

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
});
