import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dateToRef } from "@/data/sync/native";
import { LocalStore } from "../localStore";
import type { Sealer } from "../secrets";
import { CalendarSyncService } from "./service";

const plainSealer: Sealer = {
  encrypt: async (text) => Buffer.from(`SEALED:${text}`, "utf8"),
  decrypt: async (data) => {
    const s = data.toString("utf8");
    if (!s.startsWith("SEALED:")) throw new Error("bad cipher");
    return { text: s.slice(7), stale: false };
  },
};

const req = (route: string, body?: unknown) =>
  new Request(`clink://app/api/desktop/calendar-sync${route}`, body === undefined ? { method: "GET" } : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("CalendarSyncService", () => {
  const dirs: string[] = [];
  const makeDir = () => {
    const dir = mkdtempSync(path.join(tmpdir(), "clink-cal-test-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it("exports an .ics file, updates options, and keeps secrets out of status JSON", async () => {
    const dir = makeDir();
    const store = new LocalStore(path.join(dir, "clink.db"));
    store.seed([
      {
        collection: "activity",
        id: "act-1",
        body: { id: "act-1", name: "Tempo Run", sport: "run", start: dateToRef(new Date("2026-06-08T07:00:00.000Z")), distanceMeters: 8000, durationSeconds: 2400 },
      },
      {
        collection: "training.workout",
        id: "w-1",
        body: { id: "w-1", name: "Intervals", sport: "run", date: "2026-06-12", repeatWeeks: 1, items: [], summary: { detail: "6×1 km", metres: 6000, load: 80 }, savedAt: "2026-06-01T00:00:00.000Z" },
      },
    ]);

    const exportPath = path.join(dir, "exported.ics");
    const revealed: string[] = [];
    const service = new CalendarSyncService(dir, {
      store: () => store,
      sealer: plainSealer,
      openExternal: () => {},
      saveDialog: async () => exportPath,
      reveal: (p) => revealed.push(p),
      now: () => new Date("2026-06-10T12:00:00.000Z"),
    });

    // Save Google OAuth credentials and verify secret never leaks in status
    const credsRes = await service.answer(req("/google/credentials", {
      clientId: "999.apps.googleusercontent.com",
      clientSecret: "GOCSPX-top-secret-value",
    }));
    expect(credsRes.status).toBe(200);
    const credsJson = await credsRes.text();
    expect(credsJson).not.toContain("GOCSPX-top-secret-value");
    expect(JSON.parse(credsJson).google.hasCredentials).toBe(true);
    expect(JSON.parse(credsJson).itemCount).toBe(2);

    // Toggle includeCompleted off -> itemCount drops to 1
    const optRes = await service.answer(req("/options", { includeCompleted: false }));
    expect((await optRes.json()).itemCount).toBe(1);

    // Export .ics file
    const expRes = await service.answer(req("/export-ics", {}));
    const exp = await expRes.json();
    expect(exp).toEqual({ saved: true, file: "exported.ics", count: 1 });
    const icsText = readFileSync(exportPath, "utf8");
    expect(icsText).toContain("SUMMARY:Intervals");
    expect(icsText).not.toContain("SUMMARY:Tempo Run");

    // Reveal last exported file
    await service.answer(req("/reveal", {}));
    expect(revealed).toEqual([exportPath]);

    service.stop();
    store.close();
  });

  it("connects iCloud CalDAV, syncs events, and triggers debounced auto-sync on store writes", async () => {
    const dir = makeDir();
    const store = new LocalStore(path.join(dir, "clink.db"));
    let putCount = 0;

    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "PROPFIND" && url === "https://caldav.icloud.com/") {
        return new Response(`<d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:current-user-principal><d:href>/u1/principal/</d:href></d:current-user-principal></d:prop></d:propstat></d:response></d:multistatus>`, { status: 207 });
      }
      if (method === "PROPFIND" && url.endsWith("/u1/principal/")) {
        return new Response(`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:propstat><d:prop><c:calendar-home-set><d:href>https://p10-caldav.icloud.com/u1/calendars/</d:href></c:calendar-home-set></d:prop></d:propstat></d:response></d:multistatus>`, { status: 207 });
      }
      if (method === "PROPFIND" && url.endsWith("/u1/calendars/")) {
        return new Response(`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/u1/calendars/clink/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>C-LINK</d:displayname></d:prop></d:propstat></d:response></d:multistatus>`, { status: 207 });
      }
      if (method === "PUT") {
        putCount++;
        return new Response(null, { status: 201, headers: { etag: '"e1"' } });
      }
      return new Response(null, { status: 204 });
    });

    const service = new CalendarSyncService(dir, {
      store: () => store,
      sealer: plainSealer,
      openExternal: () => {},
      saveDialog: async () => null,
      reveal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => new Date("2026-06-10T12:00:00.000Z"),
      autoSyncDebounceMs: 30,
    });
    const unwatch = store.onWrite((changed) => service.notifyStoreChanged(changed));

    const connectRes = await service.answer(req("/apple/connect", { email: "me@icloud.com", password: "app-password-secret" }));
    expect(connectRes.status).toBe(200);
    const body = await connectRes.json();
    expect(body.apple.connected).toBe(true);
    expect(body.apple.calendarName).toBe("C-LINK");
    expect(JSON.stringify(body)).not.toContain("app-password-secret");

    // Writing a workout to LocalStore triggers debounced auto-sync
    store.write([
      {
        collection: "training.workout",
        id: "w-auto",
        body: { id: "w-auto", name: "Auto Synced Run", sport: "run", date: "2026-06-13", repeatWeeks: 1, items: [], summary: { detail: "8 km", metres: 8000, load: 55 }, savedAt: "2026-06-10T12:00:00.000Z" },
      },
    ]);

    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(putCount).toBe(1);

    const afterStatus = await (await service.answer(req("/"))).json();
    expect(afterStatus.apple.lastSyncCounts).toEqual({ created: 1, updated: 0, deleted: 0, unchanged: 0, total: 1 });

    unwatch();
    service.stop();
    store.close();
  });

  it("preserves partial Google ledger on failure, keeps COROS events when hub fails, and ignores results after disconnect", async () => {
    const dir = makeDir();
    const store = new LocalStore(path.join(dir, "clink.db"));
    store.seed([
      {
        collection: "activity",
        id: "a1",
        body: { id: "a1", name: "Run A", sport: "run", start: dateToRef(new Date("2026-06-08T07:00:00.000Z")), distanceMeters: 5000, durationSeconds: 1500 },
      },
      {
        collection: "activity",
        id: "a2",
        body: { id: "a2", name: "Run B", sport: "run", start: dateToRef(new Date("2026-06-09T07:00:00.000Z")), distanceMeters: 6000, durationSeconds: 1800 },
      },
    ]);

    let failSecondPost = true;
    let corosFails = false;
    let blockNextPost: (() => void) | null = null;
    let postStarted: (() => void) | null = null;
    const postedSummaries: string[] = [];
    const deletedIds: string[] = [];
    let nextId = 1;

    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === "https://oauth2.googleapis.com/token") {
        return Response.json({ access_token: "ya29.tok", refresh_token: "1//ref", expires_in: 3600 });
      }
      if (url.includes("/users/me/calendarList")) {
        return Response.json({ items: [{ id: "cal-g", summary: "C-LINK", primary: true }] });
      }
      if (method === "POST" && url.endsWith("/events")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { summary?: string };
        if (blockNextPost) {
          postStarted?.();
          await new Promise<void>((resolve, reject) => {
            blockNextPost = resolve;
            init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
          });
        }
        postedSummaries.push(body.summary ?? "");
        if (failSecondPost && postedSummaries.length === 2) {
          failSecondPost = false;
          return Response.json({ error: { message: "boom" } }, { status: 500 });
        }
        return Response.json({ id: `g-${nextId++}` });
      }
      if (method === "DELETE" && url.includes("/events/")) {
        deletedIds.push(url.split("/events/")[1]);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 204 });
    });

    const service = new CalendarSyncService(dir, {
      store: () => store,
      sealer: plainSealer,
      openExternal: () => {},
      openLoopback: async () => ({
        redirectUri: "http://127.0.0.1:50000/callback",
        waitForCode: async () => "code-1",
        close: () => {},
      }),
      saveDialog: async () => null,
      reveal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => new Date("2026-06-10T12:00:00.000Z"),
      corosPlanned: async () => {
        if (corosFails) throw new Error("COROS hub down");
        return [{ key: "coros:2026-06-14:1", date: "2026-06-14", name: "COROS Tempo", sport: "run" }];
      },
    });

    await service.setGoogleCredentials("123.apps.googleusercontent.com", "GOCSPX-secret");
    await service.connectGoogle();

    // 1. Mid-sync failure persists the already-created event so retry creates only the remaining events (no duplicate)
    const first = await service.syncAll("google");
    expect("error" in (first.results.google ?? {})).toBe(true);
    expect(Object.keys(service.vault.getLedger("google", "cal-g")).length).toBeGreaterThanOrEqual(1);

    postedSummaries.length = 0;
    const second = await service.syncAll("google");
    expect(second.results.google).toMatchObject({ unchanged: expect.any(Number), total: 3 });
    expect((second.results.google as { unchanged: number }).unchanged).toBeGreaterThanOrEqual(1);
    expect(Object.keys(service.vault.getLedger("google", "cal-g")).sort()).toEqual([
      "activity:a1",
      "activity:a2",
      "coros:2026-06-14:1",
    ]);

    // 2. Transient COROS Hub error must NOT delete already-synced coros:* events
    corosFails = true;
    const third = await service.syncAll("google");
    expect(third.results.google).toMatchObject({ deleted: 0 });
    expect(deletedIds).toEqual([]);
    expect(service.vault.getLedger("google", "cal-g")["coros:2026-06-14:1"]).toBeDefined();

    // 3. Disconnecting while a sync is in flight aborts it and does not re-persist tokens, ledger, or lastError
    corosFails = false;
    store.write([
      {
        collection: "activity",
        id: "a3",
        body: { id: "a3", name: "Run C", sport: "run", start: dateToRef(new Date("2026-06-10T07:00:00.000Z")), distanceMeters: 4000, durationSeconds: 1200 },
      },
    ]);
    let notifyStarted!: () => void;
    const started = new Promise<void>((r) => { notifyStarted = r; });
    postStarted = notifyStarted;
    blockNextPost = () => {};

    const inFlight = service.syncAll("google");
    await started;
    await service.disconnectGoogle(false);
    await inFlight;

    const status = await service.status();
    expect(status.google.connected).toBe(false);
    expect(status.google.lastError).toBeNull();
    expect(service.vault.getLedger("google", "cal-g")).toEqual({});

    service.stop();
    store.close();
  });

  it("skips corosPlanned when unauthenticated, ignores wipe/replaceWith, passes lookbackDays, and keeps aged-out events remotely", async () => {
    const dir = makeDir();
    const store = new LocalStore(path.join(dir, "clink.db"));
    const lookbacks: number[] = [];
    let putCount = 0;
    let deleteCount = 0;
    let now = new Date("2026-06-10T12:00:00.000Z");

    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "PROPFIND" && url === "https://caldav.icloud.com/") {
        return new Response(`<d:multistatus xmlns:d="DAV:"><d:response><d:propstat><d:prop><d:current-user-principal><d:href>/u1/principal/</d:href></d:current-user-principal></d:prop></d:propstat></d:response></d:multistatus>`, { status: 207 });
      }
      if (method === "PROPFIND" && url.endsWith("/u1/principal/")) {
        return new Response(`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:propstat><d:prop><c:calendar-home-set><d:href>https://p10-caldav.icloud.com/u1/calendars/</d:href></c:calendar-home-set></d:prop></d:propstat></d:response></d:multistatus>`, { status: 207 });
      }
      if (method === "PROPFIND" && url.endsWith("/u1/calendars/")) {
        return new Response(`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:response><d:href>/u1/calendars/clink/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>C-LINK</d:displayname></d:prop></d:propstat></d:response></d:multistatus>`, { status: 207 });
      }
      if (method === "PUT") {
        putCount++;
        return new Response(null, { status: 201 });
      }
      if (method === "DELETE") {
        deleteCount++;
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 204 });
    });

    const service = new CalendarSyncService(dir, {
      store: () => store,
      sealer: plainSealer,
      openExternal: () => {},
      saveDialog: async () => null,
      reveal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => now,
      autoSyncDebounceMs: 20,
      corosPlanned: async (days) => {
        lookbacks.push(days);
        return [];
      },
    });
    const unwatch = store.onWrite((changed) => service.notifyStoreChanged(changed));

    // No provider authenticated -> syncAll("all") must not call corosPlanned
    await service.syncAll("all");
    expect(lookbacks).toEqual([]);

    // Connect Apple: bulk replaceWith / wipe must NOT trigger auto-sync
    await service.connectApple("me@icloud.com", "pw");
    store.replaceWith([
      {
        collection: "activity",
        id: "old-synced",
        body: { id: "old-synced", name: "March Run", sport: "run", start: dateToRef(new Date("2026-06-01T07:00:00.000Z")), distanceMeters: 5000, durationSeconds: 1500 },
      },
    ]);
    await new Promise((r) => setTimeout(r, 60));
    expect(putCount).toBe(0);

    // Normal write triggers auto-sync with configured lookbackDays (90)
    service.vault.updateOptions({ lookbackDays: 90 });
    store.write([
      {
        collection: "training.workout",
        id: "w-new",
        body: { id: "w-new", name: "New Run", sport: "run", date: "2026-06-13", repeatWeeks: 1, items: [], summary: { detail: "5 km", metres: 5000, load: 40 }, savedAt: "2026-06-10T12:00:00.000Z" },
      },
    ]);
    for (let i = 0; i < 20 && putCount < 2; i++) await new Promise((r) => setTimeout(r, 20));
    expect(putCount).toBe(2);
    expect(lookbacks).toEqual([90]);

    // Advance time 100 days so `old-synced` ages past the 90-day lookback: it still exists in store -> NOT deleted remotely
    now = new Date("2026-09-20T12:00:00.000Z");
    await service.syncAll("apple");
    expect(deleteCount).toBe(0);
    expect(service.vault.getLedger("apple", "https://p10-caldav.icloud.com/u1/calendars/clink/")["activity:old-synced"]).toBeDefined();

    // Actually deleting the activity from store DOES remove it remotely
    store.write([{ collection: "activity", id: "old-synced", deleted: true }]);
    await service.syncAll("apple");
    expect(deleteCount).toBe(1);

    unwatch();
    service.stop();
    store.close();
  });

  it("opens Google sign-in again after a finished attempt", async () => {
    const dir = makeDir();
    const store = new LocalStore(path.join(dir, "clink.db"));
    let authorizations = 0;
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://oauth2.googleapis.com/token") {
        authorizations++;
        return Response.json({ access_token: `ya29.tok-${authorizations}`, refresh_token: "1//ref", expires_in: 3600 });
      }
      if (url.includes("/users/me/calendarList")) {
        return Response.json({ items: [{ id: "cal-g", summary: "C-LINK", primary: true }] });
      }
      return new Response(null, { status: 204 });
    });
    const service = new CalendarSyncService(dir, {
      store: () => store,
      sealer: plainSealer,
      openExternal: () => {},
      openLoopback: async () => ({
        redirectUri: "http://127.0.0.1:50000/callback",
        waitForCode: async () => "code-1",
        close: () => {},
      }),
      saveDialog: async () => null,
      reveal: () => {},
      fetch: fetcher as unknown as typeof fetch,
      now: () => new Date("2026-06-10T12:00:00.000Z"),
    });

    await service.setGoogleCredentials("123.apps.googleusercontent.com", "GOCSPX-secret");
    await service.connectGoogle();
    await service.disconnectGoogle(false);
    await service.connectGoogle();
    expect(authorizations).toBe(2);

    service.stop();
    store.close();
  });
});
