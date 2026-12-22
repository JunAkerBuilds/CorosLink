// Mapbox (optional): the athlete's own public Mapbox token, which draws a recorded route on a Mapbox map
// (src/components/viz/ActivityMapbox.tsx). Without one the route goes on MapLibre over open tiles. Mapbox GL runs in
// the page and asks Mapbox for tiles itself, so the token has to reach the page: only a public `pk.` token is taken,
// never a secret `sk.` one. It is kept sealed with the OS keychain like the other keys.
//   GET /mapbox → { hasKey }     PUT /mapbox { key: string | null } → { hasKey, checked? }     POST /mapbox/check
import { existsSync, mkdirSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Sealer } from "../secrets";
import { sealOrNull } from "../setAside";
import { t } from "@/lib/i18n";

export interface MapboxHost {
  folder: string;
  sealer: Sealer;
  fetch?: typeof fetch;
}

/** A public Mapbox token: `pk.` and the two dot-separated parts Mapbox adds. */
const PUBLIC_TOKEN = /^pk\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const problem = (message: string, code: string, status = 400) => json({ error: { code, message } }, status);

export class Mapbox {
  private readonly keyFile: string;
  private key: string | null | undefined;

  constructor(private readonly host: MapboxHost) {
    mkdirSync(host.folder, { recursive: true });
    this.keyFile = path.join(host.folder, "mapbox-token.bin");
  }

  async answer(request: Request, sub: string): Promise<Response | null> {
    const pathOnly = sub.split("?")[0];
    const method = request.method.toUpperCase();
    if (pathOnly === "/mapbox") {
      if (method === "GET") return json({ hasKey: (await this.token()) !== null });
      if (method !== "PUT") return problem(t("That isn't something this page can do."), "method", 405);
      const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
      if (!body || (typeof body.key !== "string" && body.key !== null)) return problem(t("The request wasn't readable."), "bad_request");
      const key = typeof body.key === "string" ? body.key.trim() : "";
      if (!key) { await this.setKey(null); return json({ hasKey: false }); }
      if (key.startsWith("sk.")) return problem(t("That's a secret Mapbox token. Paste a public one: it starts with pk."), "mapbox_key");
      if (!PUBLIC_TOKEN.test(key)) return problem(t("That doesn't look like a Mapbox token. A public one starts with pk."), "mapbox_key");
      const checked = await this.check(key);
      if (checked === "rejected") return problem(t("Mapbox didn't accept that token. Check you copied all of it from your Mapbox account."), "mapbox_key");
      await this.setKey(key);
      return json({ hasKey: true, checked });
    }
    if (pathOnly === "/mapbox/check") {
      if (method !== "POST") return problem(t("That isn't something this page can do."), "method", 405);
      const key = await this.token();
      if (!key) return problem(t("Add your Mapbox token first."), "mapbox_key");
      const checked = await this.check(key);
      if (checked === "rejected") return problem(t("Mapbox doesn't accept the saved token any more. Paste a new one, or remove it."), "mapbox_key");
      return json({ hasKey: true, checked });
    }
    return null;
  }

  /** Asks Mapbox about the token: valid, refused (invalid, expired, revoked), or no answer. */
  async check(key: string): Promise<"ok" | "rejected" | "unreachable"> {
    try {
      const res = await (this.host.fetch ?? fetch)(`https://api.mapbox.com/tokens/v2?access_token=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15_000) });
      const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
      if (res.ok && body?.code === "TokenValid") return "ok";
      if (res.status === 401 || res.status === 403 || (typeof body?.code === "string" && body.code.startsWith("Token"))) return "rejected";
      return "unreachable";
    } catch {
      return "unreachable";
    }
  }

  /** The saved public token, for the page's map (src/app/api/map/token). */
  async token(): Promise<string | null> {
    if (this.key !== undefined) return this.key;
    if (!existsSync(this.keyFile)) return (this.key = null);
    const old = await this.host.sealer.openOld?.(await readFile(this.keyFile)).catch(() => null);
    if (old) return (this.key = old && PUBLIC_TOKEN.test(old) ? old : null);
    try {
      const { text, stale } = await this.host.sealer.decrypt(await readFile(this.keyFile));
      if (stale) await writeFile(this.keyFile, await this.host.sealer.encrypt(text), { mode: 0o600 });
      return (this.key = PUBLIC_TOKEN.test(text) ? text : null);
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
