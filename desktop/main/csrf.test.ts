import { describe, expect, it, vi } from "vitest";
import { hasValidAppOrigin, rejectUntrustedDesktopRequest } from "./csrf";

vi.mock("./apiRoutes.gen", () => ({
  API_ROUTES: [
    {
      pattern: "/api/test",
      module: {
        POST: (request: Request) => Response.json({
          origin: request.headers.get("origin"),
          site: request.headers.get("sec-fetch-site"),
          hub: request.headers.get("x-clink-hub"),
        }),
      },
    },
  ],
}));

const { answerApi } = await import("./api");

describe("CSRF and origin guard", () => {
  it("accepts requests with absent or matching clink://app origin metadata", () => {
    expect(hasValidAppOrigin(new Headers())).toBe(true);
    expect(hasValidAppOrigin(new Headers({ Origin: "clink://app", "Sec-Fetch-Site": "same-origin", Referer: "clink://app/settings" }))).toBe(true);
  });

  it("rejects foreign Origin, Sec-Fetch-Site, and Referer", () => {
    expect(hasValidAppOrigin(new Headers({ Origin: "https://evil.example" }))).toBe(false);
    expect(hasValidAppOrigin(new Headers({ Origin: "null" }))).toBe(false);
    expect(hasValidAppOrigin(new Headers({ "Sec-Fetch-Site": "cross-site" }))).toBe(false);
    expect(hasValidAppOrigin(new Headers({ "Sec-Fetch-Site": "same-site" }))).toBe(false);
    expect(hasValidAppOrigin(new Headers({ Referer: "https://evil.example/page" }))).toBe(false);
    expect(hasValidAppOrigin(new Headers({ Referer: "not-a-url" }))).toBe(false);
  });

  it("requires X-Clink-Hub: 1 on mutating /api/desktop/* requests and rejects foreign origins on all methods", () => {
    expect(rejectUntrustedDesktopRequest(new Request("clink://app/api/desktop/settings"))).toBeNull();
    expect(rejectUntrustedDesktopRequest(new Request("clink://app/api/desktop/settings", { method: "POST" }))?.status).toBe(403);
    expect(rejectUntrustedDesktopRequest(new Request("clink://app/api/desktop/maps/mapbox", { method: "PUT" }))?.status).toBe(403);
    expect(rejectUntrustedDesktopRequest(new Request("clink://app/api/desktop/phones?id=1", { method: "DELETE" }))?.status).toBe(403);
    expect(rejectUntrustedDesktopRequest(new Request("clink://app/api/desktop/settings", { method: "POST", headers: { "X-Clink-Hub": "1" } }))).toBeNull();
    expect(rejectUntrustedDesktopRequest(new Request("clink://app/api/desktop/settings", {
      method: "POST",
      headers: { "X-Clink-Hub": "1", Origin: "https://evil.example" },
    }))?.status).toBe(403);
    expect(rejectUntrustedDesktopRequest(new Request("clink://app/api/desktop/settings", {
      method: "GET",
      headers: { "Sec-Fetch-Site": "cross-site" },
    }))?.status).toBe(403);
  });

  it("answerApi rejects foreign origin headers instead of forging same-origin over them", async () => {
    const jar = { save: vi.fn(async () => {}) } as unknown as Parameters<typeof answerApi>[1];

    const badOrigin = await answerApi(new Request("clink://app/api/test", {
      method: "POST",
      headers: { Origin: "https://evil.example", "X-Clink-Hub": "1" },
    }), jar);
    expect(badOrigin.status).toBe(403);

    const badSite = await answerApi(new Request("clink://app/api/test", {
      method: "POST",
      headers: { "Sec-Fetch-Site": "cross-site", "X-Clink-Hub": "1" },
    }), jar);
    expect(badSite.status).toBe(403);

    const badHost = await answerApi(new Request("https://evil.example/api/test", {
      method: "POST",
      headers: { "X-Clink-Hub": "1" },
    }), jar);
    expect(badHost.status).toBe(403);

    const valid = await answerApi(new Request("clink://app/api/test", {
      method: "POST",
      headers: { "X-Clink-Hub": "1" },
    }), jar);
    expect(valid.status).toBe(200);
    expect(await valid.json()).toEqual({ origin: "clink://app", site: "same-origin", hub: "1" });
  });
});
