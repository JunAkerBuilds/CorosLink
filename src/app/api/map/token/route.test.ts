import { afterEach, describe, expect, it, vi } from "vitest";
import { setMapTokenSource } from "@/server/local/mapToken";
import { GET } from "./route";

vi.mock("@/server/local/http", () => ({
  readAccount: async () => ({ token: "t", expiresAt: Date.now() + 60_000, viewer: { id: "me" } }),
  json: (body: unknown, status = 200) => Response.json(body, { status }),
  notReady: () => Response.json({ error: { code: "signed_out" } }, { status: 401 }),
}));

const SAVED = "pk.eyJ1Ijoic2F2ZWQifQ.abcdefgh12345678";
const ENV = "pk.eyJ1IjoiZW52In0.abcdefgh12345678";
const token = async () => ((await (await GET()).json()) as { token: string | null }).token;

afterEach(() => {
  setMapTokenSource(async () => null);
  vi.unstubAllEnvs();
});

describe("/api/map/token", () => {
  it("is none with nothing saved and no MAPBOX_TOKEN", async () => {
    vi.stubEnv("MAPBOX_TOKEN", "");
    expect(await token()).toBeNull();
  });

  it("serves the token saved in Connections before MAPBOX_TOKEN", async () => {
    vi.stubEnv("MAPBOX_TOKEN", ENV);
    expect(await token()).toBe(ENV);
    setMapTokenSource(async () => SAVED);
    expect(await token()).toBe(SAVED);
  });

  it("never serves a secret token, and a source that fails counts as none", async () => {
    vi.stubEnv("MAPBOX_TOKEN", "sk.eyJ1IjoiZW52In0.abcdefgh12345678");
    expect(await token()).toBeNull();
    setMapTokenSource(async () => { throw new Error("keychain locked"); });
    vi.stubEnv("MAPBOX_TOKEN", ENV);
    expect(await token()).toBe(ENV);
  });
});
