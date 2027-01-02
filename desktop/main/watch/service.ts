// Local mode's watch: the watch paired to this computer over Bluetooth, doing for the desktop what the iPhone app
// does for the phone (docs/sync-contract.md): each sync writes `watch.state`, `activity`, `activity.detail`,
// `health.day` and `health.night` into the store here, and writes the Watch page's waiting changes (`watch.change`)
// to the watch, deleting each once written or refused. Answered at /api/desktop/watch for the Watch page.
//
// The watch key (the COROS account's RSA key the watch trusts) comes from one COROS sign-in, made by the helper,
// and is kept sealed with the OS keychain in watch/key.bin. Only the helper ever sees it, in memory.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Sealer } from "../secrets";
import { sealOrNull } from "../setAside";
import type { LocalStore } from "../localStore";
import { parseWatchKey } from "./engine/systemBind";
import { inspectKeyBackup, KeyBackupProblem, keyBackupFileName, keyPassphrase, openKeyBackup, readKeyBackupFile, sealKeyBackup, watchKeyId, writeKeyBackupFile } from "./keyBackup";
import { HelperProblem, type HelperEvent, type WatchDriver } from "./helper";
import { inTheirLanguage } from "./helperText";
import { t } from "@/lib/i18n";

export type Region = "us" | "eu" | "sg" | "cn";
const REGIONS: readonly Region[] = ["us", "eu", "sg", "cn"];
/** Auto-sync choices in minutes; 0 is off. */
export const AUTO_SYNC_MINUTES = [0, 5, 10, 15, 30, 45, 60] as const;

interface Paired { name: string; display: string; model?: string; pairedAt: string }
interface LastSync {
  at: string; workouts: number; healthDays: number; nights: number; newActivities: number;
  applied: number; refused: number; problems: string[];
}
interface Saved {
  paired: Paired | null;
  /** The masked COROS account the key came from ("a•••@example.com"), to show; never the key. */
  account: string | null;
  /** About the saved key, to show: when it was saved, its key ID (public), and the last watch that took it. */
  keyInfo: KeyInfo | null;
  installId: string | null;
  lastSync: LastSync | null;
  autoSyncMinutes: number;
  stepGoal: number | null;
  /** Changes the watch refused, for `watch.state.refused` (§5.4), the last 10. */
  refused: { key: string; at: number }[];
  /** Where the watch's weather is for (picked on the Watch page); null sends none. */
  weather: WeatherPlace | null;
  /** When the weather last went to the watch. */
  weatherSentAt: string | null;
}

interface KeyInfo { savedAt: string; id: string | null; lastUsed: { at: string; watch: string } | null }

export interface WeatherPlace { latitude: number; longitude: number; city: string }
export interface FaceSlots { slots: { slot: number; faceId?: number }[]; shown: number | null; installed?: number }
export interface FaceTarget { slot: number; expectedFaceId: number | null; replace: boolean }

/** The watch's route library (0xAA): slots with the track ID (16 hex digits) and CRC16 of each route. */
export interface RouteInventory { capacity: number; full: boolean; routes: { slot: number; trackId: string; crc: number }[] }
/** A route as the helper takes it (written to a file, removed after). Every point goes as it is. */
export interface RouteForWatch {
  id: string; name: string; createdAt: number; distanceM: number; ascentM: number; descentM: number;
  points: [number, number][]; elevations: number[];
}
export interface RouteSent {
  already: boolean; slot: number; trackId: string; crc: number; name: string; pointCount: number; bytes: number; inventory: RouteInventory;
}
/** The watch's storage over Bluetooth (B6 07), in bytes. */
export interface WatchStorage { maps: number; audio: number; workouts: number; routes: number; free: number; total: number }
/** One of the watch's own Wi-Fi map downloads (B6 0B). */
export interface MapTask {
  id: string; state: "queued" | "downloading" | "complete" | "failed" | "unknown"; status: number;
  downloadedBytes: number; totalBytes: number; errorCode: number;
}
export interface MapReadiness { ready: boolean; flags: number; reasons: string[] }
/** The paired watch as Maps sees it, without touching the link. */
export interface WatchLink {
  /** Local mode on, the helper here and a watch paired: commands can go to it (connecting first). */
  usable: boolean;
  connected: boolean;
  /** Advertised name ("COROS PACE Pro 2F1A6C"), display name and CorosKit's label ("PACE Pro"). */
  name?: string; display?: string; model?: string; battery?: number;
  /** Why it isn't usable, for the athlete. */
  reason?: string;
}

/** COROS's task ids: eight ASCII letters, digits, "_" or "-". Empty or eight 0xFF bytes would mean every task. */
export const isMapTaskId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{8}$/.test(id);

interface Found { name: string; display: string; rssi?: number; connected?: boolean }
interface WatchInfo { name: string; display: string; model?: string; firmware?: string; battery?: number; features?: string[] }
interface SyncAnswer {
  items: { collection: string; id: string; body: string }[];
  applied: string[]; refused: string[]; problems: string[];
  watch: WatchInfo; workouts: number; healthDays: number; nights: number; weatherSent?: boolean;
  satelliteFiles?: number; satelliteUntil?: number;
}

export interface WatchHost {
  /** The store the watch writes to (never the sample athlete's), or null when the app isn't keeping one. */
  store: () => LocalStore | null;
  sealer: Sealer;
  /** Whether there is a real keychain (secrets.ts keychainSecure). */
  secure?: () => Promise<boolean>;
  /** Whether Local mode is on; the watch is only linked then. */
  localMode: () => boolean;
  /** The TypeScript watch engine (engine/engine.ts over clink-ble), or null where clink-ble isn't built. */
  engine: ((onEvent: (e: HelperEvent) => void, onLog: (line: string) => void) => WatchDriver) | null;
  log: (line: string) => void;
  /**
   * Asks the athlete whether the plugged-in watch may open its drive over USB (main shows the dialog): true for Allow.
   * The signal aborts when the watch stops asking (cable out, answered on the watch) or the link goes.
   */
  usbAccess?: (signal: AbortSignal) => Promise<boolean>;
  /** Native dialogs for watch key backups (keyBackup.ts): the path chosen, or null when cancelled. Paths never come from the page. */
  keyFiles?: { save: (name: string) => Promise<string | null>; open: () => Promise<string | null> };
}

/** A restore that would replace a different saved key: both keys' IDs and accounts, for the athlete to choose. */
class ReplaceKey extends Error {
  constructor(readonly saved: { id: string | null; account: string | null }, readonly backup: { id: string; account: string }) {
    super(t("Another watch key is saved here."));
  }
}

/** After an answer, prompts the watch sent before it arrived (it asks every 5 s) aren't asked again. */
export const USB_ANSWER_QUIET_MS = 6_000;
/** After Don't Allow, the watch isn't asked about again for as long as it waits after an Allow. */
export const USB_DECLINE_QUIET_MS = 30_000;
/** How long an answer waits for a sync or transfer to free the link. */
export const USB_WAIT_MS = 10 * 60_000;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const problem = (message: string, code = "problem", status = 400) => json({ error: { code, message } }, status);
const REF = 978307200;
/** Seconds since 2001-01-01, as the phone-native bodies carry times. */
const refSeconds = (ms: number) => ms / 1000 - REF;

/** The order clink-ble's diagnostics are written in: what says most first, as the error log keeps 600 characters. */
const DETAIL_ORDER = ["operation", "step", "pairingError", "systemError", "errorKind", "timedOut", "elapsedMs", "site", "bluetoothState", "peripheralState", "characteristics", "refusedCode"];

/**
 * clink-ble's diagnostics for a failure (engine/transport.ts `BleProblem.detail`) as ` [key=value …]` for the error
 * log: plain values only, nothing personal. The time is in whole seconds, so the same failure again merges into one line.
 */
export function diagnostics(detail: Record<string, unknown> | undefined): string {
  if (!detail) return "";
  const rank = (k: string) => { const i = DETAIL_ORDER.indexOf(k); return i < 0 ? DETAIL_ORDER.length : i; };
  const pairs = Object.entries(detail)
    .filter(([, v]) => (typeof v === "string" && v !== "") || typeof v === "number" || typeof v === "boolean")
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([k, v]) => k === "elapsedMs" && typeof v === "number" ? `elapsed=${Math.round(v / 1000)}s` : `${k}=${String(v)}`);
  return pairs.length ? ` [${pairs.join(" ")}]` : "";
}

/** What each task is called in the error log. Routes and maps say their own failures. */
const LOGGED: Partial<Record<string, string>> = { scanning: "search", connecting: "connection", syncing: "sync", installing: "face install" };
const oneLine = (text: string) => text.replace(/\s*\n+\s*/g, " ");

export class LocalWatch {
  private readonly folder: string;
  private readonly file: string;
  private readonly keyFile: string;
  /** The key where there is no keychain to keep it in: in memory until the app quits. */
  private heldKey: string | null = null;
  private saved: Saved = { paired: null, account: null, keyInfo: null, installId: null, lastSync: null, autoSyncMinutes: 5, stepGoal: null, refused: [], weather: null, weatherSentAt: null };
  private readonly helper: WatchDriver | null;
  private connected: WatchInfo | null = null;
  private bluetooth = "unknown";
  private found: Found[] = [];
  private busy: null | "scanning" | "signingIn" | "connecting" | "syncing" | "installing" | "route" | "maps" = null;
  private step: { step: string; percent?: number } | null = null;
  private lastProblem: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private changeTimer: NodeJS.Timeout | null = null;
  /** Who hears a route transfer's progress (Maps), while one runs. */
  private routeProgress: ((phase: string, percent?: number) => void) | null = null;
  /** The open USB question, from asking until the answer reaches the watch; aborted when the watch stops asking. */
  private usbQuestion: AbortController | null = null;
  /** USB prompts before this time aren't asked about. */
  private usbQuietUntil = 0;
  /** The link a watch refused the USB answer on: not asked about again until it reconnects. */
  private usbRefusedOn = -1;
  /** The watch key backup chosen to restore, read once (size-capped), until it is restored or another is chosen. */
  private chosenBackup: Buffer | null = null;

  constructor(data: string, private readonly host: WatchHost) {
    this.folder = path.join(data, "watch");
    this.file = path.join(this.folder, "pairing.json");
    this.keyFile = path.join(this.folder, "key.bin");
    mkdirSync(this.folder, { recursive: true });
    try {
      if (existsSync(this.file)) {
        const { autoSyncHours, ...read } = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Saved> & { autoSyncHours?: number };
        this.saved = { ...this.saved, ...read };
        // Files from before minutes kept the choice in hours.
        if (read.autoSyncMinutes == null && typeof autoSyncHours === "number") this.saved.autoSyncMinutes = autoSyncHours ? 5 : 0;
        // A choice no longer offered (3, 6 or 12 hours) becomes the default.
        if (!(AUTO_SYNC_MINUTES as readonly number[]).includes(this.saved.autoSyncMinutes)) this.saved.autoSyncMinutes = 5;
      }
    } catch { /* starts unpaired */ }
    this.helper = host.engine ? inTheirLanguage(host.engine((e) => this.onEvent(e), (line) => host.log(`watch engine: ${line}`))) : null;
    this.schedule();
  }

  private save(): void {
    const temp = `${this.file}.tmp`;
    try { writeFileSync(temp, JSON.stringify(this.saved, null, 2)); renameSync(temp, this.file); } catch (error) { this.host.log(`Watch pairing wasn't saved: ${String(error)}`); }
  }

  /** A new link (connected, or gone) is a new session: what was read over the old one isn't trusted after it. */
  private generation = 0;
  /** Whether the link was let go from here (Disconnect, Cancel, leaving Local mode) rather than lost. */
  private letGo = false;
  private setConnected(info: WatchInfo | null): void {
    if (!info || !this.connected) this.generation++;
    this.connected = info;
  }

  /** The connected watch for Developer → Activity screens (activityScreens.ts), and the session it's on. */
  activityLink(): { device: { key: string; name: string; model: string; firmware: string } | null; session: string } {
    const c = this.connected, paired = this.saved.paired;
    const device = c && paired ? { key: paired.name, name: c.display || paired.display, model: c.model ?? paired.model ?? "", firmware: c.firmware ?? "" } : null;
    return { device, session: String(this.generation) };
  }

  /** One activity-page exchange with the connected watch: read (0x9E) or write (0x9F), raw bytes. */
  async activityExchange(op: "read" | "write", payload: Buffer): Promise<Buffer> {
    if (!this.connected) throw new HelperProblem(t("Connect the watch first."));
    const answer = await this.need().call<{ payload: string }>("activityScreens", { op, payload: payload.toString("hex") });
    if (typeof answer.payload !== "string" || !/^([0-9a-f]{2})*$/.test(answer.payload)) throw new HelperProblem(t("The watch sent something unexpected."));
    return Buffer.from(answer.payload, "hex");
  }

  private onEvent(e: HelperEvent): void {
    if (e.event === "found" && typeof e.name === "string") {
      const row = e as unknown as Found;
      if (!this.found.some((f) => f.name === row.name)) this.found = [...this.found, row];
    } else if (e.event === "step" || e.event === "progress") {
      this.step = { step: String(e.step), ...(typeof e.percent === "number" ? { percent: e.percent } : {}) };
      if (e.step === "route") this.routeProgress?.(String(e.phase ?? "sending"), typeof e.percent === "number" ? e.percent : undefined);
    } else if (e.event === "usbAccess") {
      this.usbAccessEvent(e.asking === true);
    } else if (e.event === "disconnected") {
      if (this.connected && !this.letGo) this.host.log(`Watch link dropped: ${typeof e.reason === "string" ? oneLine(e.reason) : "no reason given"}`);
      this.usbQuestion?.abort();
      this.setConnected(null);
      this.stopWatchingChanges();
    }
  }

  /**
   * A watch on 3.2008.0 firmware or later plugged into a computer keeps its drive closed and shows "Open the COROS App to
   * authorize", asking the connected app every 5 s. Linked here, this computer is that app: the athlete answers in a
   * dialog and the engine writes the answer (setting 0x31) once nothing else holds the link.
   */
  private usbAccessEvent(asking: boolean): void {
    if (!asking) { this.usbQuestion?.abort(); return; }
    const prompt = this.host.usbAccess, helper = this.helper;
    if (this.usbQuestion || Date.now() < this.usbQuietUntil || this.usbRefusedOn === this.generation || !prompt || !helper || !this.connected) return;
    const question = new AbortController(), link = this.generation;
    this.usbQuestion = question;
    void (async () => {
      const allow = await prompt(question.signal);
      if (question.signal.aborted) return;
      // The engine runs commands in order, so a sync or transfer finishes first; the watch keeps asking meanwhile.
      const answer = await helper.call<{ sent?: boolean }>("usbAccess", { allow, until: Date.now() + USB_WAIT_MS });
      // The watch closes its prompt on any answer. Prompts already sent aren't asked again, and after Don't Allow the
      // watch isn't asked about for the 30 s it waits after an Allow.
      if (answer.sent) this.usbQuietUntil = Date.now() + (allow ? USB_ANSWER_QUIET_MS : USB_DECLINE_QUIET_MS);
    })().catch((error: unknown) => {
      // A model whose answer wasn't checked may not take it: the COROS app answers it instead, until it reconnects.
      this.usbRefusedOn = link;
      this.host.log(`The watch's USB question wasn't answered: ${error instanceof Error ? error.message : String(error)}`);
    }).finally(() => { if (this.usbQuestion === question) this.usbQuestion = null; });
  }

  // ── State ──

  async status() {
    return {
      localMode: this.host.localMode(),
      available: !!this.helper,
      bluetooth: this.bluetooth,
      keySaved: await this.hasKey(),
      keychain: await this.keychain(),
      account: this.saved.account,
      key: await this.keyInfo(),
      paired: this.saved.paired,
      connected: this.connected,
      busy: this.busy,
      step: this.step,
      found: this.found,
      lastSync: this.saved.lastSync,
      autoSyncMinutes: this.saved.autoSyncMinutes,
      problem: this.lastProblem,
      onComputer: this.onComputer(),
      weather: this.saved.weather,
      weatherSentAt: this.saved.weatherSentAt,
    };
  }

  private onComputer() {
    const store = this.host.store();
    if (!store) return null;
    return { activities: store.count("activity"), healthDays: store.count("health.day"), nights: store.count("health.night") };
  }

  // ── Key ──

  private async keychain(): Promise<boolean> { return (await this.host.secure?.()) ?? true; }

  /**
   * Whether there is a key to use. Without a keychain that is the one in memory: one clink.19 left on disk is taken up
   * once, and one that can't be opened there counts as none, so the dialog asks for a sign-in.
   */
  private async hasKey(): Promise<boolean> {
    if (this.heldKey !== null) return true;
    if (!existsSync(this.keyFile)) return false;
    if (await this.keychain()) return true;
    try {
      const old = await this.host.sealer.openOld?.(await readFile(this.keyFile));
      if (old) { parseWatchKey(old); this.heldKey = old; }
    } catch { /* not a key: none */ }
    return this.heldKey !== null;
  }

  private async key(): Promise<string> {
    if (!(await this.hasKey())) throw new HelperProblem(t("Sign in to COROS once to get your watch key."));
    if (this.heldKey !== null) return this.heldKey;
    const { text, stale } = await this.host.sealer.decrypt(await readFile(this.keyFile));
    if (stale) await writeFile(this.keyFile, await this.host.sealer.encrypt(text), { mode: 0o600 });
    return text;
  }

  private async signIn(email: string, password: string, region: Region, takeOver: boolean): Promise<void> {
    const helper = this.need();
    this.saved.installId ??= cryptoId();
    const answer = await helper.call<{ key: string; account: string }>("signIn", { email, password, region, takeOver, installId: this.saved.installId }).catch((error: unknown) => {
      // What each COROS server answered, for Diagnostics. The engine's messages never carry the email or password.
      if (error instanceof HelperProblem) this.host.log(`Watch sign-in: ${error.message.replace(/\s*\n+\s*/g, " ")}`);
      throw error;
    });
    await this.saveKey(answer.key, answer.account);
  }

  /**
   * Seals and saves a key (sign-in, CorosLink's, a backup), with what the Watch key card shows about it. Without a
   * keychain it is kept in memory only, and an older one on disk goes.
   */
  private async saveKey(key: string, account: string | null): Promise<void> {
    const sealed = await sealOrNull(this.host.sealer, key);
    if (sealed) await writeFile(this.keyFile, sealed, { mode: 0o600 });
    else rmSync(this.keyFile, { force: true });
    this.heldKey = sealed ? null : key;
    this.saved.account = account;
    let id: string | null = null;
    try { id = watchKeyId(key); } catch { /* shown as unknown */ }
    this.saved.keyInfo = { savedAt: new Date().toISOString(), id, lastUsed: null };
    this.save();
  }

  /**
   * The saved key's details, or null without one. A key saved before these were kept gets its ID worked out once,
   * and the key file's time as when it was saved.
   */
  private async keyInfo(): Promise<KeyInfo | null> {
    if (!(await this.hasKey())) return null;
    if (!this.saved.keyInfo) {
      let id: string | null = null;
      try { id = watchKeyId(await this.key()); } catch { /* shown as unknown */ }
      let savedAt = new Date().toISOString();
      try { savedAt = statSync(this.keyFile).mtime.toISOString(); } catch { /* now, then */ }
      this.saved.keyInfo = { savedAt, id, lastUsed: null };
      this.save();
    }
    return this.saved.keyInfo;
  }

  private forgetKey(): void {
    this.unpair();
    rmSync(this.keyFile, { force: true });
    this.heldKey = null;
    this.saved.account = null;
    this.saved.keyInfo = null;
    this.save();
  }

  /**
   * The watch key and watch CorosLink had (coroslink/move.ts), taken only while none is saved here, so Local mode
   * works without signing in or pairing again. `key` is WatchAccountKey text; it is sealed before it is written.
   */
  async adopt(input: { key: string; account: string | null; paired: { name: string; display: string; model?: string } | null; weather?: WeatherPlace | null; autoSyncHours?: number | null }): Promise<boolean> {
    // A key on disk that can't be opened just now (a locked keychain) isn't replaced either.
    if (this.busy || existsSync(this.keyFile) || (await this.hasKey())) return false;
    parseWatchKey(input.key);
    await this.saveKey(input.key, input.account);
    if (!this.saved.paired && input.paired?.name.startsWith("COROS ")) this.saved.paired = { ...input.paired, pairedAt: new Date().toISOString() };
    if (!this.saved.weather && input.weather) this.saved.weather = input.weather;
    // CorosLink kept the choice in hours; here it's minutes, so on stays on (the default) and off stays off.
    if (typeof input.autoSyncHours === "number") this.saved.autoSyncMinutes = input.autoSyncHours ? 5 : 0;
    this.save();
    this.schedule();
    return true;
  }

  /** Seals the saved key into a backup at a place the athlete picks. False when they cancel. */
  private async backUpKey(passphrase: string): Promise<boolean> {
    if (!(await this.hasKey())) throw new HelperProblem(t("Sign in to COROS once to get your watch key."));
    const files = this.keyFiles();
    const chosen = await files.save(keyBackupFileName());
    if (!chosen) return false;
    const data = await sealKeyBackup(await this.key(), passphrase);
    const destination = chosen.toLowerCase().endsWith(".coroswatchkey") ? chosen : `${chosen}.coroswatchkey`;
    // File system errors name the path; the athlete knows where they chose.
    try { await writeKeyBackupFile(destination, data); } catch { throw new KeyBackupProblem(t("The backup couldn't be saved there. Choose another folder.")); }
    this.host.log("Watch key backed up.");
    return true;
  }

  /** Picks a backup to restore; it waits here for the passphrase. False when they cancel. */
  private async chooseKeyBackup(): Promise<boolean> {
    this.chosenBackup = null;
    const file = await this.keyFiles().open();
    if (!file) return false;
    let data: Buffer;
    try { data = await readKeyBackupFile(file); } catch (error) {
      throw error instanceof KeyBackupProblem ? error : new KeyBackupProblem(t("That file couldn't be read."));
    }
    inspectKeyBackup(data);
    this.chosenBackup = data;
    return true;
  }

  /**
   * Opens the chosen backup and saves its key, sealed, as a sign-in would. A wrong passphrase keeps the file chosen to
   * try again. A different key already saved here is only replaced when the athlete said so (`replace`), after
   * seeing both: without it the answer is a {@link ReplaceKey} naming each. The pairing stays; the link is dropped so
   * the next connection signs in with the restored key.
   */
  private async restoreKey(passphrase: string, replace: boolean): Promise<"restored" | "same"> {
    if (!this.chosenBackup) throw new KeyBackupProblem(t("Choose a watch key backup first."));
    if (this.busy) throw new HelperProblem(t("The watch is busy. Try again when it's done."));
    const opened = await openKeyBackup(this.chosenBackup, passphrase);
    if (await this.hasKey()) {
      const saved = parseWatchKey(await this.key()), backup = parseWatchKey(opened.key);
      if (BigInt(saved.accountUserId) === BigInt(backup.accountUserId) && saved.privateKeyDER === backup.privateKeyDER) {
        this.chosenBackup = null;
        return "same";
      }
      if (!replace) {
        const now = await this.keyInfo();
        throw new ReplaceKey(
          { id: now?.id ?? null, account: this.saved.account },
          { id: watchKeyId(opened.key), account: opened.account },
        );
      }
      this.disconnect();
    }
    await this.saveKey(opened.key, opened.account);
    this.chosenBackup = null;
    this.host.log("Watch key restored from a backup.");
    return "restored";
  }

  private keyFiles() {
    if (!this.host.keyFiles) throw new KeyBackupProblem(t("Watch key backups aren't available here."));
    return this.host.keyFiles;
  }

  // ── Link ──

  private need(): WatchDriver {
    if (!this.helper) throw new HelperProblem(t("Local mode needs the Bluetooth helper, and this copy of C-LINK doesn't have it. Build it with cargo build --release in native/ble, then reopen C-LINK."));
    return this.helper;
  }

  private async run<T>(busy: NonNullable<LocalWatch["busy"]>, work: () => Promise<T>): Promise<T> {
    if (this.busy) {
      // Noted, so a report shows which task got in the way (CorosLink #200: a search refused the retried Pair).
      this.host.log(`Watch ${LOGGED[busy] ?? busy} refused: ${LOGGED[this.busy] ?? this.busy} under way.`);
      throw new HelperProblem(t("The watch is busy. Try again when it's done."));
    }
    this.busy = busy;
    this.lastProblem = null;
    try { return await work(); } catch (error) {
      this.lastProblem = error instanceof Error ? error.message : String(error);
      // What failed goes in the error log with clink-ble's diagnostics: these are what an athlete reports, and
      // nothing else records them. A Disconnect or Cancel (the link let go from here) isn't a failure.
      const label = LOGGED[busy];
      if (label && (busy === "scanning" || !this.letGo)) {
        this.host.log(`Watch ${label} failed${diagnostics(error instanceof HelperProblem ? error.detail : undefined)}: ${oneLine(this.lastProblem)}`);
      }
      throw error;
    } finally { this.busy = null; this.step = null; }
  }

  private async hello(): Promise<void> {
    const answer = await this.need().call<{ bluetooth: string }>("hello");
    this.bluetooth = answer.bluetooth;
    if (answer.bluetooth === "off") throw new HelperProblem(t("Turn on Bluetooth to connect your watch."));
    if (answer.bluetooth === "denied") throw new HelperProblem(t("Allow Bluetooth for C-LINK in System Settings → Privacy & Security → Bluetooth."));
  }

  private async scan(): Promise<Found[]> {
    return this.run("scanning", async () => {
      await this.hello();
      this.found = [];
      this.found = await this.need().call<Found[]>("scan", { seconds: 8 });
      return this.found;
    });
  }

  /** Connects to the paired watch (or `name`, when pairing), signed in with the saved key. */
  private async connect(name: string): Promise<WatchInfo> {
    this.letGo = false;
    const started = Date.now();
    await this.hello();
    if (this.letGo) throw new HelperProblem("Stopped.");
    const key = await this.key();
    if (this.letGo) throw new HelperProblem("Stopped.");
    const info = await this.need().call<WatchInfo>("connect", { name, key });
    if (this.letGo) {
      this.helper?.stop();
      throw new HelperProblem("Stopped.");
    }
    this.setConnected(info);
    // Which watch and firmware took the key, and how long it took: the context a later failure is read against.
    this.host.log(`Watch connected: ${info.model ?? "unknown model"}, firmware ${info.firmware ?? "unknown"}, in ${Math.round((Date.now() - started) / 1000)} s (${process.platform}).`);
    // The watch took the key: what the Watch key card shows as "Last used".
    if (this.saved.keyInfo) { this.saved.keyInfo.lastUsed = { at: new Date().toISOString(), watch: info.name }; this.save(); }
    this.watchChanges();
    return info;
  }

  private async pair(name: string): Promise<void> {
    // The pairing dialog's own search may still be running: wait for it rather than refuse.
    for (let waited = 0; this.busy === "scanning" && waited < 15_000; waited += 250) await new Promise((r) => setTimeout(r, 250));
    await this.run("connecting", async () => {
      const info = await this.connect(name);
      this.saved.paired = { name, display: info.display, model: info.model, pairedAt: new Date().toISOString() };
      this.save();
    });
    this.schedule();
    // The first sync, in the background: the page shows its progress.
    void this.sync().catch(() => undefined);
  }

  /**
   * Runs `work` over the link to `name`, connecting first if there is none. A link found gone on the way (the watch
   * walked off since the last request) is made again and `work` run once more; one let go from here is not.
   */
  private async overLink<T>(name: string, work: () => Promise<T>): Promise<T> {
    const fresh = !this.connected;
    if (fresh) { this.step = { step: "searching" }; await this.connect(name); }
    try { return await work(); } catch (error) {
      if (fresh || this.connected || this.letGo) throw error;
      this.host.log(`The watch's link had dropped (${error instanceof Error ? error.message : String(error)}): connecting again.`);
      this.step = { step: "searching" };
      await this.connect(name);
      return work();
    }
  }

  /** Connects to the paired watch if it isn't connected, in Local mode only. */
  private async ensureConnected(): Promise<void> {
    const paired = this.saved.paired;
    if (!paired) throw new HelperProblem(t("Pair a watch first."));
    if (!this.host.localMode()) throw new HelperProblem(t("Turn on Local mode to change the watch from here."));
    // A sync or connection under way (often the one the page itself started): wait for it rather than refuse.
    for (let waited = 0; this.busy && waited < 120_000; waited += 250) await new Promise((r) => setTimeout(r, 250));
    if (!this.connected) await this.run("connecting", () => this.connect(paired.name));
  }

  /**
   * One command on the paired watch, connecting first if needed. While a sync runs, it waits behind it in the helper.
   * A link found gone on the way is made again and the command sent once more, as `overLink` does.
   */
  private async onWatch<T>(cmd: string, fields: Record<string, unknown> = {}): Promise<T> {
    const fresh = !this.connected;
    await this.ensureConnected();
    try { return await this.need().call<T>(cmd, fields); } catch (error) {
      if (fresh || this.connected || this.letGo) throw error;
      this.host.log(`The watch's link had dropped (${error instanceof Error ? error.message : String(error)}): connecting again.`);
      await this.ensureConnected();
      return this.need().call<T>(cmd, fields);
    }
  }

  /**
   * Whether Studio can install on the paired watch, and if not, why (Studio's Send → Watch). `connected` is that it
   * can (paired, in Local mode: the link is made when needed); `linked` is that the link is up now.
   */
  faceConnection(): { connected: boolean; linked?: boolean; reason?: string; model?: string } {
    if (!this.helper) return { connected: false, reason: t("Installing over Bluetooth needs Local mode, which needs the Bluetooth helper.") };
    if (!this.host.localMode()) return { connected: false, reason: t("Installing over Bluetooth needs Local mode: turn it on from the Watch page.") };
    if (!this.saved.paired) return { connected: false, reason: t("Pair your watch on the Watch page to install faces over Bluetooth.") };
    return { connected: true, linked: this.connected !== null, model: this.saved.paired.model };
  }

  /** The watch's face slots and the face on screen. */
  faces(): Promise<FaceSlots> { return this.onWatch<FaceSlots>("faces"); }

  /** Installs a compiled BIN: into the first empty slot, or the chosen one if it still holds what it held when read. */
  async installFace(bin: Buffer, target?: FaceTarget): Promise<FaceSlots> {
    if (!this.saved.paired) throw new HelperProblem(t("Pair a watch first."));
    if (!this.host.localMode()) throw new HelperProblem(t("Turn on Local mode to change the watch from here."));
    for (let waited = 0; this.busy && waited < 120_000; waited += 250) await new Promise((r) => setTimeout(r, 250));
    const paired = this.saved.paired;
    if (!paired) throw new HelperProblem(t("Pair a watch first."));
    if (!this.host.localMode()) throw new HelperProblem(t("Turn on Local mode to change the watch from here."));
    return this.run("installing", () => this.overLink(paired.name, async () => {
      const file = path.join(this.folder, `face-${cryptoId()}.bin`);
      await writeFile(file, bin);
      try {
        return await this.need().call<FaceSlots>("install", { path: file, ...(target ? { slot: target.slot, expectedFaceId: target.expectedFaceId ?? undefined, replace: target.replace } : {}) });
      } finally { rmSync(file, { force: true }); }
    }));
  }

  // ── Maps: routes and the watch's Wi-Fi map downloads ──

  /** The paired watch for Maps, read without touching the link. */
  link(): WatchLink {
    const paired = this.saved.paired;
    const base = paired ? { name: paired.name, display: paired.display, model: this.connected?.model ?? paired.model } : {};
    const connected = !!this.connected;
    const battery = this.connected?.battery;
    if (!this.helper) return { usable: false, connected, ...base, reason: t("Sending to the watch over Bluetooth needs Local mode, which needs the Bluetooth helper.") };
    if (!this.host.localMode()) return { usable: false, connected, ...base, reason: t("Turn on Local mode on the Watch page to send to the watch over Bluetooth.") };
    if (!paired) return { usable: false, connected, reason: t("Pair your watch on the Watch page to send to it over Bluetooth.") };
    return { usable: true, connected, ...base, ...(battery !== undefined ? { battery } : {}) };
  }

  /** The watch's route library. */
  watchRoutes(): Promise<RouteInventory> { return this.onWatch<RouteInventory>("routes"); }

  /** Sends one route (skipped when the watch holds the same track ID and CRC16), reporting progress as it goes. */
  async syncRoute(route: RouteForWatch, progress?: (phase: string, percent?: number) => void): Promise<RouteSent> {
    if (route.points.length < 2 || route.points.length > 40_000) throw new HelperProblem(t("A route must contain between 2 and 40,000 GPS points to sync."));
    await this.ensureConnected();
    return this.run("route", async () => {
      const file = path.join(this.folder, `route-${cryptoId()}.json`);
      await writeFile(file, JSON.stringify(route));
      this.routeProgress = progress ?? null;
      try {
        return await this.need().call<RouteSent>("syncRoute", { path: file });
      } finally {
        this.routeProgress = null;
        rmSync(file, { force: true });
      }
    });
  }

  /** Stops a route transfer between blocks; the helper answers at once, whatever it's doing. */
  async cancelRouteSync(): Promise<void> {
    if (this.busy !== "route" || !this.helper?.running) return;
    await this.helper.call("cancel").catch(() => undefined);
  }

  /** The watch's storage over Bluetooth, only while it's connected (never connects for it). */
  async storage(): Promise<WatchStorage | null> {
    if (!this.connected || !this.helper || !this.host.localMode()) return null;
    return this.need().call<WatchStorage>("storage").catch(() => null);
  }

  /** The watch's own map downloads. */
  async mapTasks(): Promise<MapTask[]> { return (await this.onWatch<{ tasks: MapTask[] }>("mapTasks")).tasks; }

  /** Whether the watch can start a map download now, and if not, why. */
  mapReadiness(): Promise<MapReadiness> { return this.onWatch<MapReadiness>("mapReady"); }

  /** Hands the watch COROS's task id (it checks it's ready first); answers the task list. */
  async startMapTask(taskId: string): Promise<MapTask[]> {
    if (!isMapTaskId(taskId)) throw new HelperProblem(t("COROS returned an invalid map download id."));
    await this.ensureConnected();
    return this.run("maps", async () => (await this.need().call<{ tasks: MapTask[] }>("mapStart", { taskId })).tasks);
  }

  /** Takes one download off the watch's list. Never an empty id or eight 0xFF bytes: the watch reads those as every task. */
  async removeMapTask(taskId: string): Promise<MapTask[]> {
    if (!isMapTaskId(taskId)) throw new HelperProblem(t("Choose a download from the watch's list."));
    await this.ensureConnected();
    return this.run("maps", async () => (await this.need().call<{ tasks: MapTask[] }>("mapRemove", { taskId })).tasks);
  }

  /** Disconnects; the pairing stays, so the next sync connects again. */
  disconnect(): void {
    this.letGo = true;
    this.stopWatchingChanges();
    this.usbQuestion?.abort();
    this.helper?.stop();
    this.setConnected(null);
  }

  private unpair(): void {
    this.disconnect();
    this.saved.paired = null;
    this.saved.lastSync = null;
    this.save();
    this.schedule();
  }

  /** Local mode was turned off (Settings): the watch is let go at once, and auto-sync stops. The pairing is kept. */
  leftLocalMode(): void {
    this.disconnect();
    this.schedule();
  }

  // ── Sync ──

  /** Connects if needed, writes the waiting changes, reads the watch, and writes what it read to the store. */
  async sync(): Promise<LastSync> {
    const paired = this.saved.paired;
    if (!paired) throw new HelperProblem(t("Pair a watch first."));
    if (!this.host.localMode()) throw new HelperProblem(t("Turn on Local mode to sync with the watch here."));
    const store = this.host.store();
    if (!store) throw new HelperProblem(t("This app isn't keeping data on this computer."));
    return this.run("syncing", async () => {
      let changes: { id: string; body: string; version: number }[] = [];
      const answer = await this.overLink(paired.name, () => {
        changes = store.list("watch.change").map((c) => ({ id: c.id, body: JSON.stringify(c.body), version: c.version }));
        return this.need().call<SyncAnswer>("sync", {
          folder: this.folder, stepGoal: this.saved.stepGoal ?? undefined, weather: this.saved.weather ?? undefined,
          changes: changes.map(({ id, body }) => ({ id, body })),
        });
      });
      // A link that dropped as the sync ended stays dropped.
      if (this.connected) this.setConnected(answer.watch);
      const now = Date.now();
      this.noteChanges(answer.applied, answer.refused, changes, now);
      const before = store.count("activity");
      // watch.state last, carrying what the watch refused.
      const items = answer.items.map((i) => ({ collection: i.collection, id: i.id, body: JSON.parse(i.body) as Record<string, unknown> }));
      for (const i of items) if (i.collection === "watch.state") i.body = { ...i.body, ...(this.saved.refused.length ? { refused: this.saved.refused.map((r) => ({ key: r.key, at: refSeconds(r.at) })) } : {}) };
      store.write(items);
      const last: LastSync = {
        at: new Date(now).toISOString(), workouts: answer.workouts, healthDays: answer.healthDays, nights: answer.nights,
        newActivities: Math.max(0, store.count("activity") - before), applied: answer.applied.length, refused: answer.refused.length, problems: answer.problems,
      };
      this.saved.lastSync = last;
      if (answer.problems.length) this.host.log(`Watch sync: ${answer.problems.length} part(s) not read: ${answer.problems.map(oneLine).join("; ")}`);
      if (answer.weatherSent) this.saved.weatherSentAt = last.at;
      if (answer.satelliteFiles) this.host.log(`Satellite data sent to the watch: ${answer.satelliteFiles} file(s)${answer.satelliteUntil ? `, good until ${new Date(answer.satelliteUntil).toISOString()}` : ""}.`);
      this.save();
      return last;
    });
  }

  /** Deletes the changes the watch took or refused (only if not changed again meanwhile), and notes refusals. */
  private noteChanges(applied: string[], refused: string[], changes: { id: string; version: number; body: string }[], now: number): void {
    const store = this.host.store();
    if (!store) return;
    const done = new Set([...applied, ...refused]);
    // The step goal is kept here as the iPhone keeps it, so `watch.state` carries it whatever the watch holds.
    const steps = applied.includes("goal.steps") ? (JSON.parse(changes.find((c) => c.id === "goal.steps")?.body ?? "{}") as { value?: unknown }).value : undefined;
    if (typeof steps === "number") this.saved.stepGoal = steps;
    store.write(changes.filter((c) => done.has(c.id)).map((c) => ({ collection: "watch.change", id: c.id, deleted: true as const, base: c.version })));
    if (refused.length) this.saved.refused = [...this.saved.refused, ...refused.map((key) => ({ key, at: now }))].slice(-10);
  }

  /** While connected, a change made on the Watch page goes to the watch within seconds, not at the next sync. */
  private watchChanges(): void {
    if (this.changeTimer) return;
    this.changeTimer = setInterval(() => {
      const store = this.host.store();
      if (!this.connected || this.busy || !store || store.count("watch.change") === 0) return;
      void this.sync().catch(() => undefined);
    }, 5000);
  }

  private stopWatchingChanges(): void {
    if (this.changeTimer) clearInterval(this.changeTimer);
    this.changeTimer = null;
  }

  /** Auto-sync every 5 minutes to 1 hour while Local mode is on and a watch is paired; 0 is off. */
  private schedule(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const minutes = this.saved.autoSyncMinutes;
    if (!minutes || !this.saved.paired || !this.host.localMode() || !this.helper) return;
    this.timer = setInterval(() => {
      if (this.busy || !this.host.localMode()) return;
      // run() logs a failure ("Watch sync failed"); the same one again merges into its line.
      void this.sync().catch(() => undefined);
    }, minutes * 60_000);
  }

  /** Local mode turned on: auto-sync starts if a watch is already paired. */
  enteredLocalMode(): void { this.schedule(); }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.disconnect();
  }

  // ── Page ──

  async answer(request: Request): Promise<Response> {
    const route = new URL(request.url).pathname.slice("/api/desktop/watch".length) || "/";
    const body = request.method === "POST" ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    try {
      switch (`${request.method} ${route}`) {
        case "GET /": return json(await this.status());
        case "POST /signin": {
          const email = String(body.email ?? "").trim(), password = String(body.password ?? "");
          const region = REGIONS.includes(body.region as Region) ? (body.region as Region) : "us";
          if (!email || !password) return problem(t("Type your COROS email and password."));
          await this.run("signingIn", () => this.signIn(email, password, region, body.takeOver === true));
          return json(await this.status());
        }
        case "POST /scan": await this.scan(); return json(await this.status());
        case "POST /pair": {
          if (!this.host.localMode()) return problem(t("Turn on Local mode first."));
          const name = String(body.name ?? "");
          if (!name.startsWith("COROS")) return problem(t("Pick a COROS watch."));
          this.host.log("Watch pairing started.");
          await this.pair(name);
          return json(await this.status());
        }
        case "POST /sync": void this.sync().catch(() => undefined); return json(await this.status());
        case "POST /cancel": this.disconnect(); return json(await this.status());
        case "POST /disconnect": this.disconnect(); return json(await this.status());
        case "POST /unpair": this.unpair(); return json(await this.status());
        case "POST /key/backup": {
          const passphrase = keyPassphrase(body.passphrase, "backup");
          const keyBackup = (await this.backUpKey(passphrase)) ? "saved" : "cancelled";
          return json({ ...(await this.status()), keyBackup });
        }
        case "POST /key/choose": {
          const keyBackup = (await this.chooseKeyBackup()) ? "chosen" : "cancelled";
          return json({ ...(await this.status()), keyBackup });
        }
        case "POST /key/restore": {
          const passphrase = keyPassphrase(body.passphrase, "restore");
          const keyBackup = await this.restoreKey(passphrase, body.replace === true);
          return json({ ...(await this.status()), keyBackup });
        }
        case "POST /key/cancel": this.chosenBackup = null; return json(await this.status());
        case "POST /forget-key": this.forgetKey(); return json(await this.status());
        case "POST /autosync": {
          const minutes = Number(body.minutes);
          if (!(AUTO_SYNC_MINUTES as readonly number[]).includes(minutes)) return problem(t("Pick off, or one of the times on the list."));
          this.saved.autoSyncMinutes = minutes;
          this.save();
          this.schedule();
          return json(await this.status());
        }
        // The watch's own settings, as the phone's Watch settings page changes them; each answer is what the watch kept.
        case "GET /settings": return json(await this.onWatch("settings"));
        case "POST /setting": {
          const key = String(body.key ?? ""), value = Number(body.value);
          if (!/^[a-zA-Z]{1,40}$/.test(key) || !Number.isInteger(value) || value < 0 || value > 15) return problem(t("Pick a setting and a value."));
          return json(await this.onWatch("setSwitch", { key, value }));
        }
        case "POST /profile": {
          const fields: Record<string, unknown> = {};
          for (const k of ["maxHR", "restingHR", "thresholdHR", "thresholdPace"] as const) {
            if (body[k] === undefined) continue;
            const n = Number(body[k]);
            if (!Number.isInteger(n) || n <= 0) return problem(t("Type whole numbers."));
            fields[k] = n;
          }
          if (body.zoneType !== undefined) {
            if (!["maxHR", "reserve", "threshold"].includes(String(body.zoneType))) return problem(t("Pick how the zones are set."));
            fields.zoneType = String(body.zoneType);
          }
          return json(await this.onWatch("setProfile", fields));
        }
        case "POST /sleep": {
          const bedtime = Number(body.bedtime), wake = Number(body.wake);
          const ok = (n: number) => Number.isInteger(n) && n >= 0 && n < 1440;
          if (!ok(bedtime) || !ok(wake)) return problem(t("Pick a bedtime and a wake time."));
          return json(await this.onWatch("setSleep", { bedtime, wake }));
        }
        case "POST /ring": return json(await this.onWatch("ring"));
        case "GET /faces": return json(await this.faces());
        case "POST /faces/show": {
          const slot = Number(body.slot), faceId = Number(body.faceId);
          if (!Number.isInteger(slot) || slot < 0 || slot > 9 || !Number.isInteger(faceId) || faceId < 0 || faceId > 0xfffffffe) return problem(t("Pick a face on the watch."));
          return json(await this.onWatch("showFace", { slot, faceId }));
        }
        // Where the watch's weather is for: a place picked on the Watch page, or none.
        case "POST /weather": {
          if (body.place === null) { this.saved.weather = null; this.save(); return json(await this.status()); }
          const p = (body.place ?? {}) as Record<string, unknown>;
          const latitude = Number(p.latitude), longitude = Number(p.longitude), city = String(p.city ?? "").trim().slice(0, 40);
          if (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 180)) return problem(t("Pick a place for the weather."));
          // Two decimals (about a kilometre) is all the forecast needs, and all that leaves the computer.
          this.saved.weather = { latitude: Math.round(latitude * 100) / 100, longitude: Math.round(longitude * 100) / 100, city };
          this.save();
          if (this.connected || body.sendNow === true) {
            await this.onWatch("weather", { place: this.saved.weather, folder: this.folder });
            this.saved.weatherSentAt = new Date().toISOString();
            this.save();
          }
          return json(await this.status());
        }
        // Places by name for the weather (Open-Meteo's geocoding: only the typed name leaves the computer).
        case "GET /places": {
          const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 60);
          if (q.length < 2) return json({ places: [] });
          return json({ places: await findPlaces(q) });
        }
        case "POST /weather/send": {
          if (!this.saved.weather) return problem(t("Pick a place for the weather first."));
          await this.onWatch("weather", { place: this.saved.weather, folder: this.folder });
          this.saved.weatherSentAt = new Date().toISOString();
          this.save();
          return json(await this.status());
        }
        default: return problem(t("Not a watch action."), "notFound", 404);
      }
    } catch (error) {
      if (error instanceof HelperProblem) return problem(error.message, "watch");
      // A wrong passphrase or file is the athlete's to retry; it isn't logged, nor is the file.
      if (error instanceof ReplaceKey) return json({ error: { code: "replaceKey", message: error.message, saved: error.saved, backup: error.backup } }, 409);
      if (error instanceof KeyBackupProblem) return problem(error.message, "keyBackup");
      this.host.log(`Watch ${route} failed: ${String(error)}`);
      return problem(t("That didn't work."), "internal", 500);
    }
  }
}

/** Up to five places matching a name, with the region and country to tell them apart. */
async function findPlaces(name: string): Promise<{ latitude: number; longitude: number; city: string; region: string }[]> {
  const url = `https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: "5", language: "en", format: "json" })}`;
  const answer = await fetch(url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!answer?.ok) throw new HelperProblem(t("Places couldn't be looked up. Check the connection."));
  const body = (await answer.json().catch(() => ({}))) as { results?: { name?: string; latitude?: number; longitude?: number; admin1?: string; country?: string }[] };
  return (body.results ?? []).filter((r) => typeof r.latitude === "number" && typeof r.longitude === "number" && r.name)
    .map((r) => ({ latitude: r.latitude!, longitude: r.longitude!, city: r.name!, region: [r.admin1, r.country].filter(Boolean).join(", ") }));
}

const cryptoId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
