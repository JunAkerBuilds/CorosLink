// Apple Calendar via iCloud CalDAV (https://caldav.icloud.com): works on macOS, Windows and Linux with an Apple ID
// and an App-Specific Password. Uses explicit redirect handling so Basic auth reaches Apple's partition hosts
// (pXX-caldav.icloud.com) and never leaks outside *.icloud.com.
import { randomUUID } from "node:crypto";
import { t } from "@/lib/i18n";
import type { RemoteCalendar, SyncCounts } from "../../shared/calendarSync";
import type { CalendarSyncEvent } from "./events";
import { generateCalDavEvent } from "./ics";

const ICLOUD_ROOT = "https://caldav.icloud.com/";
const USER_AGENT = "C-LINK-Desktop/1.0";
const MAX_REDIRECTS = 5;
const SYNC_CONCURRENCY = 4;
const REQUEST_TIMEOUT_MS = 30_000;

export interface CalendarSyncRunOptions {
  signal?: AbortSignal;
  /** Keys starting with any of these prefixes are kept in the ledger (not deleted) when absent from `events`. */
  preservePrefixes?: readonly string[];
  /** Keys whose source items still exist locally (e.g. aged past lookbackDays) and must not be deleted remotely. */
  preserveKeys?: ReadonlySet<string>;
  /** Keep synced `coros:YYYY-MM-DD:*` keys dated before this cutoff when planned sync stays enabled. */
  preserveCorosBeforeDay?: string | null;
  /** Invoked when a sync fails after modifying at least one remote item so partial ledger progress is not lost. */
  onPartialState?: (state: SyncedStateMap) => void;
}

/** True when a previously synced key missing from the current sync window should be retained remotely. */
export function shouldPreserveKey(key: string, options?: CalendarSyncRunOptions): boolean {
  if (options?.preserveKeys?.has(key)) return true;
  if (options?.preservePrefixes?.some((p) => key.startsWith(p))) return true;
  if (options?.preserveCorosBeforeDay && key.startsWith("coros:")) {
    const day = key.slice(6, 16);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day < options.preserveCorosBeforeDay) return true;
  }
  return false;
}

export interface ICloudCredentials {
  email: string;
  password: string;
}

export interface SyncedRemoteItem {
  remoteId: string;
  hash: string;
  etag?: string;
}

export type SyncedStateMap = Record<string, SyncedRemoteItem>;

export class CalendarProblem extends Error {
  constructor(message: string, readonly code = "calendar") {
    super(message);
    this.name = "CalendarProblem";
  }
}

export interface ICloudDiscovery {
  principalUrl: string;
  calendarHomeUrl: string;
  calendars: RemoteCalendar[];
}

/** Ensures we only ever send Apple ID credentials to HTTPS *.icloud.com hosts. */
export function isICloudUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && (url.hostname === "icloud.com" || url.hostname.endsWith(".icloud.com"));
  } catch {
    return false;
  }
}

function authHeader(creds: ICloudCredentials): string {
  return `Basic ${Buffer.from(`${creds.email}:${creds.password}`, "utf8").toString("base64")}`;
}

function stripCdata(value: string): string {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function safeCodePoint(cp: number, fallback: string): string {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : fallback;
}

function xmlUnescape(value: string): string {
  return stripCdata(value)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n: string) => safeCodePoint(Number(n), m))
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h: string) => safeCodePoint(parseInt(h, 16), m))
    .replace(/&amp;/g, "&");
}

function resolveICloudUrl(raw: string, base: string): URL {
  try {
    return new URL(raw, base);
  } catch {
    throw new CalendarProblem(t("iCloud redirected to an unexpected address."), "redirect");
  }
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Extracts the inner XML of the first matching local tag name (any namespace prefix). */
function firstTag(xml: string, localName: string): string | null {
  const re = new RegExp(`<(?:[\\w-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${localName}>`, "i");
  return re.exec(xml)?.[1] ?? null;
}

/** Extracts all `<response>…</response>` blocks from a WebDAV multistatus response. */
function responseBlocks(xml: string): string[] {
  const re = /<(?:[\w-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi;
  const out: string[] = [];
  for (const m of xml.matchAll(re)) out.push(m[1]);
  return out;
}

function hasTag(xml: string, localName: string): boolean {
  return new RegExp(`<(?:[\\w-]+:)?${localName}(?:\\s|/|>)`, "i").test(xml);
}

/** Parses the first `<href>` inside a parent tag (or directly in the XML). */
export function extractHref(xml: string, parentTag?: string): string | null {
  const scope = parentTag ? firstTag(xml, parentTag) : xml;
  if (!scope) return null;
  const raw = firstTag(scope, "href");
  return raw ? xmlUnescape(raw.trim()) : null;
}

/** Parses writable VEVENT calendar collections from a `PROPFIND Depth: 1` multistatus body. */
export function parseICloudCalendars(xml: string, baseUrl: string): RemoteCalendar[] {
  const calendars: RemoteCalendar[] = [];
  let basePath: string;
  try {
    basePath = new URL(baseUrl).pathname.replace(/\/+$/, "");
  } catch {
    return calendars;
  }

  for (const block of responseBlocks(xml)) {
    const hrefRaw = extractHref(block);
    if (!hrefRaw) continue;
    let resolved: URL;
    try {
      resolved = new URL(hrefRaw, baseUrl);
    } catch {
      continue;
    }
    if (!isICloudUrl(resolved.href)) continue;
    // Skip the home collection itself.
    if (resolved.pathname.replace(/\/+$/, "") === basePath) continue;

    const resourceType = firstTag(block, "resourcetype") ?? "";
    if (!hasTag(resourceType, "calendar")) continue;
    // Exclude scheduling/notification special collections and read-only subscribed calendars.
    if (
      hasTag(resourceType, "schedule-inbox")
      || hasTag(resourceType, "schedule-outbox")
      || hasTag(resourceType, "notification")
      || hasTag(resourceType, "subscribed")
    ) continue;

    // Exclude read-only/shared calendars when privilege set is present and lacks write access.
    const privs = firstTag(block, "current-user-privilege-set");
    if (privs && !hasTag(privs, "write") && !hasTag(privs, "write-content") && !hasTag(privs, "all")) continue;

    // Exclude VTODO-only (Apple Reminders) lists when component-set is present.
    const compSet = firstTag(block, "supported-calendar-component-set");
    if (compSet) {
      const supportsEvent = /name\s*=\s*["']VEVENT["']/i.test(compSet);
      if (!supportsEvent) continue;
    }

    const nameRaw = firstTag(block, "displayname");
    const name = nameRaw ? xmlUnescape(nameRaw.trim()) : "";
    if (!name) continue;
    const colorRaw = firstTag(block, "calendar-color");
    const color = colorRaw ? xmlUnescape(colorRaw.trim()) : undefined;
    const id = resolved.href.endsWith("/") ? resolved.href : `${resolved.href}/`;
    calendars.push({ id, name, ...(color ? { color } : {}) });
  }
  return calendars;
}

/** Runs `fetcher` with a timeout and optional external abort signal, always cleaning up timers and listeners. */
export async function fetchWithTimeout(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  external?: AbortSignal,
): Promise<Response> {
  if (external?.aborted) throw new CalendarProblem(t("Calendar sync failed."), "aborted");
  const ac = new AbortController();
  const onAbort = () => ac.abort(external?.reason);
  external?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ac.abort(new Error("timeout")), timeoutMs);
  timer.unref?.();
  try {
    return await fetcher(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
    external?.removeEventListener("abort", onAbort);
  }
}

/** Runs one CalDAV HTTP request, following redirects only within *.icloud.com while preserving Basic auth. */
async function davRequest(
  fetcher: typeof fetch,
  creds: ICloudCredentials,
  url: string,
  init: { method: string; headers?: Record<string, string>; body?: string },
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ response: Response; finalUrl: string }> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isICloudUrl(current)) {
      throw new CalendarProblem(t("iCloud redirected to an unexpected address."), "redirect");
    }
    let response: Response;
    try {
      response = await fetchWithTimeout(
        fetcher,
        current,
        {
          method: init.method,
          headers: {
            Authorization: authHeader(creds),
            "User-Agent": USER_AGENT,
            ...init.headers,
          },
          body: init.body,
          redirect: "manual",
        },
        timeoutMs,
        signal,
      );
    } catch (err) {
      if (err instanceof CalendarProblem) throw err;
      if (signal?.aborted) throw new CalendarProblem(t("Calendar sync failed."), "aborted");
      throw new CalendarProblem(t("Couldn't reach iCloud Calendar. Check your connection and try again."), "network");
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location) return { response, finalUrl: current };
      void response.body?.cancel().catch(() => {});
      current = resolveICloudUrl(location, current).href;
      continue;
    }
    return { response, finalUrl: current };
  }
  throw new CalendarProblem(t("iCloud Calendar redirected too many times."), "redirect");
}

function checkAuthStatus(status: number, isWrite = false): void {
  if (status === 401 || (!isWrite && status === 403)) {
    throw new CalendarProblem(
      t("iCloud rejected the Apple ID or app-specific password. Generate a new app-specific password at account.apple.com."),
      "auth",
    );
  }
}

const PRINCIPAL_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:current-user-principal/>
  </d:prop>
</d:propfind>`;

const HOME_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop>
    <c:calendar-home-set/>
  </d:prop>
</d:propfind>`;

const LIST_CALENDARS_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
  <d:prop>
    <d:resourcetype/>
    <d:displayname/>
    <d:current-user-privilege-set/>
    <c:supported-calendar-component-set/>
    <a:calendar-color/>
  </d:prop>
</d:propfind>`;

export class ICloudCalDavClient {
  private readonly timeoutMs: number;

  constructor(private readonly fetcher: typeof fetch = fetch, options?: { timeoutMs?: number }) {
    this.timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  }

  /** Verifies credentials and discovers principal URL, calendar home URL, and writable VEVENT calendars. */
  async discover(creds: ICloudCredentials, signal?: AbortSignal): Promise<ICloudDiscovery> {
    // 1. Discover principal URL
    const p1 = await davRequest(this.fetcher, creds, ICLOUD_ROOT, {
      method: "PROPFIND",
      headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
      body: PRINCIPAL_BODY,
    }, this.timeoutMs, signal);
    checkAuthStatus(p1.response.status);
    if (!p1.response.ok && p1.response.status !== 207) {
      throw new CalendarProblem(t("iCloud Calendar didn't answer ({status}).", { status: p1.response.status }), "icloud");
    }
    const p1Xml = await p1.response.text();
    const principalHref = extractHref(p1Xml, "current-user-principal");
    if (!principalHref) throw new CalendarProblem(t("Couldn't find your iCloud calendar account."), "discovery");
    const principalUrl = resolveICloudUrl(principalHref, p1.finalUrl).href;

    // 2. Discover calendar-home-set
    const p2 = await davRequest(this.fetcher, creds, principalUrl, {
      method: "PROPFIND",
      headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
      body: HOME_BODY,
    }, this.timeoutMs, signal);
    checkAuthStatus(p2.response.status);
    if (!p2.response.ok && p2.response.status !== 207) {
      throw new CalendarProblem(t("iCloud Calendar didn't answer ({status}).", { status: p2.response.status }), "icloud");
    }
    const p2Xml = await p2.response.text();
    const homeHref = extractHref(p2Xml, "calendar-home-set");
    if (!homeHref) throw new CalendarProblem(t("Couldn't find your iCloud calendars."), "discovery");
    const calendarHomeUrl = resolveICloudUrl(homeHref, p2.finalUrl).href;

    // 3. List calendars
    const calendars = await this.listCalendars(creds, calendarHomeUrl, signal);
    return { principalUrl, calendarHomeUrl, calendars };
  }

  /** Lists writable VEVENT calendars under a known calendar home URL. */
  async listCalendars(creds: ICloudCredentials, calendarHomeUrl: string, signal?: AbortSignal): Promise<RemoteCalendar[]> {
    const res = await davRequest(this.fetcher, creds, calendarHomeUrl, {
      method: "PROPFIND",
      headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" },
      body: LIST_CALENDARS_BODY,
    }, this.timeoutMs, signal);
    checkAuthStatus(res.response.status);
    if (!res.response.ok && res.response.status !== 207) {
      throw new CalendarProblem(t("Couldn't list iCloud calendars ({status}).", { status: res.response.status }), "icloud");
    }
    const xml = await res.response.text();
    return parseICloudCalendars(xml, res.finalUrl);
  }

  /** Creates a dedicated VEVENT calendar (e.g. "C-LINK") in the user's iCloud calendar home. */
  async createCalendar(creds: ICloudCredentials, calendarHomeUrl: string, name: string, signal?: AbortSignal): Promise<RemoteCalendar> {
    const cleanName = name.trim() || "C-LINK";
    const base = calendarHomeUrl.endsWith("/") ? calendarHomeUrl : `${calendarHomeUrl}/`;
    const targetUrl = `${base}${randomUUID().toUpperCase()}/`;
    const body = `<?xml version="1.0" encoding="utf-8"?>
<c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
  <d:set>
    <d:prop>
      <d:displayname>${xmlEscape(cleanName)}</d:displayname>
      <a:calendar-color>#53CBA1FF</a:calendar-color>
      <c:supported-calendar-component-set>
        <c:comp name="VEVENT"/>
      </c:supported-calendar-component-set>
    </d:prop>
  </d:set>
</c:mkcalendar>`;
    const { response, finalUrl } = await davRequest(this.fetcher, creds, targetUrl, {
      method: "MKCALENDAR",
      headers: { "Content-Type": "application/xml; charset=utf-8" },
      body,
    }, this.timeoutMs, signal);
    checkAuthStatus(response.status, true);
    if (!response.ok && response.status !== 201) {
      throw new CalendarProblem(t("Couldn't create the iCloud calendar ({status}).", { status: response.status }), "icloud");
    }
    const id = finalUrl.endsWith("/") ? finalUrl : `${finalUrl}/`;
    return { id, name: cleanName, color: "#53CBA1FF" };
  }

  /**
   * Incrementally syncs `events` to `calendarUrl`, updating `state` in place (and returning a copy + counts).
   * Only creates/updates events whose content hash changed, and deletes events removed from `events`.
   */
  async sync(
    creds: ICloudCredentials,
    calendarUrl: string,
    events: readonly CalendarSyncEvent[],
    previousState: SyncedStateMap,
    now = new Date(),
    options?: CalendarSyncRunOptions,
  ): Promise<{ state: SyncedStateMap; counts: SyncCounts }> {
    const base = calendarUrl.endsWith("/") ? calendarUrl : `${calendarUrl}/`;
    const nextState: SyncedStateMap = { ...previousState };
    const desired = new Map(events.map((e) => [e.key, e]));

    const toPut: CalendarSyncEvent[] = [];
    let unchanged = 0;
    for (const ev of events) {
      const prev = nextState[ev.key];
      if (prev && prev.hash === ev.hash) {
        unchanged++;
      } else {
        toPut.push(ev);
      }
    }

    const toDelete: { key: string; remoteId: string }[] = [];
    for (const [key, entry] of Object.entries(nextState)) {
      if (!desired.has(key) && !shouldPreserveKey(key, options)) {
        toDelete.push({ key, remoteId: entry.remoteId });
      }
    }

    let created = 0;
    let updated = 0;
    let deleted = 0;
    let dirty = false;

    const putOne = async (ev: CalendarSyncEvent) => {
      const existed = Boolean(nextState[ev.key]);
      const filename = nextState[ev.key]?.remoteId || `${ev.uid}.ics`;
      const target = resolveICloudUrl(filename, base).href;
      const body = generateCalDavEvent(ev, now);
      const { response } = await davRequest(this.fetcher, creds, target, {
        method: "PUT",
        headers: { "Content-Type": "text/calendar; charset=utf-8" },
        body,
      }, this.timeoutMs, options?.signal);
      checkAuthStatus(response.status, true);
      if (!response.ok && response.status !== 201 && response.status !== 204) {
        throw new CalendarProblem(t("iCloud Calendar couldn't save “{name}” ({status}).", { name: ev.summary, status: response.status }), "icloud");
      }
      const etag = response.headers.get("etag") ?? undefined;
      nextState[ev.key] = { remoteId: filename, hash: ev.hash, ...(etag ? { etag } : {}) };
      dirty = true;
      if (existed) updated++; else created++;
    };

    const deleteOne = async (item: { key: string; remoteId: string }) => {
      const target = resolveICloudUrl(item.remoteId, base).href;
      const { response } = await davRequest(this.fetcher, creds, target, { method: "DELETE" }, this.timeoutMs, options?.signal);
      checkAuthStatus(response.status, true);
      if (!response.ok && response.status !== 204 && response.status !== 404 && response.status !== 410) {
        throw new CalendarProblem(t("iCloud Calendar couldn't remove an event ({status}).", { status: response.status }), "icloud");
      }
      delete nextState[item.key];
      dirty = true;
      deleted++;
    };

    try {
      await runPool(toPut, SYNC_CONCURRENCY, putOne, options?.signal);
      await runPool(toDelete, SYNC_CONCURRENCY, deleteOne, options?.signal);
    } catch (err) {
      if (dirty) options?.onPartialState?.(nextState);
      throw err;
    }

    return {
      state: nextState,
      counts: { created, updated, deleted, unchanged, total: events.length },
    };
  }
}

/** Runs async tasks with bounded concurrency, failing fast on first error. */
export async function runPool<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (!items.length) return;
  let index = 0;
  let failure: unknown = null;
  const worker = async () => {
    while (!failure && !signal?.aborted) {
      const i = index++;
      if (i >= items.length) return;
      try {
        await work(items[i]);
      } catch (err) {
        if (!failure) failure = err;
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw failure;
  if (signal?.aborted) throw new CalendarProblem(t("Calendar sync failed."), "aborted");
}
