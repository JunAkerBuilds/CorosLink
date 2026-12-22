// Persistence for Apple Calendar (iCloud CalDAV) and Google Calendar sync:
// - calendar/config.json: non-secret settings, discovered calendar lists, selected calendar, last sync status
// - calendar/secrets.bin: encrypted with OS keychain (safeStorage) — iCloud app password, Google client secret & tokens
// - calendar/state.json: per-provider, per-calendar sync ledger mapping C-LINK event keys to remote IDs + content hashes
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CalendarProviderId, CalendarSyncOptions, LookbackDays, RemoteCalendar, SyncCounts } from "../../shared/calendarSync";
import type { Sealer } from "../secrets";
import { sealOrNull, setAsideUnreadable } from "../setAside";
import type { GoogleClientCredentials, GoogleTokens } from "./google";
import type { ICloudCredentials, SyncedStateMap } from "./icloud";

export interface SavedAppleMeta {
  email: string | null;
  principalUrl: string | null;
  calendarHomeUrl: string | null;
  calendarId: string | null;
  calendarName: string | null;
  calendars: RemoteCalendar[];
  lastSyncAt: string | null;
  lastSyncCounts: SyncCounts | null;
  lastError: string | null;
}

export interface SavedGoogleMeta {
  clientId: string | null;
  email: string | null;
  calendarId: string | null;
  calendarName: string | null;
  calendars: RemoteCalendar[];
  lastSyncAt: string | null;
  lastSyncCounts: SyncCounts | null;
  lastError: string | null;
}

export interface CalendarConfig {
  options: CalendarSyncOptions;
  apple: SavedAppleMeta;
  google: SavedGoogleMeta;
}

interface CalendarSecrets {
  apple?: ICloudCredentials;
  googleClient?: GoogleClientCredentials;
  googleTokens?: GoogleTokens;
}

interface SyncLedger {
  apple: Record<string, SyncedStateMap>;
  google: Record<string, SyncedStateMap>;
}

const DEFAULT_OPTIONS: CalendarSyncOptions = {
  includePlanned: true,
  includeCompleted: true,
  autoSync: true,
  lookbackDays: 90,
};

const EMPTY_APPLE: SavedAppleMeta = {
  email: null,
  principalUrl: null,
  calendarHomeUrl: null,
  calendarId: null,
  calendarName: null,
  calendars: [],
  lastSyncAt: null,
  lastSyncCounts: null,
  lastError: null,
};

const EMPTY_GOOGLE: SavedGoogleMeta = {
  clientId: null,
  email: null,
  calendarId: null,
  calendarName: null,
  calendars: [],
  lastSyncAt: null,
  lastSyncCounts: null,
  lastError: null,
};

const VALID_LOOKBACK = new Set<LookbackDays>([30, 90, 365, 0]);

function atomicWriteJson(file: string, value: unknown): void {
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(temp, file);
}

function readJson<T>(file: string): Partial<T> | null {
  try {
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Partial<T>) : null;
  } catch {
    return null;
  }
}

export class CalendarVault {
  readonly folder: string;
  private readonly configFile: string;
  private readonly secretsFile: string;
  private readonly stateFile: string;
  private config: CalendarConfig;
  private ledger: SyncLedger;
  private secrets: CalendarSecrets | null = null;
  private opening: Promise<CalendarSecrets> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private writingLedger: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(dataDir: string, private readonly sealer: Sealer) {
    this.folder = path.join(dataDir, "calendar");
    mkdirSync(this.folder, { recursive: true });
    this.configFile = path.join(this.folder, "config.json");
    this.secretsFile = path.join(this.folder, "secrets.bin");
    this.stateFile = path.join(this.folder, "state.json");

    const saved = readJson<CalendarConfig>(this.configFile);
    const opts = saved?.options;
    const lookback = opts?.lookbackDays;
    this.config = {
      options: {
        includePlanned: typeof opts?.includePlanned === "boolean" ? opts.includePlanned : DEFAULT_OPTIONS.includePlanned,
        includeCompleted: typeof opts?.includeCompleted === "boolean" ? opts.includeCompleted : DEFAULT_OPTIONS.includeCompleted,
        autoSync: typeof opts?.autoSync === "boolean" ? opts.autoSync : DEFAULT_OPTIONS.autoSync,
        lookbackDays: typeof lookback === "number" && VALID_LOOKBACK.has(lookback as LookbackDays) ? (lookback as LookbackDays) : DEFAULT_OPTIONS.lookbackDays,
      },
      apple: { ...EMPTY_APPLE, ...(saved?.apple ?? {}), calendars: Array.isArray(saved?.apple?.calendars) ? saved.apple.calendars : [] },
      google: { ...EMPTY_GOOGLE, ...(saved?.google ?? {}), calendars: Array.isArray(saved?.google?.calendars) ? saved.google.calendars : [] },
    };

    const savedLedger = readJson<SyncLedger>(this.stateFile);
    this.ledger = {
      apple: typeof savedLedger?.apple === "object" && savedLedger.apple && !Array.isArray(savedLedger.apple) ? savedLedger.apple : {},
      google: typeof savedLedger?.google === "object" && savedLedger.google && !Array.isArray(savedLedger.google) ? savedLedger.google : {},
    };
  }

  close(): void {
    this.closed = true;
  }

  get current(): CalendarConfig {
    return this.config;
  }

  updateOptions(patch: Partial<CalendarSyncOptions>): CalendarSyncOptions {
    const next: CalendarSyncOptions = {
      includePlanned: typeof patch.includePlanned === "boolean" ? patch.includePlanned : this.config.options.includePlanned,
      includeCompleted: typeof patch.includeCompleted === "boolean" ? patch.includeCompleted : this.config.options.includeCompleted,
      autoSync: typeof patch.autoSync === "boolean" ? patch.autoSync : this.config.options.autoSync,
      lookbackDays: typeof patch.lookbackDays === "number" && VALID_LOOKBACK.has(patch.lookbackDays) ? patch.lookbackDays : this.config.options.lookbackDays,
    };
    this.config = { ...this.config, options: next };
    atomicWriteJson(this.configFile, this.config);
    return next;
  }

  updateApple(patch: Partial<SavedAppleMeta>): SavedAppleMeta {
    this.config = { ...this.config, apple: { ...this.config.apple, ...patch } };
    atomicWriteJson(this.configFile, this.config);
    return this.config.apple;
  }

  resetApple(): void {
    this.config = { ...this.config, apple: { ...EMPTY_APPLE } };
    atomicWriteJson(this.configFile, this.config);
    this.ledger = { ...this.ledger, apple: {} };
    this.persistLedger();
  }

  updateGoogle(patch: Partial<SavedGoogleMeta>): SavedGoogleMeta {
    this.config = { ...this.config, google: { ...this.config.google, ...patch } };
    atomicWriteJson(this.configFile, this.config);
    return this.config.google;
  }

  resetGoogle(keepClientId: boolean): void {
    this.config = {
      ...this.config,
      google: { ...EMPTY_GOOGLE, ...(keepClientId ? { clientId: this.config.google.clientId } : {}) },
    };
    atomicWriteJson(this.configFile, this.config);
    this.ledger = { ...this.ledger, google: {} };
    this.persistLedger();
  }

  getLedger(provider: CalendarProviderId, calendarId: string): SyncedStateMap {
    return { ...(this.ledger[provider][calendarId] ?? {}) };
  }

  setLedger(provider: CalendarProviderId, calendarId: string, map: SyncedStateMap, syncFlush = false): void {
    this.ledger = {
      ...this.ledger,
      [provider]: { ...this.ledger[provider], [calendarId]: map },
    };
    if (syncFlush) {
      try {
        if (existsSync(this.folder)) {
          const temp = `${this.stateFile}.tmp`;
          writeFileSync(temp, JSON.stringify(this.ledger), { mode: 0o600 });
          renameSync(temp, this.stateFile);
        }
      } catch { /* ignore shutdown flush errors */ }
      return;
    }
    this.persistLedger();
  }

  private persistLedger(): void {
    const snapshot = JSON.stringify(this.ledger);
    const next = this.writingLedger.then(async () => {
      if (this.closed) return;
      const temp = `${this.stateFile}.tmp`;
      await writeFile(temp, snapshot, { mode: 0o600 });
      await rename(temp, this.stateFile);
    });
    this.writingLedger = next.catch(() => {});
  }

  private openSecrets(): Promise<CalendarSecrets> {
    if (this.secrets) return Promise.resolve(this.secrets);
    this.opening ??= (async () => {
      let stale = false;
      try {
        const decrypted = await this.sealer.decrypt(await readFile(this.secretsFile));
        const parsed = JSON.parse(decrypted.text) as unknown;
        this.secrets = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as CalendarSecrets) : {};
        stale = decrypted.stale;
      } catch (error) {
        await setAsideUnreadable(this.secretsFile, "Calendar sync credentials (calendar/secrets.bin)", error);
        this.secrets ??= {};
      }
      // Re-encrypting a stale file must not set aside the still-valid secrets.bin if writing fails (e.g. disk full).
      if (stale) {
        await this.saveSecrets().catch(() => {});
      }
      return this.secrets;
    })().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private saveSecrets(): Promise<void> {
    const next = this.writing.then(async () => {
      const payload = await sealOrNull(this.sealer, JSON.stringify(this.secrets ?? {}));
      if (!payload) return;
      const temp = `${this.secretsFile}.tmp`;
      await writeFile(temp, payload, { mode: 0o600 });
      await rename(temp, this.secretsFile);
    });
    this.writing = next.catch(() => {});
    return next;
  }

  async appleCredentials(): Promise<ICloudCredentials | null> {
    return (await this.openSecrets()).apple ?? null;
  }

  async setAppleCredentials(creds: ICloudCredentials | null): Promise<void> {
    const all = await this.openSecrets();
    if (creds) all.apple = creds;
    else delete all.apple;
    await this.saveSecrets();
  }

  async googleClient(): Promise<GoogleClientCredentials | null> {
    return (await this.openSecrets()).googleClient ?? null;
  }

  async setGoogleClient(creds: GoogleClientCredentials | null): Promise<void> {
    const all = await this.openSecrets();
    if (creds) all.googleClient = creds;
    else delete all.googleClient;
    await this.saveSecrets();
  }

  async googleTokens(): Promise<GoogleTokens | null> {
    return (await this.openSecrets()).googleTokens ?? null;
  }

  async setGoogleTokens(tokens: GoogleTokens | null): Promise<void> {
    const all = await this.openSecrets();
    if (tokens) all.googleTokens = tokens;
    else delete all.googleTokens;
    await this.saveSecrets();
  }
}
