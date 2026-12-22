import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Sealer } from "../secrets";
import { Carto } from "./carto";

const sealer: Sealer = {
  encrypt: async (text) => Buffer.from(`sealed:${Buffer.from(text).toString("base64")}`),
  decrypt: async (data) => ({ text: Buffer.from(data.toString().slice(7), "base64").toString(), stale: false }),
};

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "clink-carto-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** CARTO as seen from here: real tiles for `good`, the "API KEY REQUIRED" watermark for any other key. */
function carto(good = "carto-key-0123456789abcdef") {
  const seen: string[] = [];
  const c = new Carto({
    folder: dir, sealer,
    fetch: (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      const ok = new URL(String(input)).searchParams.get("key") === good;
      return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "Content-Type": "image/png", ETag: ok ? '"a1b2c3"' : '"wm-da89c20e77c1-light"' } });
    }) as typeof fetch,
  });
  const ask = (method: string, sub: string, body?: unknown) =>
    c.answer(new Request(`clink://app/api/desktop/maps${sub}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), sub);
  return { ask, seen };
}

describe("CARTO Basemaps", () => {
  it("keeps the key sealed, never answers it, and adds it only to CARTO's tile requests", async () => {
    const { ask, seen } = carto();
    expect(await (await ask("GET", "/carto"))!.json()).toEqual({ hasKey: false });
    expect((await ask("GET", "/tiles/carto/light/3/2/1"))!.status).toBe(404);
    expect(seen).toEqual([]);

    const key = "carto-key-0123456789abcdef";
    const saved = await ask("PUT", "/carto", { key });
    expect(await saved!.json()).toEqual({ hasKey: true, checked: "ok" });
    seen.length = 0;
    const onDisk = readFileSync(path.join(dir, "carto-key.bin"), "utf8");
    expect(onDisk.startsWith("sealed:")).toBe(true);
    expect(onDisk).not.toContain(key);

    const tile = await ask("GET", "/tiles/carto/dark/3/2/1");
    expect(tile!.status).toBe(200);
    expect(tile!.headers.get("Content-Type")).toBe("image/png");
    expect(seen).toEqual([`https://d.basemaps.cartocdn.com/dark_all/3/2/1@2x.png?key=${key}`]);

    expect((await ask("PUT", "/carto", { key: "bad key" }))!.status).toBe(400);
    expect(await (await ask("PUT", "/carto", { key: null }))!.json()).toEqual({ hasKey: false });
    expect((await ask("GET", "/tiles/carto/light/3/2/1"))!.status).toBe(404);
  });

  it("refuses a key CARTO answers with its watermark, and says when the saved one stops working", async () => {
    const { ask } = carto();
    const refused = await ask("PUT", "/carto", { key: "not-carto-key-000" });
    expect(refused!.status).toBe(400);
    expect(await (await ask("GET", "/carto"))!.json()).toEqual({ hasKey: false });
    expect((await ask("POST", "/carto/check"))!.status).toBe(400);
    await ask("PUT", "/carto", { key: "carto-key-0123456789abcdef" });
    expect(await (await ask("POST", "/carto/check"))!.json()).toEqual({ hasKey: true, checked: "ok" });

    const revoked = carto("another-key-entirely");
    expect((await revoked.ask("POST", "/carto/check"))!.status).toBe(400);
  });

  it("keeps a key that couldn't be checked offline", async () => {
    const c = new Carto({ folder: dir, sealer, fetch: (async () => { throw new TypeError("offline"); }) as typeof fetch });
    const res = await c.answer(new Request("clink://app/api/desktop/maps/carto", { method: "PUT", body: JSON.stringify({ key: "carto-key-0123456789abcdef" }) }), "/carto");
    expect(await res!.json()).toEqual({ hasKey: true, checked: "unreachable" });
  });

  it("takes CorosLink's key only when none is saved", async () => {
    const c = new Carto({ folder: dir, sealer });
    expect(await c.adoptKey("carto-key-0123456789abcdef")).toBe(true);
    expect(await c.adoptKey("carto-key-ffffffffffffffff")).toBe(false);
  });

  it("only answers tiles that exist", async () => {
    const { ask } = carto();
    await ask("PUT", "/carto", { key: "carto-key-0123456789abcdef" });
    expect((await ask("GET", "/tiles/carto/light/2/4/0"))!.status).toBe(404);
    expect((await ask("GET", "/tiles/carto/light/21/0/0"))!.status).toBe(404);
    expect(await ask("GET", "/tiles/carto/voyager/1/0/0")).toBeNull();
    expect(await ask("GET", "/routes")).toBeNull();
  });

  it("without a keychain keeps the key in memory only, and reads the one an earlier version left", async () => {
    const none = async (): Promise<never> => { throw Object.assign(new Error("No OS keychain."), { name: "KeychainUnavailableError" }); };
    const bare = (openOld?: Sealer["openOld"]) => new Carto({ folder: dir, sealer: { encrypt: none, decrypt: none, openOld }, fetch: (async () => new Response("x", { headers: { ETag: '"a"' } })) as typeof fetch });
    const has = async (c: Carto) => (await c.answer(new Request("clink://app/api/desktop/maps/carto"), "/carto"))!.json();
    const c = bare();
    const put = await c.answer(new Request("clink://app/api/desktop/maps/carto", { method: "PUT", body: JSON.stringify({ key: "carto-key-0123456789abcdef" }) }), "/carto");
    expect(put!.status).toBe(200);
    expect(await has(c)).toEqual({ hasKey: true });
    expect(existsSync(path.join(dir, "carto-key.bin"))).toBe(false);
    writeFileSync(path.join(dir, "carto-key.bin"), "old");
    expect(await has(bare(async () => "carto-old-key-01234"))).toEqual({ hasKey: true });
    expect(await has(bare(async () => null))).toEqual({ hasKey: false });
  });
});
