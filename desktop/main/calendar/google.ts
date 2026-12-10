// Google Calendar via OAuth 2.0 (Authorization Code + PKCE in the system browser, loopback callback on 127.0.0.1)
// and Google Calendar API v3. Uses the athlete's own Google Cloud Desktop OAuth Client ID and Secret so C-LINK
// stays completely local with no C-LINK cloud server.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { t } from "@/lib/i18n";
import type { RemoteCalendar, SyncCounts } from "../../shared/calendarSync";
import type { CalendarSyncEvent } from "./events";
import {
  CalendarProblem,
  fetchWithTimeout,
  runPool,
  shouldPreserveKey,
  type CalendarSyncRunOptions,
  type SyncedStateMap,
} from "./icloud";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = "https://www.googleapis.com/calendar/v3";
const SCOPE = "https://www.googleapis.com/auth/calendar";
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 30_000;
const SYNC_CONCURRENCY = 4;
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 500;
const MAX_RETRY_AFTER_MS = 10_000;

export interface GoogleClientCredentials {
  clientId: string;
  clientSecret: string;
}

export interface GoogleTokens {
  access: string;
  refresh: string;
  expiresAt: number;
}

export interface LoopbackCallback {
  redirectUri: string;
  waitForCode: (expectedState: string) => Promise<string>;
  close: () => void;
}

export interface GoogleAuthHost {
  openExternal: (url: string) => Promise<void> | void;
  openLoopback?: () => Promise<LoopbackCallback>;
  fetch?: typeof fetch;
  now?: () => number;
  requestTimeoutMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new CalendarProblem(t("Calendar sync failed."), "aborted"));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CalendarProblem(t("Calendar sync failed."), "aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function retryDelayMs(response: Response, attempt: number): number {
  const header = response.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
    }
  }
  return Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_RETRY_AFTER_MS);
}

const b64url = (buf: Buffer) => buf.toString("base64url");

const CALLBACK_PAGE = (title: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>` +
  `<body style="font:16px -apple-system,system-ui,sans-serif;background:#101214;color:#eef;display:grid;place-items:center;height:100vh;margin:0"><p>${title}</p>`;

/** Opens a one-off loopback HTTP listener on 127.0.0.1 on an ephemeral port for Google OAuth's redirect. */
export async function defaultOpenLoopback(): Promise<LoopbackCallback> {
  let expected: string | null = null;
  let settled = false;
  let deliver: (r: { code?: string; state?: string; errorCode?: string; errorDescription?: string }) => void = () => {};
  let cancel: (err: Error) => void = () => {};
  const arrived = new Promise<{ code?: string; state?: string; errorCode?: string; errorDescription?: string }>((resolve, reject) => {
    deliver = (r) => { if (!settled) { settled = true; resolve(r); } };
    cancel = (e) => { if (!settled) { settled = true; reject(e); } };
  });
  arrived.catch(() => {});
  const server = createServer((req, res) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      res.writeHead(400, { Connection: "close" }).end();
      return;
    }
    if (url.pathname !== "/callback") {
      res.writeHead(404, { Connection: "close" }).end();
      return;
    }
    const state = url.searchParams.get("state") ?? undefined;
    const code = url.searchParams.get("code") ?? undefined;
    const errorCode = url.searchParams.get("error") ?? undefined;
    const errorDescription = url.searchParams.get("error_description") ?? undefined;
    if (!expected || state !== expected || (!code && !errorCode)) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" }).end(
        CALLBACK_PAGE(t("Sign-in didn't finish. Go back to C-LINK.")),
      );
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" }).end(
      CALLBACK_PAGE(errorCode ? t("Sign-in didn't finish. Go back to C-LINK.") : t("Signed in. Go back to C-LINK.")),
    );
    deliver({ code, state, errorCode, errorDescription });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  let timer: NodeJS.Timeout | undefined;
  return {
    redirectUri: `http://127.0.0.1:${port}/callback`,
    waitForCode: async (expectedState: string) => {
      expected = expectedState;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new CalendarProblem(t("Google sign-in timed out."), "timeout")), SIGN_IN_TIMEOUT_MS);
        timer.unref?.();
      });
      const got = await Promise.race([arrived, timeout]);
      if (got.errorCode) {
        if (got.errorCode === "access_denied") throw new CalendarProblem(t("Google Calendar sign-in was cancelled."), "denied");
        const reason = got.errorDescription ?? got.errorCode;
        throw new CalendarProblem(t("Google sign-in failed: {reason}", { reason: reason.slice(0, 200) }), "oauth");
      }
      if (!got.code || !got.state || got.state !== expectedState) {
        throw new CalendarProblem(t("Google's answer didn't match. Try again."), "state");
      }
      return got.code;
    },
    close: () => {
      clearTimeout(timer);
      cancel(new CalendarProblem(t("Google Calendar sign-in was cancelled."), "denied"));
      server.close();
      server.closeAllConnections?.();
    },
  };
}

/** Builds the Google OAuth 2.0 PKCE authorization URL, code verifier, and CSRF state. */
export function googleAuthorizeUrl(clientId: string, redirectUri: string): { url: string; verifier: string; state: string } {
  const verifier = b64url(randomBytes(48));
  const state = b64url(randomBytes(16));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge_method: "S256",
    code_challenge: challenge,
  }).toString();
  return { url: url.href, verifier, state };
}

/** Deterministic base32hex Google Calendar event ID (5..1024 chars in [0-9a-v]) so interrupted syncs never duplicate. */
export function googleEventId(key: string): string {
  return `clink${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

/** Formats one C-LINK event as a Google Calendar API v3 Event resource body. */
export function toGoogleEventBody(ev: CalendarSyncEvent): Record<string, unknown> {
  return {
    summary: ev.summary,
    description: ev.description,
    status: "confirmed",
    start: ev.allDay ? { date: ev.start } : { dateTime: ev.start },
    end: ev.allDay ? { date: ev.end } : { dateTime: ev.end },
    extendedProperties: {
      private: {
        clinkKey: ev.key,
        clinkKind: ev.kind,
      },
    },
  };
}

export class GoogleCalendarClient {
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly openLoopback: () => Promise<LoopbackCallback>;
  private readonly timeoutMs: number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private refreshing: Promise<GoogleTokens> | null = null;
  private activeLoopback: LoopbackCallback | null = null;

  constructor(private readonly host: GoogleAuthHost) {
    this.fetcher = host.fetch ?? fetch;
    this.now = host.now ?? (() => Date.now());
    this.openLoopback = host.openLoopback ?? defaultOpenLoopback;
    this.timeoutMs = host.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
    this.sleep = host.sleep ?? defaultSleep;
  }

  /** Closes any active OAuth loopback listener (e.g. on app quit or disconnect). */
  cancelAuthorize(): void {
    this.activeLoopback?.close();
    this.activeLoopback = null;
  }

  /** Runs the full system-browser OAuth 2.0 PKCE flow and returns tokens + account email + writable calendars. */
  async authorize(creds: GoogleClientCredentials): Promise<{ tokens: GoogleTokens; email: string | null; calendars: RemoteCalendar[] }> {
    this.cancelAuthorize();
    const cb = await this.openLoopback();
    this.activeLoopback = cb;
    try {
      const { url, verifier, state } = googleAuthorizeUrl(creds.clientId, cb.redirectUri);
      await this.host.openExternal(url);
      const code = await cb.waitForCode(state);
      const tokens = await this.exchangeToken({
        grant_type: "authorization_code",
        code,
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        redirect_uri: cb.redirectUri,
        code_verifier: verifier,
      });
      const { calendars, email } = await this.listCalendars(creds, tokens, async () => {});
      return { tokens, email, calendars };
    } finally {
      if (this.activeLoopback === cb) this.activeLoopback = null;
      cb.close();
    }
  }

  private async exchangeToken(
    params: Record<string, string>,
    fallbackRefresh = "",
    signal?: AbortSignal,
  ): Promise<GoogleTokens> {
    let response: Response;
    try {
      response = await fetchWithTimeout(
        this.fetcher,
        TOKEN_URL,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(params).toString(),
        },
        this.timeoutMs,
        signal,
      );
    } catch (err) {
      if (err instanceof CalendarProblem) throw err;
      if (signal?.aborted) throw new CalendarProblem(t("Calendar sync failed."), "aborted");
      throw new CalendarProblem(t("Couldn't reach Google Calendar. Check your connection and try again."), "network");
    }
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!response.ok || !body.access_token) {
      if (body.error === "invalid_grant") {
        throw new CalendarProblem(t("Google Calendar sign-in ran out. Sign in again."), "auth");
      }
      if (body.error === "invalid_client") {
        throw new CalendarProblem(t("Google rejected the Client ID or Client Secret. Check them in Google Cloud Console."), "credentials");
      }
      throw new CalendarProblem(
        t("Google refused: {reason}.", { reason: body.error_description ?? body.error ?? String(response.status) }),
        "oauth",
      );
    }
    return {
      access: body.access_token,
      refresh: body.refresh_token ?? fallbackRefresh,
      expiresAt: this.now() + (body.expires_in ?? 3600) * 1000 - 60_000,
    };
  }

  /** Ensures a valid access token, refreshing and deduplicating concurrent refreshes when expired or forced. */
  private async ensureAccess(
    creds: GoogleClientCredentials,
    tokenBox: { current: GoogleTokens },
    saveTokens: (next: GoogleTokens) => Promise<void>,
    force = false,
    signal?: AbortSignal,
  ): Promise<string> {
    if (!force && this.now() < tokenBox.current.expiresAt) return tokenBox.current.access;
    const refresh = tokenBox.current.refresh;
    if (!refresh) {
      throw new CalendarProblem(t("Google Calendar sign-in ran out. Sign in again."), "auth");
    }
    if (!this.refreshing) {
      this.refreshing = this.exchangeToken(
        {
          grant_type: "refresh_token",
          refresh_token: refresh,
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
        },
        refresh,
        signal,
      )
        .then(async (next) => {
          tokenBox.current = next;
          await saveTokens(next);
          return next;
        })
        .finally(() => {
          this.refreshing = null;
        });
    }
    const fresh = await this.refreshing;
    tokenBox.current = fresh;
    return fresh.access;
  }

  private async apiRequest<T>(
    creds: GoogleClientCredentials,
    tokenBox: { current: GoogleTokens },
    saveTokens: (next: GoogleTokens) => Promise<void>,
    endpoint: string,
    init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
  ): Promise<{ status: number; data: T | null }> {
    const url = `${API_BASE}${endpoint}`;
    let authRetried = false;

    for (let attempt = 0; ; attempt++) {
      const access = await this.ensureAccess(creds, tokenBox, saveTokens, false, init.signal);
      let response: Response;
      try {
        response = await fetchWithTimeout(
          this.fetcher,
          url,
          {
            method: init.method ?? "GET",
            headers: {
              Authorization: `Bearer ${access}`,
              ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
          },
          this.timeoutMs,
          init.signal,
        );
      } catch (err) {
        if (err instanceof CalendarProblem) throw err;
        if (init.signal?.aborted) throw new CalendarProblem(t("Calendar sync failed."), "aborted");
        throw new CalendarProblem(t("Couldn't reach Google Calendar. Check your connection and try again."), "network");
      }

      if (response.status === 401) {
        void response.body?.cancel().catch(() => {});
        if (!authRetried && tokenBox.current.refresh) {
          authRetried = true;
          // Only trigger a forced refresh if no sibling request has already rotated the token.
          if (tokenBox.current.access === access) {
            await this.ensureAccess(creds, tokenBox, saveTokens, true, init.signal);
          }
          attempt--;
          continue;
        }
        throw new CalendarProblem(t("Google Calendar sign-in ran out. Sign in again."), "auth");
      }

      if (response.status === 204 || response.status === 404 || response.status === 409 || response.status === 410) {
        void response.body?.cancel().catch(() => {});
        return { status: response.status, data: null };
      }

      const json = (await response.json().catch(() => null)) as
        | (T & { error?: { message?: string; errors?: { reason?: string }[] } })
        | null;

      const reasons = json?.error?.errors?.map((e) => e.reason ?? "") ?? [];
      const isRateLimit403 =
        response.status === 403 &&
        (reasons.some((r) => /rateLimitExceeded|userRateLimitExceeded/i.test(r)) ||
          /rate limit exceeded/i.test(json?.error?.message ?? ""));

      if (response.status === 429 || response.status === 503 || isRateLimit403) {
        if (attempt < MAX_RETRIES) {
          await this.sleep(retryDelayMs(response, attempt), init.signal);
          continue;
        }
        if (response.status === 429 || isRateLimit403) {
          throw new CalendarProblem(t("Google Calendar asked to slow down. Try again in a minute."), "rate");
        }
        throw new CalendarProblem(
          t("Google Calendar didn't answer ({status}).", { status: response.status }),
          "google",
        );
      }

      if (response.status === 403) {
        const reason = json?.error?.message ?? "";
        if (/Calendar API has not been used|disabled/i.test(reason)) {
          throw new CalendarProblem(t("Enable the Google Calendar API in your Google Cloud project and try again."), "forbidden");
        }
        throw new CalendarProblem(t("Google Calendar refused the request ({status}).", { status: response.status }), "forbidden");
      }

      if (!response.ok) {
        throw new CalendarProblem(
          t("Google Calendar didn't answer ({status}).", { status: response.status }),
          "google",
        );
      }
      return { status: response.status, data: json };
    }
  }

  /** Lists all calendars the user can write to, plus the primary calendar's email/id. */
  async listCalendars(
    creds: GoogleClientCredentials,
    tokens: GoogleTokens,
    saveTokens: (next: GoogleTokens) => Promise<void>,
    signal?: AbortSignal,
  ): Promise<{ calendars: RemoteCalendar[]; email: string | null }> {
    type Page = {
      items?: { id?: string; summary?: string; summaryOverride?: string; primary?: boolean; backgroundColor?: string; deleted?: boolean }[];
      nextPageToken?: string;
    };
    const tokenBox = { current: tokens };
    const calendars: RemoteCalendar[] = [];
    let email: string | null = null;
    let pageToken: string | undefined;
    for (let page = 0; page < 10; page++) {
      const qs = new URLSearchParams({ minAccessRole: "writer", maxResults: "250", ...(pageToken ? { pageToken } : {}) });
      const res = await this.apiRequest<Page>(creds, tokenBox, saveTokens, `/users/me/calendarList?${qs.toString()}`, { signal });
      for (const item of res.data?.items ?? []) {
        if (!item.id || item.deleted) continue;
        if (item.primary) email = item.id;
        calendars.push({
          id: item.id,
          name: item.summaryOverride || item.summary || item.id,
          ...(item.primary ? { primary: true } : {}),
          ...(item.backgroundColor ? { color: item.backgroundColor } : {}),
        });
      }
      pageToken = res.data?.nextPageToken;
      if (!pageToken) break;
    }
    return { calendars, email };
  }

  /** Creates a dedicated calendar (e.g. "C-LINK") in the user's Google Calendar account. */
  async createCalendar(
    creds: GoogleClientCredentials,
    tokens: GoogleTokens,
    saveTokens: (next: GoogleTokens) => Promise<void>,
    name: string,
    signal?: AbortSignal,
  ): Promise<RemoteCalendar> {
    const cleanName = name.trim() || "C-LINK";
    const tokenBox = { current: tokens };
    const res = await this.apiRequest<{ id?: string; summary?: string }>(creds, tokenBox, saveTokens, "/calendars", {
      method: "POST",
      body: { summary: cleanName, description: "Workouts and activities synced from C-LINK" },
      signal,
    });
    if (!res.data?.id) throw new CalendarProblem(t("Couldn't create the Google Calendar."), "google");
    return { id: res.data.id, name: res.data.summary || cleanName };
  }

  /** Incrementally syncs `events` to `calendarId`, returning the updated ledger and counts. */
  async sync(
    creds: GoogleClientCredentials,
    tokens: GoogleTokens,
    saveTokens: (next: GoogleTokens) => Promise<void>,
    calendarId: string,
    events: readonly CalendarSyncEvent[],
    previousState: SyncedStateMap,
    options?: CalendarSyncRunOptions,
  ): Promise<{ state: SyncedStateMap; counts: SyncCounts }> {
    const tokenBox = { current: tokens };
    const encodedCal = encodeURIComponent(calendarId);
    const nextState: SyncedStateMap = { ...previousState };
    const desired = new Map(events.map((e) => [e.key, e]));

    const toUpsert: CalendarSyncEvent[] = [];
    let unchanged = 0;
    for (const ev of events) {
      const prev = nextState[ev.key];
      if (prev && prev.hash === ev.hash) {
        unchanged++;
      } else {
        toUpsert.push(ev);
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

    const upsertOne = async (ev: CalendarSyncEvent) => {
      const body = toGoogleEventBody(ev);
      const prev = nextState[ev.key];
      if (prev) {
        const res = await this.apiRequest<{ id?: string }>(
          creds,
          tokenBox,
          saveTokens,
          `/calendars/${encodedCal}/events/${encodeURIComponent(prev.remoteId)}`,
          { method: "PATCH", body, signal: options?.signal },
        );
        if (res.status !== 404 && res.status !== 410 && res.data?.id) {
          nextState[ev.key] = { remoteId: res.data.id, hash: ev.hash };
          dirty = true;
          updated++;
          return;
        }
        // Event was deleted externally in Google Calendar: recreate it.
      }
      const detId = googleEventId(ev.key);
      const res = await this.apiRequest<{ id?: string }>(
        creds,
        tokenBox,
        saveTokens,
        `/calendars/${encodedCal}/events`,
        { method: "POST", body: { ...body, id: detId }, signal: options?.signal },
      );
      if (res.status === 409) {
        // Deterministic ID already exists (from an interrupted prior sync or a cancelled tombstone): update/confirm it in place.
        const patch = await this.apiRequest<{ id?: string }>(
          creds,
          tokenBox,
          saveTokens,
          `/calendars/${encodedCal}/events/${encodeURIComponent(detId)}`,
          { method: "PATCH", body, signal: options?.signal },
        );
        if (!patch.data?.id) throw new CalendarProblem(t("Google Calendar couldn't save “{name}”.", { name: ev.summary }), "google");
        nextState[ev.key] = { remoteId: patch.data.id, hash: ev.hash };
        dirty = true;
        updated++;
        return;
      }
      if (!res.data?.id) throw new CalendarProblem(t("Google Calendar couldn't save “{name}”.", { name: ev.summary }), "google");
      nextState[ev.key] = { remoteId: res.data.id, hash: ev.hash };
      dirty = true;
      created++;
    };

    const deleteOne = async (item: { key: string; remoteId: string }) => {
      await this.apiRequest(
        creds,
        tokenBox,
        saveTokens,
        `/calendars/${encodedCal}/events/${encodeURIComponent(item.remoteId)}`,
        { method: "DELETE", signal: options?.signal },
      );
      delete nextState[item.key];
      dirty = true;
      deleted++;
    };

    try {
      await runPool(toUpsert, SYNC_CONCURRENCY, upsertOne, options?.signal);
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
