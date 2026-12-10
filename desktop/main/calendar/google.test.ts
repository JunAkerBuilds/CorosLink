import { describe, expect, it, vi } from "vitest";
import { buildEvent } from "./events";
import { GoogleCalendarClient, googleAuthorizeUrl, googleEventId, toGoogleEventBody } from "./google";
import { CalendarProblem } from "./icloud";

describe("Google Calendar OAuth & API v3 client", () => {
  const creds = { clientId: "123.apps.googleusercontent.com", clientSecret: "GOCSPX-secret" };

  it("builds PKCE S256 authorization URL with offline access", () => {
    const { url, verifier, state } = googleAuthorizeUrl(creds.clientId, "http://127.0.0.1:45678/callback");
    const parsed = new URL(url);
    expect(parsed.origin).toBe("https://accounts.google.com");
    expect(parsed.searchParams.get("client_id")).toBe(creds.clientId);
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.get("access_type")).toBe("offline");
    expect(parsed.searchParams.get("prompt")).toBe("consent");
    expect(parsed.searchParams.get("state")).toBe(state);
    expect(verifier.length).toBeGreaterThan(40);
  });

  it("completes OAuth PKCE flow, lists calendars, and extracts primary email", async () => {
    let openedUrl = "";
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "ya29.access", refresh_token: "1//refresh", expires_in: 3600 });
      }
      if (url.startsWith("https://www.googleapis.com/calendar/v3/users/me/calendarList")) {
        return Response.json({
          items: [
            { id: "runner@gmail.com", summary: "runner@gmail.com", primary: true },
            { id: "clink-cal@group.calendar.google.com", summary: "C-LINK", backgroundColor: "#53cba1" },
          ],
        });
      }
      return new Response("Not found", { status: 404 });
    });

    const client = new GoogleCalendarClient({
      openExternal: (u) => { openedUrl = u; },
      openLoopback: async () => ({
        redirectUri: "http://127.0.0.1:51234/callback",
        waitForCode: async (expectedState) => {
          expect(new URL(openedUrl).searchParams.get("state")).toBe(expectedState);
          return "auth-code-xyz";
        },
        close: vi.fn(),
      }),
      fetch: fetcher as unknown as typeof fetch,
      now: () => 1_700_000_000_000,
    });

    const result = await client.authorize(creds);
    expect(result.email).toBe("runner@gmail.com");
    expect(result.tokens.access).toBe("ya29.access");
    expect(result.tokens.refresh).toBe("1//refresh");
    expect(result.calendars).toHaveLength(2);
  });

  it("refreshes expired tokens and incrementally creates, updates, recreates externally deleted, and deletes events", async () => {
    let nextId = 1;
    let deletedOnce = false;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "ya29.fresh", expires_in: 3600 });
      }
      if (method === "POST" && url.endsWith("/events")) {
        return Response.json({ id: `g-ev-${nextId++}` });
      }
      if (method === "PATCH" && url.includes("/events/")) {
        if (!deletedOnce) {
          deletedOnce = true;
          return new Response("Gone", { status: 410 });
        }
        return Response.json({ id: url.split("/events/")[1] });
      }
      if (method === "DELETE" && url.includes("/events/")) {
        return new Response(null, { status: 204 });
      }
      return new Response("Not found", { status: 404 });
    });

    const savedTokens: unknown[] = [];
    const client = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
    });

    const expiredTokens = { access: "ya29.old", refresh: "1//refresh", expiresAt: 1_999_000_000_000 };
    const ev1 = buildEvent({ key: "activity:1", kind: "completed", summary: "Run 1", description: "10 km", category: "Running", allDay: false, start: "2026-06-08T07:00:00.000Z", end: "2026-06-08T07:45:00.000Z" });
    const ev2 = buildEvent({ key: "workout:w1:2026-06-12", kind: "planned", summary: "Track", description: "8x400m", category: "Track", allDay: true, start: "2026-06-12", end: "2026-06-13" });

    expect(toGoogleEventBody(ev2).start).toEqual({ date: "2026-06-12" });
    expect(toGoogleEventBody(ev1).start).toEqual({ dateTime: "2026-06-08T07:00:00.000Z" });

    const first = await client.sync(creds, expiredTokens, async (t) => { savedTokens.push(t); }, "cal-1", [ev1, ev2], {});
    expect(savedTokens).toHaveLength(1);
    expect(first.counts).toEqual({ created: 2, updated: 0, deleted: 0, unchanged: 0, total: 2 });

    // Second sync: ev1 modified and externally deleted in Google (410 -> recreated), ev2 deleted locally
    const ev1Modified = buildEvent({ key: "activity:1", kind: "completed", summary: "Run 1 (Edited)", description: "10 km", category: "Running", allDay: false, start: "2026-06-08T07:00:00.000Z", end: "2026-06-08T07:45:00.000Z" });
    const freshTokens = { access: "ya29.fresh", refresh: "1//refresh", expiresAt: 2_003_600_000_000 };
    const second = await client.sync(creds, freshTokens, async () => {}, "cal-1", [ev1Modified], first.state);
    expect(second.counts).toEqual({ created: 1, updated: 0, deleted: 1, unchanged: 0, total: 1 });
    expect(second.state["activity:1"].remoteId).toBe("g-ev-3");
  });

  it("throws auth CalendarProblem when refresh token is revoked (invalid_grant)", async () => {
    const fetcher = vi.fn(async () => Response.json({ error: "invalid_grant" }, { status: 400 }));
    const client = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
    });
    const expired = { access: "old", refresh: "revoked", expiresAt: 1 };
    await expect(client.listCalendars(creds, expired, async () => {})).rejects.toMatchObject({
      name: "CalendarProblem",
      code: "auth",
    } satisfies Partial<CalendarProblem>);
  });

  it("forces one token refresh on 401 and retries, only failing auth if the retry also gets 401", async () => {
    let calls = 0;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "ya29.rotated", expires_in: 3600 });
      }
      calls++;
      const auth = new Headers(init?.headers).get("authorization");
      if (auth === "Bearer ya29.stale") return new Response("Unauthorized", { status: 401 });
      return Response.json({ items: [{ id: "me@gmail.com", summary: "Primary", primary: true }] });
    });

    const saved: string[] = [];
    const client = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
    });

    // Not expired by local clock, yet server returns 401 -> forces refresh and succeeds
    const stillValidByClock = { access: "ya29.stale", refresh: "1//refresh", expiresAt: 2_003_600_000_000 };
    const result = await client.listCalendars(creds, stillValidByClock, async (t) => { saved.push(t.access); });
    expect(result.email).toBe("me@gmail.com");
    expect(saved).toEqual(["ya29.rotated"]);
    expect(calls).toBe(2);

    // If the refreshed token still gets 401, throws auth CalendarProblem
    const always401 = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "ya29.bad", expires_in: 3600 });
      }
      return new Response("Unauthorized", { status: 401 });
    });
    const client2 = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: always401 as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
    });
    await expect(client2.listCalendars(creds, stillValidByClock, async () => {})).rejects.toMatchObject({ code: "auth" });
  });

  it("retries 403 rateLimitExceeded and 429 with backoff, and reports rate when exhausted", async () => {
    let attempts = 0;
    const sleeps: number[] = [];
    const fetcher = vi.fn(async () => {
      attempts++;
      if (attempts === 1) {
        return Response.json({ error: { message: "Rate Limit Exceeded", errors: [{ reason: "userRateLimitExceeded" }] } }, { status: 403 });
      }
      if (attempts === 2) {
        return Response.json({ error: { message: "Too Many Requests" } }, { status: 429, headers: { "retry-after": "1" } });
      }
      return Response.json({ items: [{ id: "cal@gmail.com", summary: "Main", primary: true }] });
    });
    const client = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
      sleep: async (ms) => { sleeps.push(ms); },
    });
    const tokens = { access: "ya29.ok", refresh: "1//r", expiresAt: 2_003_600_000_000 };
    const res = await client.listCalendars(creds, tokens, async () => {});
    expect(res.calendars).toHaveLength(1);
    expect(attempts).toBe(3);
    expect(sleeps).toEqual([500, 1000]);

    // Exhausted 403 rate limit -> "rate" instead of "forbidden"
    const alwaysRateLimited = vi.fn(async () =>
      Response.json({ error: { message: "Rate Limit Exceeded", errors: [{ reason: "rateLimitExceeded" }] } }, { status: 403 }),
    );
    const client2 = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: alwaysRateLimited as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
      sleep: async () => {},
    });
    await expect(client2.listCalendars(creds, tokens, async () => {})).rejects.toMatchObject({ code: "rate" });
  });

  it("reports partial ledger state on mid-sync failure and preserves prefixed keys", async () => {
    let created = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        created++;
        if (created === 1) return Response.json({ id: "g-first" });
        return Response.json({ error: { message: "Server Error" } }, { status: 500 });
      }
      return new Response(null, { status: 204 });
    });
    const client = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
    });
    const tokens = { access: "ya29.ok", refresh: "1//r", expiresAt: 2_003_600_000_000 };
    const ev1 = buildEvent({ key: "activity:1", kind: "completed", summary: "Run 1", description: "", category: "Running", allDay: false, start: "2026-06-08T07:00:00.000Z", end: "2026-06-08T07:30:00.000Z" });
    const ev2 = buildEvent({ key: "activity:2", kind: "completed", summary: "Run 2", description: "", category: "Running", allDay: false, start: "2026-06-09T07:00:00.000Z", end: "2026-06-09T07:30:00.000Z" });

    let savedPartial: Record<string, { remoteId: string; hash: string }> | null = null;
    await expect(
      client.sync(creds, tokens, async () => {}, "cal-1", [ev1, ev2], { "coros:2026-06-15:1": { remoteId: "g-coros", hash: "h" } }, {
        preservePrefixes: ["coros:"],
        onPartialState: (s) => { savedPartial = { ...s }; },
      }),
    ).rejects.toThrow(CalendarProblem);

    expect(savedPartial).toBeTruthy();
    expect(Object.keys(savedPartial!)).toContain("coros:2026-06-15:1");
    expect(Object.values(savedPartial!).some((v) => v.remoteId === "g-first")).toBe(true);
  });

  it("aborts hanging requests when requestTimeoutMs elapses", async () => {
    const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }),
    );
    const client = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
      requestTimeoutMs: 25,
    });
    const tokens = { access: "ya29.ok", refresh: "1//r", expiresAt: 2_003_600_000_000 };
    await expect(client.listCalendars(creds, tokens, async () => {})).rejects.toMatchObject({ code: "network" });
  });

  it("uses deterministic base32hex event IDs and recovers from 409 via PATCH without duplicating", async () => {
    const ev = buildEvent({ key: "activity:dedup", kind: "completed", summary: "Tempo", description: "10 km", category: "Running", allDay: false, start: "2026-06-08T07:00:00.000Z", end: "2026-06-08T07:45:00.000Z" });
    const detId = googleEventId(ev.key);
    expect(detId).toMatch(/^[a-v0-9]{5,1024}$/);

    const calls: { method: string; url: string; id?: string }[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as { id?: string }) : undefined;
      calls.push({ method, url, id: body?.id });
      if (method === "POST" && url.endsWith("/events")) {
        return new Response("Conflict", { status: 409 });
      }
      if (method === "PATCH" && url.endsWith(`/events/${detId}`)) {
        return Response.json({ id: detId });
      }
      return new Response(null, { status: 204 });
    });

    const client = new GoogleCalendarClient({
      openExternal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => 2_000_000_000_000,
    });
    const tokens = { access: "ya29.ok", refresh: "1//r", expiresAt: 2_003_600_000_000 };
    const res = await client.sync(creds, tokens, async () => {}, "cal-1", [ev], {});
    expect(res.state[ev.key].remoteId).toBe(detId);
    expect(calls.map((c) => c.method)).toEqual(["POST", "PATCH"]);
    expect(calls[0].id).toBe(detId);
  });
});
