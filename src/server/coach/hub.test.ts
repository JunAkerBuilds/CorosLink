import { afterEach, describe, expect, it, vi } from "vitest";
import { coachHub } from "./hub";

const session = { accessToken: "t", userId: "42", regionId: "1", baseURL: "https://teamapi.coros.com" };

afterEach(() => { vi.unstubAllGlobals(); });

describe("Coach's Training Hub client", () => {
  it("cancels a Hub request when the answer stops and bounds it with a timeout", async () => {
    let seen: AbortSignal | null = null;
    vi.stubGlobal("fetch", async (_url: unknown, init?: RequestInit) => {
      seen = init?.signal ?? null;
      return Response.json({ result: "0000", data: {} });
    });
    const stop = new AbortController();
    const hub = coachHub(stop.signal);
    await hub.get("account/query", {}, session);
    expect(seen).not.toBeNull();
    expect(seen!.aborted).toBe(false);
    stop.abort();
    expect(seen!.aborted).toBe(true);
  });

  it("stops a request that doesn't finish within the timeout", async () => {
    vi.stubGlobal("fetch", (_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
    }));
    await expect(coachHub(new AbortController().signal, 5).get("account/query", {}, session)).rejects.toThrow();
  });
});
