// Main-process Calendar Sync service (/api/desktop/calendar-sync):
// Coordinates Apple Calendar (iCloud CalDAV), Google Calendar (OAuth 2.0 + Calendar API v3),
// standalone .ics file export, and debounced auto-sync when local workouts or activities change.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { t } from "@/lib/i18n";
import type {
  CalendarExportResult,
  CalendarProviderId,
  CalendarSyncRunResult,
  CalendarSyncStatus,
  LookbackDays,
  RemoteCalendar,
  SyncCounts,
} from "../../shared/calendarSync";
import type { Sealer } from "../secrets";
import { collectCalendarEvents, countCalendarEvents, existingCalendarKeys, lookbackCutoffDay, type CalendarEventStore, type ExtraPlannedEvent } from "./events";
import { GoogleCalendarClient, type LoopbackCallback } from "./google";
import { CalendarProblem, ICloudCalDavClient } from "./icloud";
import { generateIcs } from "./ics";
import { CalendarVault } from "./vault";

const AUTO_SYNC_DEBOUNCE_MS = 5_000;
const WATCHED_COLLECTIONS = new Set(["activity", "activity.detail", "activity.trim", "training.workout", "gym.planned", "gym.routine"]);

export interface CalendarSyncHost {
  store: () => CalendarEventStore | null;
  sealer: Sealer;
  openExternal: (url: string) => Promise<void> | void;
  saveDialog: (suggestedName: string) => Promise<string | null>;
  reveal: (target: string) => void;
  /** Optional COROS Training Hub scheduled workouts when signed in in Connected mode. */
  corosPlanned?: (lookbackDays: LookbackDays) => Promise<ExtraPlannedEvent[]>;
  openLoopback?: () => Promise<LoopbackCallback>;
  fetch?: typeof fetch;
  now?: () => Date;
  log?: (line: string) => void;
  autoSyncDebounceMs?: number;
  requestTimeoutMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const problem = (message: string, code = "calendar", status = 400) =>
  json({ error: { code, message } }, status);

function pickDefaultCalendar(calendars: readonly RemoteCalendar[]): RemoteCalendar | null {
  if (!calendars.length) return null;
  const dedicated = calendars.find((c) => c.name.trim().toLowerCase() === "c-link");
  if (dedicated) return dedicated;
  const primary = calendars.find((c) => c.primary);
  return primary ?? calendars[0];
}

export class CalendarSyncService {
  readonly vault: CalendarVault;
  private readonly icloud: ICloudCalDavClient;
  private readonly google: GoogleCalendarClient;
  private readonly now: () => Date;
  private readonly syncing = new Set<CalendarProviderId>();
  private readonly generation: Record<CalendarProviderId, number> = { apple: 0, google: 0 };
  private readonly activeAbort: Partial<Record<CalendarProviderId, AbortController>> = {};
  private authorizingGoogle: Promise<CalendarSyncStatus> | null = null;
  private pendingAutoSync = false;
  private lastCorosCount = 0;
  private lastExportedFile: string | null = null;
  private autoTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(dataDir: string, private readonly host: CalendarSyncHost) {
    this.vault = new CalendarVault(dataDir, host.sealer);
    this.now = host.now ?? (() => new Date());
    this.icloud = new ICloudCalDavClient(host.fetch ?? fetch, { timeoutMs: host.requestTimeoutMs });
    this.google = new GoogleCalendarClient({
      openExternal: host.openExternal,
      openLoopback: host.openLoopback,
      fetch: host.fetch ?? fetch,
      now: () => this.now().getTime(),
      requestTimeoutMs: host.requestTimeoutMs,
      sleep: host.sleep,
    });
  }

  private invalidateProvider(provider: CalendarProviderId): void {
    this.generation[provider]++;
    this.activeAbort[provider]?.abort();
    delete this.activeAbort[provider];
  }

  /** Stops any pending auto-sync timer, OAuth loopback server, and aborts in-flight syncs on app quit. */
  stop(): void {
    this.stopped = true;
    this.pendingAutoSync = false;
    if (this.autoTimer) {
      clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }
    this.google.cancelAuthorize();
    // Abort in-flight syncs without bumping generation so partial ledgers flush cleanly before exit.
    for (const ac of Object.values(this.activeAbort)) ac?.abort();
    delete this.activeAbort.apple;
    delete this.activeAbort.google;
    this.vault.close();
  }

  private scheduleAutoSync(): void {
    if (this.stopped || !this.vault.current.options.autoSync) return;
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = setTimeout(() => {
      this.autoTimer = null;
      if (this.stopped) return;
      if (this.syncing.size > 0) {
        this.pendingAutoSync = true;
        return;
      }
      void this.syncAll("all").catch((err) => {
        this.host.log?.(`Calendar auto-sync failed: ${String(err)}`);
      });
    }, this.host.autoSyncDebounceMs ?? AUTO_SYNC_DEBOUNCE_MS);
    this.autoTimer.unref?.();
  }

  /** Called when LocalStore writes items; schedules a debounced sync if auto-sync is enabled. */
  notifyStoreChanged(changed: readonly { collection: string }[]): void {
    if (this.stopped || !this.vault.current.options.autoSync) return;
    if (!changed.some((c) => WATCHED_COLLECTIONS.has(c.collection))) return;
    const cfg = this.vault.current;
    const anyReady = Boolean(cfg.apple.calendarId || cfg.google.calendarId);
    if (!anyReady) return;
    if (this.syncing.size > 0) {
      this.pendingAutoSync = true;
      return;
    }
    this.scheduleAutoSync();
  }

  async status(): Promise<CalendarSyncStatus> {
    const cfg = this.vault.current;
    const [appleCreds, googleClient, googleTokens] = await Promise.all([
      this.vault.appleCredentials(),
      this.vault.googleClient(),
      this.vault.googleTokens(),
    ]);
    const itemCount = countCalendarEvents(this.host.store(), cfg.options, this.now())
      + (cfg.options.includePlanned ? this.lastCorosCount : 0);
    return {
      options: cfg.options,
      apple: {
        connected: Boolean(appleCreds && cfg.apple.calendarHomeUrl),
        email: cfg.apple.email,
        calendarId: cfg.apple.calendarId,
        calendarName: cfg.apple.calendarName,
        calendars: cfg.apple.calendars,
        lastSyncAt: cfg.apple.lastSyncAt,
        lastSyncCounts: cfg.apple.lastSyncCounts,
        lastError: cfg.apple.lastError,
        syncing: this.syncing.has("apple"),
      },
      google: {
        connected: Boolean(googleClient && googleTokens),
        hasCredentials: Boolean(googleClient),
        clientId: cfg.google.clientId ?? googleClient?.clientId ?? null,
        email: cfg.google.email,
        calendarId: cfg.google.calendarId,
        calendarName: cfg.google.calendarName,
        calendars: cfg.google.calendars,
        lastSyncAt: cfg.google.lastSyncAt,
        lastSyncCounts: cfg.google.lastSyncCounts,
        lastError: cfg.google.lastError,
        syncing: this.syncing.has("google"),
      },
      itemCount,
    };
  }

  private async gatherEvents() {
    const opts = this.vault.current.options;
    const now = this.now();
    let extra: ExtraPlannedEvent[] = [];
    const preservePrefixes: string[] = [];
    if (opts.includePlanned && this.host.corosPlanned) {
      try {
        extra = await this.host.corosPlanned(opts.lookbackDays);
        const cutoff = lookbackCutoffDay(opts, now);
        const keys = new Set(extra.filter((e) => !cutoff || e.date >= cutoff).map((e) => e.key));
        this.lastCorosCount = keys.size;
      } catch (err) {
        this.host.log?.(`Calendar sync couldn't load COROS scheduled workouts: ${String(err)}`);
        // Preserve already-synced COROS events rather than deleting them during a transient hub outage.
        preservePrefixes.push("coros:");
      }
    } else {
      this.lastCorosCount = 0;
    }
    const events = collectCalendarEvents(this.host.store(), opts, now, extra);
    const preserveKeys = existingCalendarKeys(this.host.store(), opts);
    const preserveCorosBeforeDay = opts.includePlanned ? lookbackCutoffDay(opts, now) : null;
    return { events, preservePrefixes, preserveKeys, preserveCorosBeforeDay };
  }

  /* ───────────── Apple Calendar (iCloud CalDAV) ───────────── */

  async connectApple(email: string, password: string): Promise<CalendarSyncStatus> {
    const cleanEmail = email.trim();
    const cleanPassword = password.trim();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      throw new CalendarProblem(t("Enter the Apple ID email address for your iCloud account."), "validation");
    }
    if (!cleanPassword) {
      throw new CalendarProblem(t("Enter an iCloud app-specific password from account.apple.com."), "validation");
    }
    const creds = { email: cleanEmail, password: cleanPassword };
    const found = await this.icloud.discover(creds);
    this.invalidateProvider("apple");
    await this.vault.setAppleCredentials(creds);
    const chosen = pickDefaultCalendar(found.calendars);
    this.vault.updateApple({
      email: cleanEmail,
      principalUrl: found.principalUrl,
      calendarHomeUrl: found.calendarHomeUrl,
      calendars: found.calendars,
      calendarId: chosen?.id ?? null,
      calendarName: chosen?.name ?? null,
      lastError: null,
    });
    return this.status();
  }

  async refreshAppleCalendars(): Promise<CalendarSyncStatus> {
    const creds = await this.vault.appleCredentials();
    const home = this.vault.current.apple.calendarHomeUrl;
    if (!creds || !home) throw new CalendarProblem(t("Connect Apple Calendar first."), "signedOut");
    const gen = this.generation.apple;
    const calendars = await this.icloud.listCalendars(creds, home);
    if (this.generation.apple !== gen) return this.status();
    const currentId = this.vault.current.apple.calendarId;
    const kept = calendars.find((c) => c.id === currentId) ?? pickDefaultCalendar(calendars);
    this.vault.updateApple({
      calendars,
      calendarId: kept?.id ?? null,
      calendarName: kept?.name ?? null,
      lastError: null,
    });
    return this.status();
  }

  async selectOrCreateAppleCalendar(input: { calendarId?: string; create?: string }): Promise<CalendarSyncStatus> {
    const creds = await this.vault.appleCredentials();
    const home = this.vault.current.apple.calendarHomeUrl;
    if (!creds || !home) throw new CalendarProblem(t("Connect Apple Calendar first."), "signedOut");
    if (input.create) {
      const gen = this.generation.apple;
      const created = await this.icloud.createCalendar(creds, home, input.create);
      if (this.generation.apple !== gen) return this.status();
      this.invalidateProvider("apple");
      const calendars = [...this.vault.current.apple.calendars.filter((c) => c.id !== created.id), created];
      this.vault.updateApple({ calendars, calendarId: created.id, calendarName: created.name, lastError: null });
      return this.status();
    }
    const found = this.vault.current.apple.calendars.find((c) => c.id === input.calendarId);
    if (!found) throw new CalendarProblem(t("That iCloud calendar wasn't found. Refresh calendars and try again."), "notFound");
    if (this.vault.current.apple.calendarId !== found.id) this.invalidateProvider("apple");
    this.vault.updateApple({ calendarId: found.id, calendarName: found.name, lastError: null });
    return this.status();
  }

  async disconnectApple(): Promise<CalendarSyncStatus> {
    this.invalidateProvider("apple");
    await this.vault.setAppleCredentials(null);
    this.vault.resetApple();
    return this.status();
  }

  /* ───────────── Google Calendar (OAuth 2.0) ───────────── */

  async setGoogleCredentials(clientId: string, clientSecret: string): Promise<CalendarSyncStatus> {
    const cleanId = clientId.trim();
    const cleanSecret = clientSecret.trim();
    if (!cleanId || !cleanId.endsWith(".apps.googleusercontent.com")) {
      throw new CalendarProblem(t("A Google OAuth Client ID ends with .apps.googleusercontent.com."), "validation");
    }
    if (!cleanSecret) {
      throw new CalendarProblem(t("Paste the Client Secret from your Google Cloud Desktop OAuth client."), "validation");
    }
    const prev = await this.vault.googleClient();
    if (prev && prev.clientId !== cleanId) {
      this.invalidateProvider("google");
      await this.vault.setGoogleTokens(null);
      this.vault.resetGoogle(false);
    }
    await this.vault.setGoogleClient({ clientId: cleanId, clientSecret: cleanSecret });
    this.vault.updateGoogle({ clientId: cleanId, lastError: null });
    return this.status();
  }

  async connectGoogle(): Promise<CalendarSyncStatus> {
    if (this.authorizingGoogle) return this.authorizingGoogle;
    const run = (async () => {
      const creds = await this.vault.googleClient();
      if (!creds) throw new CalendarProblem(t("Add your Google OAuth Client ID and Client Secret first."), "credentials");
      const { tokens, email, calendars } = await this.google.authorize(creds);
      this.invalidateProvider("google");
      await this.vault.setGoogleTokens(tokens);
      const chosen = pickDefaultCalendar(calendars);
      this.vault.updateGoogle({
        clientId: creds.clientId,
        email,
        calendars,
        calendarId: chosen?.id ?? null,
        calendarName: chosen?.name ?? null,
        lastError: null,
      });
      return this.status();
    })();
    this.authorizingGoogle = run;
    try {
      return await run;
    } finally {
      // `.finally()` returns a new promise, so compare against the promise itself (`run`), not the wrapper.
      if (this.authorizingGoogle === run) this.authorizingGoogle = null;
    }
  }

  async refreshGoogleCalendars(): Promise<CalendarSyncStatus> {
    const creds = await this.vault.googleClient();
    const tokens = await this.vault.googleTokens();
    if (!creds || !tokens) throw new CalendarProblem(t("Sign in to Google Calendar first."), "signedOut");
    const gen = this.generation.google;
    const isCurrent = () => !this.stopped && this.generation.google === gen;
    try {
      const { calendars, email } = await this.google.listCalendars(
        creds,
        tokens,
        async (next) => { if (isCurrent()) await this.vault.setGoogleTokens(next); },
      );
      if (!isCurrent()) return this.status();
      const currentId = this.vault.current.google.calendarId;
      const kept = calendars.find((c) => c.id === currentId) ?? pickDefaultCalendar(calendars);
      this.vault.updateGoogle({
        email: email ?? this.vault.current.google.email,
        calendars,
        calendarId: kept?.id ?? null,
        calendarName: kept?.name ?? null,
        lastError: null,
      });
    } catch (err) {
      if (isCurrent() && err instanceof CalendarProblem && err.code === "auth") await this.vault.setGoogleTokens(null);
      throw err;
    }
    return this.status();
  }

  async selectOrCreateGoogleCalendar(input: { calendarId?: string; create?: string }): Promise<CalendarSyncStatus> {
    const creds = await this.vault.googleClient();
    const tokens = await this.vault.googleTokens();
    if (!creds || !tokens) throw new CalendarProblem(t("Sign in to Google Calendar first."), "signedOut");
    const gen = this.generation.google;
    const isCurrent = () => !this.stopped && this.generation.google === gen;
    try {
      if (input.create) {
        const created = await this.google.createCalendar(
          creds,
          tokens,
          async (next) => { if (isCurrent()) await this.vault.setGoogleTokens(next); },
          input.create,
        );
        if (!isCurrent()) return this.status();
        this.invalidateProvider("google");
        const calendars = [...this.vault.current.google.calendars.filter((c) => c.id !== created.id), created];
        this.vault.updateGoogle({ calendars, calendarId: created.id, calendarName: created.name, lastError: null });
        return this.status();
      }
      const found = this.vault.current.google.calendars.find((c) => c.id === input.calendarId);
      if (!found) throw new CalendarProblem(t("That Google Calendar wasn't found. Refresh calendars and try again."), "notFound");
      if (this.vault.current.google.calendarId !== found.id) this.invalidateProvider("google");
      this.vault.updateGoogle({ calendarId: found.id, calendarName: found.name, lastError: null });
      return this.status();
    } catch (err) {
      if (isCurrent() && err instanceof CalendarProblem && err.code === "auth") await this.vault.setGoogleTokens(null);
      throw err;
    }
  }

  async disconnectGoogle(clearCredentials = false): Promise<CalendarSyncStatus> {
    this.google.cancelAuthorize();
    this.invalidateProvider("google");
    await this.vault.setGoogleTokens(null);
    if (clearCredentials) await this.vault.setGoogleClient(null);
    this.vault.resetGoogle(!clearCredentials);
    return this.status();
  }

  /* ───────────── Sync & .ics Export ───────────── */

  async syncAll(target: CalendarProviderId | "all" = "all"): Promise<CalendarSyncRunResult> {
    const results: Partial<Record<CalendarProviderId, SyncCounts | { error: string }>> = {};
    const providers: CalendarProviderId[] = target === "all" ? ["apple", "google"] : [target];

    const appleCreds = providers.includes("apple") ? await this.vault.appleCredentials() : null;
    const appleCalId = this.vault.current.apple.calendarId;
    const appleReady = Boolean(appleCreds && appleCalId);

    const googleCreds = providers.includes("google") ? await this.vault.googleClient() : null;
    const googleTokens = providers.includes("google") ? await this.vault.googleTokens() : null;
    const googleCalId = this.vault.current.google.calendarId;
    const googleReady = Boolean(googleCreds && googleTokens && googleCalId);

    if (!appleReady && !googleReady) {
      if (target === "apple") results.apple = { error: t("Choose an iCloud calendar first.") };
      if (target === "google") results.google = { error: t("Choose a Google Calendar first.") };
      return { status: await this.status(), results };
    }

    const { events, preservePrefixes, preserveKeys, preserveCorosBeforeDay } = await this.gatherEvents();

    for (const p of providers) {
      if (p === "apple") {
        if (!appleCreds || !appleCalId) {
          if (target === "apple") results.apple = { error: t("Choose an iCloud calendar first.") };
          continue;
        }
        results.apple = await this.syncProvider("apple", async (ctx) => {
          const prev = this.vault.getLedger("apple", appleCalId);
          const { state, counts } = await this.icloud.sync(appleCreds, appleCalId, events, prev, this.now(), {
            signal: ctx.signal,
            preservePrefixes,
            preserveKeys,
            preserveCorosBeforeDay,
            onPartialState: (partial) => {
              if (ctx.sameGeneration()) this.vault.setLedger("apple", appleCalId, partial, this.stopped);
            },
          });
          if (ctx.isCurrent()) {
            this.vault.setLedger("apple", appleCalId, state);
            this.vault.updateApple({ lastSyncAt: this.now().toISOString(), lastSyncCounts: counts, lastError: null });
          }
          return counts;
        });
      } else if (p === "google") {
        if (!googleCreds || !googleTokens || !googleCalId) {
          if (target === "google") results.google = { error: t("Choose a Google Calendar first.") };
          continue;
        }
        results.google = await this.syncProvider("google", async (ctx) => {
          const prev = this.vault.getLedger("google", googleCalId);
          const { state, counts } = await this.google.sync(
            googleCreds,
            googleTokens,
            async (next) => { if (ctx.isCurrent()) await this.vault.setGoogleTokens(next); },
            googleCalId,
            events,
            prev,
            {
              signal: ctx.signal,
              preservePrefixes,
              preserveKeys,
              preserveCorosBeforeDay,
              onPartialState: (partial) => {
                if (ctx.sameGeneration()) this.vault.setLedger("google", googleCalId, partial, this.stopped);
              },
            },
          );
          if (ctx.isCurrent()) {
            this.vault.setLedger("google", googleCalId, state);
            this.vault.updateGoogle({ lastSyncAt: this.now().toISOString(), lastSyncCounts: counts, lastError: null });
          }
          return counts;
        });
      }
    }

    return { status: await this.status(), results };
  }

  private async syncProvider(
    provider: CalendarProviderId,
    work: (ctx: { signal: AbortSignal; isCurrent: () => boolean; sameGeneration: () => boolean }) => Promise<SyncCounts>,
  ): Promise<SyncCounts | { error: string }> {
    if (this.syncing.has(provider)) {
      return { error: t("A sync is already running.") };
    }
    const gen = this.generation[provider];
    const ac = new AbortController();
    const sameGeneration = () => this.generation[provider] === gen;
    const isCurrent = () => !this.stopped && sameGeneration();
    this.activeAbort[provider] = ac;
    this.syncing.add(provider);
    try {
      return await work({ signal: ac.signal, isCurrent, sameGeneration });
    } catch (err) {
      const message = err instanceof Error ? err.message : t("Calendar sync failed.");
      if (isCurrent()) {
        this.host.log?.(`Calendar sync (${provider}) failed: ${message}`);
        if (provider === "apple") {
          this.vault.updateApple({ lastError: message });
        } else {
          if (err instanceof CalendarProblem && err.code === "auth") await this.vault.setGoogleTokens(null);
          this.vault.updateGoogle({ lastError: message });
        }
      }
      return { error: message };
    } finally {
      if (this.activeAbort[provider] === ac) delete this.activeAbort[provider];
      this.syncing.delete(provider);
      if (this.pendingAutoSync && this.syncing.size === 0 && !this.stopped) {
        this.pendingAutoSync = false;
        this.scheduleAutoSync();
      }
    }
  }

  async exportIcs(): Promise<CalendarExportResult> {
    const { events } = await this.gatherEvents();
    const day = this.now().toISOString().slice(0, 10);
    const target = await this.host.saveDialog(`C-LINK-calendar-${day}.ics`);
    if (!target) return { saved: false, cancelled: true };
    const ics = generateIcs(events, { name: "C-LINK", now: this.now() });
    await writeFile(target, ics, "utf8");
    this.lastExportedFile = target;
    return { saved: true, file: path.basename(target), count: events.length };
  }

  /* ───────────── HTTP Router (/api/desktop/calendar-sync) ───────────── */

  async answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const route = url.pathname.slice("/api/desktop/calendar-sync".length) || "/";
    const body = request.method === "POST" ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    try {
      switch (`${request.method} ${route}`) {
        case "GET /":
          return json(await this.status());
        case "POST /options": {
          this.vault.updateOptions({
            ...(typeof body.includePlanned === "boolean" ? { includePlanned: body.includePlanned } : {}),
            ...(typeof body.includeCompleted === "boolean" ? { includeCompleted: body.includeCompleted } : {}),
            ...(typeof body.autoSync === "boolean" ? { autoSync: body.autoSync } : {}),
            ...(typeof body.lookbackDays === "number" ? { lookbackDays: body.lookbackDays as LookbackDays } : {}),
          });
          return json(await this.status());
        }
        case "POST /apple/connect":
          return json(await this.connectApple(String(body.email ?? ""), String(body.password ?? "")));
        case "POST /apple/calendars":
          return json(await this.refreshAppleCalendars());
        case "POST /apple/calendar":
          return json(await this.selectOrCreateAppleCalendar({
            calendarId: typeof body.calendarId === "string" ? body.calendarId : undefined,
            create: typeof body.create === "string" ? body.create : undefined,
          }));
        case "POST /apple/disconnect":
          return json(await this.disconnectApple());
        case "POST /google/credentials":
          return json(await this.setGoogleCredentials(String(body.clientId ?? ""), String(body.clientSecret ?? "")));
        case "POST /google/connect":
          return json(await this.connectGoogle());
        case "POST /google/calendars":
          return json(await this.refreshGoogleCalendars());
        case "POST /google/calendar":
          return json(await this.selectOrCreateGoogleCalendar({
            calendarId: typeof body.calendarId === "string" ? body.calendarId : undefined,
            create: typeof body.create === "string" ? body.create : undefined,
          }));
        case "POST /google/disconnect":
          return json(await this.disconnectGoogle(body.clearCredentials === true));
        case "POST /sync": {
          const target = body.provider === "apple" || body.provider === "google" ? body.provider : "all";
          return json(await this.syncAll(target));
        }
        case "POST /export-ics":
          return json(await this.exportIcs());
        case "POST /reveal":
          if (this.lastExportedFile) this.host.reveal(this.lastExportedFile);
          return json({ ok: Boolean(this.lastExportedFile) });
        default:
          return problem(t("Not found."), "notFound", 404);
      }
    } catch (error) {
      if (error instanceof CalendarProblem) return problem(error.message, error.code, 400);
      this.host.log?.(`Calendar sync ${route} failed: ${String(error)}`);
      return problem(t("That didn't work."), "internal", 500);
    }
  }
}
