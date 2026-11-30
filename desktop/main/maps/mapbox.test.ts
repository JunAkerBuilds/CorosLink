import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Sealer } from "../secrets";
import { Mapbox } from "./mapbox";

const sealer: Sealer = {
  encrypt: async (text) => Buffer.from(`sealed:${Buffer.from(text).toString("base64")}`),
  decrypt: async (data) => ({ text: Buffer.from(data.toString().slice(7), "base64").toString(), stale: false }),
};

const GOOD = "pk.eyJ1IjoiYXRobGV0ZSJ9.abcdefgh12345678";
const REVOKED = "pk.eyJ1IjoicmV2b2tlZCJ9.zyxwvuts87654321";

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "clink-mapbox-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Mapbox's token endpoint as seen from here: `GOOD` is valid, any other token is refused, `offline` can't be reached. */
function mapbox(options: { offline?: boolean } = {}) {
  const seen: string[] = [];
  const m = new Mapbox({
    folder: dir, sealer,
    fetch: (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      if (options.offline) throw new TypeError("fetch failed");
      const valid = new URL(String(input)).searchParams.get("access_token") === GOOD;
      // As Mapbox answers: 200 either way, with the verdict in `code` (TokenValid, TokenInvalid, TokenExpired, TokenRevoked).
      return Response.json({ code: valid ? "TokenValid" : "TokenInvalid", token: { usage: "pk" } });
    }) as typeof fetch,
  });
  const ask = (method: string, sub: string, body?: unknown) =>
    m.answer(new Request(`clink://app/api/desktop/maps${sub}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), sub);
  return { m, ask, seen };
}

describe("Mapbox token", () => {
  it("checks a public token with Mapbox, keeps it sealed, and hands it to the activity map", async () => {
    const { m, ask, seen } = mapbox();
    expect(await (await ask("GET", "/mapbox"))!.json()).toEqual({ hasKey: false });
    expect(await m.token()).toBeNull();

    const saved = await ask("PUT", "/mapbox", { key: `  ${GOOD}  ` });
    expect(await saved!.json()).toEqual({ hasKey: true, checked: "ok" });
    expect(seen).toEqual([`https://api.mapbox.com/tokens/v2?access_token=${encodeURIComponent(GOOD)}`]);
    expect(readFileSync(path.join(dir, "mapbox-token.bin"), "utf8")).not.toContain(GOOD);
    expect(await m.token()).toBe(GOOD);
    // The page only learns whether there is one; the token itself goes out through /api/map/token.
    expect(await (await ask("GET", "/mapbox"))!.json()).toEqual({ hasKey: true });

    // A new instance (the next launch) opens the sealed file.
    expect(await new Mapbox({ folder: dir, sealer }).token()).toBe(GOOD);
  });

  it("refuses a secret token without sending it anywhere", async () => {
    const { m, ask, seen } = mapbox();
    const res = (await ask("PUT", "/mapbox", { key: "sk.eyJ1IjoiYXRobGV0ZSJ9.abcdefgh12345678" }))!;
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toMatch(/secret/);
    expect(seen).toEqual([]);
    expect(await m.token()).toBeNull();
  });

  it("refuses what isn't a token, and one Mapbox turns down", async () => {
    const { m, ask, seen } = mapbox();
    expect((await ask("PUT", "/mapbox", { key: "not a token" }))!.status).toBe(400);
    expect(seen).toEqual([]);
    expect((await ask("PUT", "/mapbox", { key: REVOKED }))!.status).toBe(400);
    expect(await m.token()).toBeNull();
  });

  it("saves the token when Mapbox can't be reached, and says it wasn't checked", async () => {
    const { m, ask } = mapbox({ offline: true });
    expect(await (await ask("PUT", "/mapbox", { key: GOOD }))!.json()).toEqual({ hasKey: true, checked: "unreachable" });
    expect(await m.token()).toBe(GOOD);
  });

  it("removes the token, and checks a saved one again on request", async () => {
    const { m, ask } = mapbox();
    expect((await ask("POST", "/mapbox/check"))!.status).toBe(400);
    await ask("PUT", "/mapbox", { key: GOOD });
    expect(await (await ask("POST", "/mapbox/check"))!.json()).toEqual({ hasKey: true, checked: "ok" });
    expect(await (await ask("PUT", "/mapbox", { key: null }))!.json()).toEqual({ hasKey: false });
    expect(await m.token()).toBeNull();
    expect(await new Mapbox({ folder: dir, sealer }).token()).toBeNull();
  });

  it("leaves other Maps paths to the other parts", async () => {
    const { ask } = mapbox();
    expect(await ask("GET", "/carto")).toBeNull();
  });
});
