import { describe, expect, it, vi } from "vitest";
import { buildEvent } from "./events";
import { CalendarProblem, ICloudCalDavClient, isICloudUrl, parseICloudCalendars } from "./icloud";

const PRINCIPAL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<multistatus xmlns="DAV:">
  <response>
    <href>/</href>
    <propstat>
      <prop><current-user-principal><href>/123456/principal/</href></current-user-principal></prop>
      <status>HTTP/1.1 200 OK</status>
    </propstat>
  </response>
</multistatus>`;

const HOME_XML = `<?xml version="1.0" encoding="UTF-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response>
    <d:href>/123456/principal/</d:href>
    <d:propstat>
      <d:prop><c:calendar-home-set><d:href>https://p42-caldav.icloud.com:443/123456/calendars/</d:href></c:calendar-home-set></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>`;

const LIST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
  <d:response>
    <d:href>/123456/calendars/</d:href>
    <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/123456/calendars/home/</d:href>
    <d:propstat><d:prop>
      <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
      <d:displayname>Training &amp; Races</d:displayname>
      <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
      <a:calendar-color>#1BADF8FF</a:calendar-color>
    </d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/123456/calendars/reminders/</d:href>
    <d:propstat><d:prop>
      <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
      <d:displayname>Reminders</d:displayname>
      <c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>
    </d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/123456/calendars/inbox/</d:href>
    <d:propstat><d:prop>
      <d:resourcetype><d:collection/><c:calendar/><c:schedule-inbox/></d:resourcetype>
      <d:displayname>Inbox</d:displayname>
    </d:prop></d:propstat>
  </d:response>
</d:multistatus>`;

describe("iCloud CalDAV client", () => {
  it("validates iCloud host allowlist", () => {
    expect(isICloudUrl("https://caldav.icloud.com/")).toBe(true);
    expect(isICloudUrl("https://p42-caldav.icloud.com/123/calendars/")).toBe(true);
    expect(isICloudUrl("http://caldav.icloud.com/")).toBe(false);
    expect(isICloudUrl("https://evil.example.com/icloud.com")).toBe(false);
  });

  it("parses writable VEVENT calendars and excludes Reminders (VTODO) and Inbox", () => {
    const list = parseICloudCalendars(LIST_XML, "https://p42-caldav.icloud.com/123456/calendars/");
    expect(list).toEqual([
      { id: "https://p42-caldav.icloud.com/123456/calendars/home/", name: "Training & Races", color: "#1BADF8FF" },
    ]);
  });

  it("discovers principal, home, and calendars while following *.icloud.com redirects", async () => {
    const calls: { url: string; method: string; auth: string | null }[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, method: init?.method ?? "GET", auth: headers.get("authorization") });
      if (url === "https://caldav.icloud.com/") {
        return new Response(null, { status: 301, headers: { location: "https://p42-caldav.icloud.com/" } });
      }
      if (url === "https://p42-caldav.icloud.com/") return new Response(PRINCIPAL_XML, { status: 207 });
      if (url === "https://p42-caldav.icloud.com/123456/principal/") return new Response(HOME_XML, { status: 207 });
      if (url === "https://p42-caldav.icloud.com/123456/calendars/") return new Response(LIST_XML, { status: 207 });
      return new Response("Not found", { status: 404 });
    });

    const client = new ICloudCalDavClient(fetcher as unknown as typeof fetch);
    const result = await client.discover({ email: "athlete@icloud.com", password: "abcd-efgh-ijkl-mnop" });

    expect(result.principalUrl).toBe("https://p42-caldav.icloud.com/123456/principal/");
    expect(result.calendarHomeUrl).toBe("https://p42-caldav.icloud.com/123456/calendars/");
    expect(result.calendars).toHaveLength(1);
    expect(calls.every((c) => c.auth?.startsWith("Basic "))).toBe(true);
  });

  it("rejects redirects to non-iCloud hosts to protect credentials", async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example.com/" } }));
    const client = new ICloudCalDavClient(fetcher as unknown as typeof fetch);
    await expect(client.discover({ email: "a@icloud.com", password: "pw" })).rejects.toThrow(CalendarProblem);
  });

  it("incrementally creates, skips unchanged, updates changed, and deletes removed events", async () => {
    const ops: { method: string; url: string }[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      ops.push({ method: init?.method ?? "GET", url: String(input) });
      if (init?.method === "PUT") return new Response(null, { status: 201, headers: { etag: '"e1"' } });
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(null, { status: 200 });
    });

    const client = new ICloudCalDavClient(fetcher as unknown as typeof fetch);
    const calUrl = "https://p42-caldav.icloud.com/123456/calendars/clink/";
    const creds = { email: "a@icloud.com", password: "pw" };

    const ev1 = buildEvent({ key: "activity:1", kind: "completed", summary: "Run 1", description: "", category: "Running", allDay: false, start: "2026-06-08T07:00:00.000Z", end: "2026-06-08T07:30:00.000Z" });
    const ev2 = buildEvent({ key: "workout:w1:2026-06-12", kind: "planned", summary: "Tempo", description: "", category: "Running", allDay: true, start: "2026-06-12", end: "2026-06-13" });

    // First sync: creates both
    const first = await client.sync(creds, calUrl, [ev1, ev2], {});
    expect(first.counts).toEqual({ created: 2, updated: 0, deleted: 0, unchanged: 0, total: 2 });

    // Second sync: ev1 unchanged, ev2 renamed (updated), ev3 added
    const ev2Renamed = buildEvent({ key: "workout:w1:2026-06-12", kind: "planned", summary: "Hard Tempo", description: "", category: "Running", allDay: true, start: "2026-06-12", end: "2026-06-13" });
    const second = await client.sync(creds, calUrl, [ev1, ev2Renamed], first.state);
    expect(second.counts).toEqual({ created: 0, updated: 1, deleted: 0, unchanged: 1, total: 2 });

    // Third sync: ev2 removed
    const third = await client.sync(creds, calUrl, [ev1], second.state);
    expect(third.counts).toEqual({ created: 0, updated: 0, deleted: 1, unchanged: 1, total: 1 });
    expect(ops.some((o) => o.method === "DELETE")).toBe(true);
  });

  it("saves partial state on mid-sync failure, preserves prefixed keys, and times out stalled fetches", async () => {
    let puts = 0;
    const deletedUrls: string[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts++;
        if (puts === 1) return new Response(null, { status: 201, headers: { etag: '"e1"' } });
        return new Response(null, { status: 500 });
      }
      if (init?.method === "DELETE") {
        deletedUrls.push(String(input));
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 200 });
    });

    const client = new ICloudCalDavClient(fetcher as unknown as typeof fetch);
    const calUrl = "https://p42-caldav.icloud.com/123456/calendars/clink/";
    const creds = { email: "a@icloud.com", password: "pw" };
    const ev1 = buildEvent({ key: "activity:1", kind: "completed", summary: "Run 1", description: "", category: "Running", allDay: false, start: "2026-06-08T07:00:00.000Z", end: "2026-06-08T07:30:00.000Z" });
    const ev2 = buildEvent({ key: "activity:2", kind: "completed", summary: "Run 2", description: "", category: "Running", allDay: false, start: "2026-06-09T07:00:00.000Z", end: "2026-06-09T07:30:00.000Z" });

    let partial: Record<string, { remoteId: string; hash: string }> | null = null;
    await expect(
      client.sync(creds, calUrl, [ev1, ev2], { "coros:2026-06-15:1": { remoteId: "coros-1.ics", hash: "h" } }, new Date("2026-06-10T00:00:00Z"), {
        preservePrefixes: ["coros:"],
        onPartialState: (s) => { partial = { ...s }; },
      }),
    ).rejects.toThrow(CalendarProblem);

    expect(partial).toBeTruthy();
    expect(Object.keys(partial!)).toContain("coros:2026-06-15:1");
    expect(Object.keys(partial!).length).toBe(2);
    expect(deletedUrls).toEqual([]);

    // Timeout on stalled fetch
    const hanging = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }),
    );
    const slowClient = new ICloudCalDavClient(hanging as unknown as typeof fetch, { timeoutMs: 25 });
    await expect(slowClient.discover(creds)).rejects.toMatchObject({ code: "network" });
  });

  it("filters out subscribed and read-only calendars, unwraps CDATA, tolerates bad entities, and distinguishes 403 on write from 401", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/">
  <d:response>
    <d:href>/123/calendars/writable/</d:href>
    <d:propstat><d:prop>
      <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
      <d:displayname><![CDATA[Workouts &#99999999;]]></d:displayname>
      <d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>
      <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
    </d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/123/calendars/subscribed/</d:href>
    <d:propstat><d:prop>
      <d:resourcetype><d:collection/><c:calendar/><cs:subscribed/></d:resourcetype>
      <d:displayname>US Holidays</d:displayname>
    </d:prop></d:propstat>
  </d:response>
  <d:response>
    <d:href>/123/calendars/readonly/</d:href>
    <d:propstat><d:prop>
      <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
      <d:displayname>Shared Read-Only</d:displayname>
      <d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>
    </d:prop></d:propstat>
  </d:response>
</d:multistatus>`;

    const list = parseICloudCalendars(xml, "https://p42-caldav.icloud.com/123/calendars/");
    expect(list).toEqual([
      { id: "https://p42-caldav.icloud.com/123/calendars/writable/", name: "Workouts &#99999999;" },
    ]);

    const ev = buildEvent({ key: "activity:1", kind: "completed", summary: "Run", description: "", category: "Running", allDay: false, start: "2026-06-08T07:00:00.000Z", end: "2026-06-08T07:30:00.000Z" });
    const forbiddenClient = new ICloudCalDavClient(vi.fn(async () => new Response(null, { status: 403 })) as unknown as typeof fetch);
    await expect(
      forbiddenClient.sync({ email: "a@icloud.com", password: "pw" }, "https://p42-caldav.icloud.com/123/calendars/ro/", [ev], {}),
    ).rejects.toMatchObject({ code: "icloud" });

    const unauthClient = new ICloudCalDavClient(vi.fn(async () => new Response(null, { status: 401 })) as unknown as typeof fetch);
    await expect(
      unauthClient.sync({ email: "a@icloud.com", password: "pw" }, "https://p42-caldav.icloud.com/123/calendars/ro/", [ev], {}),
    ).rejects.toMatchObject({ code: "auth" });
  });
});
