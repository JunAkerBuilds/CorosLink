// CARTO Basemaps (optional): the athlete's own CARTO key for CARTO's Light and Dark raster maps. The key is kept
// sealed with the OS keychain and never sent to the page: the page asks for tiles at /tiles/carto/:style/:z/:x/:y and
// this adds the key on the way to CARTO. Without a key there are no CARTO tiles (Maps keeps its keyless base maps).
//   GET /carto → { hasKey }     PUT /carto { key: string | null } → { hasKey, checked? }     POST /carto/check
// CARTO never refuses a key outright: a key it doesn't take gets 200 tiles with "API KEY REQUIRED" drawn on them,
// whose ETag starts with "wm-" (watermark). That is how a key is checked.
import { existsSync, mkdirSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Sealer } from "../secrets";
import { sealOrNull } from "../setAside";
import { t } from "@/lib/i18n";

const STYLES: Record<string, string> = { light: "light_all", dark: "dark_all" };
const SUBDOMAINS = ["a", "b", "c", "d"];

export interface CartoHost {
  folder: string;
  sealer: Sealer;
  fetch?: typeof fetch;
}

/** CARTO's "API KEY REQUIRED" tile. */
export const isWatermark = (res: Response) => /^(W\/)?"?wm-/.test(res.headers.get("ETag") ?? "");

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const problem = (message: string, code: string, status = 400) => json({ error: { code, message } }, status);

export class Carto {
  private readonly keyFile: string;
  private key: string | null | undefined;

  constructor(private readonly host: CartoHost) {
    mkdirSync(host.folder, { recursive: true });
    this.keyFile = path.join(host.folder, "carto-key.bin");
  }

  async answer(request: Request, sub: string): Promise<Response | null> {
    const pathOnly = sub.split("?")[0];
    const method = request.method.toUpperCase();
    if (pathOnly === "/carto") {
      if (method === "GET") return json({ hasKey: (await this.savedKey()) !== null });
      if (method !== "PUT") return problem(t("That isn't something this page can do."), "method", 405);
      const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
      if (!body || (typeof body.key !== "string" && body.key !== null)) return problem(t("The request wasn't readable."), "bad_request");
      const key = typeof body.key === "string" ? body.key.trim() : "";
      if (key && !/^[\x21-\x7e]{8,400}$/.test(key)) return problem(t("That doesn't look like a CARTO key."), "carto_key");
      if (!key) { await this.setKey(null); return json({ hasKey: false }); }
      const checked = await this.check(key);
      if (checked === "rejected") return problem(t("CARTO didn't accept that key. Check you copied all of it from CARTO's email."), "carto_key");
      await this.setKey(key);
      return json({ hasKey: true, checked });
    }
    if (pathOnly === "/carto/check") {
      if (method !== "POST") return problem(t("That isn't something this page can do."), "method", 405);
      const key = await this.savedKey();
      if (!key) return problem(t("Add your CARTO key first."), "carto_key");
      const checked = await this.check(key);
      if (checked === "rejected") return problem(t("CARTO doesn't accept the saved key any more. Paste a new one, or remove it."), "carto_key");
      return json({ hasKey: true, checked });
    }
    const tile = /^\/tiles\/carto\/(light|dark)\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/.exec(pathOnly);
    if (!tile) return null;
    if (method !== "GET") return problem(t("That isn't something this page can do."), "method", 405);
    const [z, x, y] = [Number(tile[2]), Number(tile[3]), Number(tile[4])];
    if (z > 20 || x >= 2 ** z || y >= 2 ** z) return new Response(null, { status: 404 });
    const key = await this.savedKey();
    if (!key) return new Response(null, { status: 404 });
    const sd = SUBDOMAINS[(x + y) % SUBDOMAINS.length];
    try {
      const res = await (this.host.fetch ?? fetch)(`https://${sd}.basemaps.cartocdn.com/${STYLES[tile[1]]}/${z}/${x}/${y}@2x.png?key=${encodeURIComponent(key)}`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return new Response(null, { status: res.status === 404 ? 404 : 502 });
      return new Response(await res.arrayBuffer(), {
        headers: { "Content-Type": res.headers.get("Content-Type") ?? "image/png", "Cache-Control": "private, max-age=86400" },
      });
    } catch {
      return new Response(null, { status: 504 });
    }
  }

  /** Asks CARTO for one tile: a real map tile means the key works, the watermark means it doesn't. */
  async check(key: string): Promise<"ok" | "rejected" | "unreachable"> {
    try {
      const res = await (this.host.fetch ?? fetch)(`https://a.basemaps.cartocdn.com/light_all/1/0/0.png?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15_000) });
      if (res.status === 401 || res.status === 403) return "rejected";
      if (!res.ok) return "unreachable";
      return isWatermark(res) ? "rejected" : "ok";
    } catch {
      return "unreachable";
    }
  }

  /** Keeps a CARTO key brought from CorosLink (coroslink/move.ts) when none is saved here. */
  async adoptKey(key: string): Promise<boolean> {
    const clean = key.trim();
    if (!/^[\x21-\x7e]{8,400}$/.test(clean) || (await this.savedKey())) return false;
    await this.setKey(clean);
    return true;
  }

  private async savedKey(): Promise<string | null> {
    if (this.key !== undefined) return this.key;
    if (!existsSync(this.keyFile)) return (this.key = null);
    const old = await this.host.sealer.openOld?.(await readFile(this.keyFile)).catch(() => null);
    if (old) return (this.key = old || null);
    try {
      const { text, stale } = await this.host.sealer.decrypt(await readFile(this.keyFile));
      if (stale) await writeFile(this.keyFile, await this.host.sealer.encrypt(text), { mode: 0o600 });
      return (this.key = text || null);
    } catch {
      return (this.key = null);
    }
  }

  private async setKey(key: string | null): Promise<void> {
    // Without a keychain the key is kept in memory only, and an older one on disk goes.
    const sealed = key ? await sealOrNull(this.host.sealer, key) : null;
    if (sealed) await writeFile(this.keyFile, sealed, { mode: 0o600 });
    else await rm(this.keyFile, { force: true });
    this.key = key;
  }
}
