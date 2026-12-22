import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CookieJar } from "./cookieJar";
import type { Sealer } from "./secrets";

const plain: Sealer = { encrypt: async (t) => Buffer.from(`sealed:${t}`), decrypt: async (b) => ({ text: b.toString().slice(7), stale: false }) };
const file = () => path.join(mkdtempSync(path.join(tmpdir(), "jar-")), "cookies.bin");

describe("cookie jar", () => {
  it("keeps cookies by path and drops expired ones", async () => {
    const jar = await CookieJar.open(file(), plain);
    jar.set("a", "1", { path: "/api/hub", maxAge: 60 });
    jar.set("b", "2", { maxAge: 0 });
    expect(jar.get("a", "/api/hub/calendar")).toBe("1");
    expect(jar.get("a", "/api/account/session")).toBeUndefined();
    expect(jar.get("b", "/")).toBeUndefined();
  });

  it("matches cookie paths only at a segment boundary", async () => {
    const jar = await CookieJar.open(file(), plain);
    jar.set("a", "1", { path: "/api/hub", maxAge: 60 });
    expect(jar.get("a", "/api/hub")).toBe("1");
    expect(jar.get("a", "/api/hub/calendar")).toBe("1");
    expect(jar.get("a", "/api/hubness")).toBeUndefined();
    jar.set("root", "2", { path: "/", maxAge: 60 });
    expect(jar.get("root", "/api/sync")).toBe("2");
  });

  it("saves sealed and reads it back", async () => {
    const where = file();
    const jar = await CookieJar.open(where, plain);
    jar.set("clink_account", "token", { path: "/" });
    await jar.save();
    expect(readFileSync(where, "utf8").startsWith("sealed:")).toBe(true);
    expect((await CookieJar.open(where, plain)).get("clink_account", "/api/sync")).toBe("token");
  });

  it("starts empty when the file can't be read", async () => {
    const broken: Sealer = { ...plain, decrypt: async () => { throw new Error("other computer"); } };
    expect((await CookieJar.open(file(), broken)).all("/")).toEqual([]);
  });

  it("keeps a jar it can't open aside and says so, rather than writing over it", async () => {
    const where = file();
    writeFileSync(where, "sealed-elsewhere");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken: Sealer = { ...plain, decrypt: async () => { throw new Error("keychain refused"); } };
    const jar = await CookieJar.open(where, broken);
    jar.set("clink_account", "token", { path: "/" });
    await jar.save();
    expect(readFileSync(`${where}.unreadable`, "utf8")).toBe("sealed-elsewhere");
    expect(String(logged.mock.calls[0]?.[0])).toMatch(/cookies\.bin\) couldn't be opened \(keychain refused\)/);
    // No file at all is only a first run: nothing kept, nothing said.
    logged.mockClear();
    const none = file();
    await CookieJar.open(none, broken);
    expect(logged).not.toHaveBeenCalled();
    expect(existsSync(`${none}.unreadable`)).toBe(false);
    logged.mockRestore();
  });
});
