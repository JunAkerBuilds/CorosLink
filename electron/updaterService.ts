import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { app, BrowserWindow, shell } from "electron";
import type { CancellationToken } from "electron-updater";
import { getSetting, setSetting } from "./database";
import type { AppUpdateSnapshot, AppUpdateTrack } from "./types";

const AUTO_CHECK_KEY = "updater.autoCheck";
const AUTO_DOWNLOAD_KEY = "updater.autoDownload";
const TRACK_KEY = "updater.track";
// Since 0.1.86 every install moves to C-LINK; this remembers that its notice was seen. A new key, so people
// who answered 0.1.84's offer with "Not now" see the notice once too.
const CLINK_NOTICE_SEEN_KEY = "updater.clinkMoveNoticeSeen";
// C-LINK betas are GitHub prereleases tagged v0.2.0-clink.N with clink-mac.yml.
const CLINK_CHANNEL = "clink";
const STARTUP_CHECK_DELAY_MS = 5000;
// The app only checks at startup, so without these one GitHub hiccup would
// hide a new release until the next launch.
const TRANSIENT_RETRY_DELAYS_MS = [60_000, 5 * 60_000];
// electron-updater wraps these 404s, so they carry no HTTP status of their own.
const RELEASE_NOT_FOUND_CODES = new Set([
  "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND",
  "ERR_UPDATER_LATEST_VERSION_NOT_FOUND"
]);

// electron-updater takes noticeable time to load, and development builds
// never use it; load it the first time the updater actually runs.
let updaterModule: typeof import("electron-updater") | undefined;
function electronUpdater(): typeof import("electron-updater") {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (updaterModule ??= require("electron-updater") as typeof import("electron-updater"));
}

let mainWindow: BrowserWindow | undefined;
let listenersRegistered = false;
let staleUpdateCleanupStarted = false;
let startupCheckTimer: ReturnType<typeof setTimeout> | undefined;
let downloadRequestGeneration = 0;
/**
 * The one download in flight, if any. Every download starts through
 * downloadAppUpdate() so this token can always stop it.
 */
let activeDownload:
  | { cancellation: CancellationToken; finished: Promise<void> }
  | undefined;
let snapshot: AppUpdateSnapshot = {
  supported: false,
  currentVersion: app.getVersion(),
  status: "idle",
  autoCheck: true,
  autoDownload: true,
  track: "legacy",
  clinkOfferAnswered: false
};

function readBooleanSetting(key: string, fallback: boolean): boolean {
  try {
    const value = getSetting(key);
    return value === undefined ? fallback : value === "true";
  } catch {
    return fallback;
  }
}

/** C-LINK desktop betas ship for macOS, Windows and Linux. */
function isClinkTrackSupported(): boolean {
  return process.platform === "darwin" || process.platform === "win32" || process.platform === "linux";
}

/** CorosLink 0.1.86 moves every install to C-LINK: wherever C-LINK ships, the track is "clink", whatever was saved. */
function readTrack(): AppUpdateTrack {
  if (!isClinkTrackSupported()) {
    return "legacy";
  }
  try {
    if (getSetting(TRACK_KEY) !== "clink") setSetting(TRACK_KEY, "clink");
  } catch {
    // The saved choice is only a record; the move does not depend on it.
  }
  return "clink";
}

/** On the C-LINK track the update is fetched whatever the update switches say: it is the move itself. */
function isMovingToClink(): boolean {
  return snapshot.track === "clink";
}

/**
 * Points electron-updater at the right releases. Legacy installs with no
 * channel set are left exactly as electron-updater starts: /releases/latest
 * (never a prerelease) and latest-mac.yml.
 */
function applyUpdateTrack(track: AppUpdateTrack): void {
  const { autoUpdater } = electronUpdater();
  if (track === "clink") {
    // Only releases whose tag's prerelease id is "clink" match, and their
    // clink-mac.yml is fetched. Setting channel turns allowDowngrade on.
    autoUpdater.channel = CLINK_CHANNEL;
    autoUpdater.allowPrerelease = true;
    autoUpdater.allowDowngrade = false;
    return;
  }
  if (autoUpdater.channel != null) {
    // Back from C-LINK: electron-updater can't clear a channel, and "latest"
    // is the default channel's own name (latest-mac.yml).
    autoUpdater.channel = "latest";
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;
  }
}

function isUpdaterEnabled(): boolean {
  return app.isPackaged && !process.env.VITE_DEV_SERVER_URL;
}

function isMacAdHocSigned(): boolean {
  if (process.platform !== "darwin") {
    return false;
  }

  try {
    const output = execFileSync(
      "codesign",
      ["-dv", process.execPath],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    );
    const combined = output.toString();

    return (
      combined.includes("Signature=adhoc") ||
      combined.includes("code has no resources but signature indicates they must be present")
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? `${error.message}\n${"stderr" in error ? String(error.stderr ?? "") : ""}`
        : String(error);

    return message.includes("Signature=adhoc");
  }
}

function getManualInstallUrl(version: string): string {
  const arch = process.arch === "arm64" ? "arm64" : "x64";

  if (process.platform === "darwin") {
    return `https://github.com/JunAkerBuilds/CorosLink/releases/download/v${version}/CorosLink-${version}-${arch}.dmg`;
  }

  if (process.platform === "win32") {
    return `https://github.com/JunAkerBuilds/CorosLink/releases/download/v${version}/CorosLink-Setup-${version}.exe`;
  }

  return `https://github.com/JunAkerBuilds/CorosLink/releases/download/v${version}/CorosLink-${version}.AppImage`;
}

function getReleasePageUrl(version?: string): string {
  if (!version) {
    return "https://github.com/JunAkerBuilds/CorosLink/releases/latest";
  }

  return `https://github.com/JunAkerBuilds/CorosLink/releases/tag/v${version}`;
}

function readHttpStatus(error: unknown): number | undefined {
  const status = (error as { statusCode?: unknown } | null | undefined)?.statusCode;
  if (typeof status === "number") return status;
  // ERR_UPDATER_LATEST_VERSION_NOT_FOUND wraps any failure of /releases/latest
  // (a 503 included) and keeps only the cause's text: "…release exists: Error: 503 …".
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  if (code !== "ERR_UPDATER_LATEST_VERSION_NOT_FOUND" || typeof message !== "string") return undefined;
  const wrapped = /release exists: (?:[A-Za-z]*Error: )?(\d{3})\s/.exec(message)?.[1];
  return wrapped ? Number(wrapped) : undefined;
}

function isTransientUpdaterError(error: unknown): boolean {
  const status = readHttpStatus(error);
  return status !== undefined && (status === 429 || status >= 500);
}

function formatUpdaterError(error: unknown): string {
  const status = readHttpStatus(error);
  const code = (error as { code?: unknown } | null | undefined)?.code;

  if (snapshot.track === "clink" && code === "ERR_UPDATER_NO_PUBLISHED_VERSIONS") {
    return "The C-LINK beta isn't out yet. CorosLink will look again on the next check.";
  }

  if (
    status === 404 ||
    (status === undefined && typeof code === "string" && RELEASE_NOT_FOUND_CODES.has(code))
  ) {
    const version = snapshot.availableVersion;
    const target = version
      ? `CorosLink ${version}`
      : "the latest CorosLink release";
    return `Update download failed. Download ${target} from GitHub: ${getReleasePageUrl(version)}`;
  }

  // An HttpError's message holds the URL and every response header, cookies
  // included, so it is never shown as is.
  if (isTransientUpdaterError(error)) {
    return `GitHub is busy right now (HTTP ${status}). Try again in a few minutes.`;
  }
  if (status !== undefined) {
    return `GitHub could not provide the update (HTTP ${status}). Try again later.`;
  }

  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" ? error : "Could not check for updates.";
}

function resolveInstallDetails(
  version: string
): Pick<AppUpdateSnapshot, "installMethod" | "manualInstallUrl"> {
  if (process.platform === "darwin" && isMacAdHocSigned()) {
    return {
      installMethod: "manual",
      manualInstallUrl: getManualInstallUrl(version)
    };
  }

  return {
    installMethod: "restart",
    manualInstallUrl: undefined
  };
}

function getUpdaterBaseCacheDir(): string {
  if (process.platform === "win32") {
    return process.env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local");
  }

  if (process.platform === "darwin") {
    return path.join(homedir(), "Library", "Caches");
  }

  return process.env.XDG_CACHE_HOME ?? path.join(homedir(), ".cache");
}

async function getUpdaterCacheDirName(): Promise<string> {
  try {
    const config = await fs.readFile(
      path.join(process.resourcesPath, "app-update.yml"),
      "utf8"
    );
    const match = config.match(/^updaterCacheDirName:\s*(\S+)\s*$/m);
    if (match) {
      return match[1];
    }
  } catch {
    // fall through to electron-updater's default
  }

  return app.getName();
}

function parseVersion(value: string): [number, number, number] | undefined {
  const match = value.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) {
    return undefined;
  }

  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isVersionNewerThanCurrent(version: [number, number, number]): boolean {
  const current = parseVersion(app.getVersion());
  if (!current) {
    return false;
  }

  for (let i = 0; i < 3; i++) {
    if (version[i] !== current[i]) {
      return version[i] > current[i];
    }
  }

  return false;
}

/**
 * electron-updater leaves the downloaded installer in the cache dir's
 * "pending" folder after the update is installed, and only clears it when
 * the next release starts downloading. On Windows that duplicates the
 * ~100MB installer already kept at the cache root as "installer.exe" for
 * differential downloads (which must be preserved). See issue #33.
 */
async function cleanupInstalledUpdateCache(): Promise<void> {
  try {
    const pendingDir = path.join(
      getUpdaterBaseCacheDir(),
      await getUpdaterCacheDirName(),
      "pending"
    );

    try {
      const raw = await fs.readFile(
        path.join(pendingDir, "update-info.json"),
        "utf8"
      );
      const fileName = (JSON.parse(raw) as { fileName?: unknown }).fileName;
      if (typeof fileName === "string") {
        const pendingVersion = parseVersion(fileName);
        if (pendingVersion && isVersionNewerThanCurrent(pendingVersion)) {
          // Downloaded but not installed yet — keep it.
          return;
        }
      }
    } catch {
      // No readable update-info.json: anything left here is an orphaned
      // partial download, safe to remove.
    }

    await fs.rm(pendingDir, { recursive: true, force: true });
  } catch {
    // Cleanup is best-effort; never block updater startup.
  }
}

function publishSnapshot(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("app:updateStatus", snapshot);
  }
}

function setSnapshot(next: Partial<AppUpdateSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  publishSnapshot();
}

export function getAppUpdateSnapshot(): AppUpdateSnapshot {
  return { ...snapshot };
}

function registerAutoUpdaterListeners(): void {
  if (listenersRegistered) {
    return;
  }

  listenersRegistered = true;
  const { autoUpdater } = electronUpdater();
  // Applying an update is always an explicit choice from the update prompt or
  // update controls. In particular, choosing "Not now" must not silently
  // install the already-downloaded update when the app later quits.
  autoUpdater.autoInstallOnAppQuit = false;
  // electron-updater never starts a download by itself: the update-available
  // handler below does it only while "Download automatically" is on, and
  // through downloadAppUpdate() so switching it off can cancel the download.
  autoUpdater.autoDownload = false;
  // Include notes for every release newer than the installed version so users
  // who skip one or more versions still see the complete changelog.
  autoUpdater.fullChangelog = true;

  autoUpdater.on("checking-for-update", () => {
    setSnapshot({ status: "checking", error: undefined });
  });

  autoUpdater.on("update-available", (info) => {
    setSnapshot({
      status: "available",
      availableVersion: info.version,
      releaseNotes: formatReleaseNotes(info.releaseNotes),
      error: undefined
    });

    if (snapshot.autoDownload || isMovingToClink()) {
      void downloadAppUpdate();
    }
  });

  autoUpdater.on("update-not-available", (info) => {
    setSnapshot({
      status: "not-available",
      availableVersion: info.version,
      error: undefined
    });
  });

  autoUpdater.on("download-progress", (progress) => {
    // A cancelled download can still report one last chunk; it must not flip
    // the snapshot back to "downloading" after it was stopped.
    if (!activeDownload || activeDownload.cancellation.cancelled) {
      return;
    }

    setSnapshot({
      status: "downloading",
      downloadPercent: progress.percent
    });
  });

  autoUpdater.on("update-downloaded", (info) => {
    setSnapshot({
      status: "downloaded",
      availableVersion: info.version,
      downloadPercent: 100,
      error: undefined,
      ...resolveInstallDetails(info.version)
    });
  });

  autoUpdater.on("error", (error) => {
    setSnapshot({
      status: "error",
      error: formatUpdaterError(error)
    });
  });
}

function clearScheduledUpdateCheck(): void {
  if (startupCheckTimer !== undefined) {
    clearTimeout(startupCheckTimer);
    startupCheckTimer = undefined;
  }
}

export function initializeAppUpdater(window: BrowserWindow): void {
  mainWindow = window;
  // Reopening the window on macOS runs this again; never stack a second
  // startup check on top of one that is still pending.
  clearScheduledUpdateCheck();

  const autoCheck = readBooleanSetting(AUTO_CHECK_KEY, true);
  const autoDownload = readBooleanSetting(AUTO_DOWNLOAD_KEY, true);
  const track = readTrack();
  const clinkOfferAnswered = readBooleanSetting(CLINK_NOTICE_SEEN_KEY, false);

  if (!isUpdaterEnabled()) {
    snapshot = {
      supported: false,
      currentVersion: app.getVersion(),
      status: "idle",
      autoCheck,
      autoDownload,
      track,
      clinkOfferAnswered
    };
    return;
  }

  // On a reopened window keep reporting what the updater is doing (a
  // download in progress, a downloaded update) instead of resetting to idle.
  snapshot = listenersRegistered
    ? { ...snapshot, autoCheck, autoDownload, track, clinkOfferAnswered }
    : {
        supported: true,
        currentVersion: app.getVersion(),
        status: "idle",
        autoCheck,
        autoDownload,
        track,
        clinkOfferAnswered
      };

  registerAutoUpdaterListeners();
  applyUpdateTrack(track);
  publishSnapshot();

  if (!staleUpdateCleanupStarted) {
    staleUpdateCleanupStarted = true;
    void cleanupInstalledUpdateCache();
  }

  if (autoCheck || track === "clink") {
    startupCheckTimer = setTimeout(() => {
      startupCheckTimer = undefined;
      void runAutomaticCheck();
    }, STARTUP_CHECK_DELAY_MS);
  }
}

/** Resolves to the error when the check failed. */
async function runUpdateCheck(): Promise<{ error: unknown } | undefined> {
  try {
    await electronUpdater().autoUpdater.checkForUpdates();
    return undefined;
  } catch (error) {
    setSnapshot({ status: "error", error: formatUpdaterError(error) });
    return { error };
  }
}

async function runAutomaticCheck(retriesUsed = 0): Promise<void> {
  const failure = await runUpdateCheck();
  const retryDelay = TRANSIENT_RETRY_DELAYS_MS[retriesUsed];

  if (
    failure &&
    isTransientUpdaterError(failure.error) &&
    retryDelay !== undefined &&
    (snapshot.autoCheck || isMovingToClink()) &&
    startupCheckTimer === undefined
  ) {
    startupCheckTimer = setTimeout(() => {
      startupCheckTimer = undefined;
      void runAutomaticCheck(retriesUsed + 1);
    }, retryDelay);
  }
}

export async function checkForAppUpdates(): Promise<AppUpdateSnapshot> {
  if (!isUpdaterEnabled()) {
    return getAppUpdateSnapshot();
  }

  // A check the user asked for replaces any retry still waiting.
  clearScheduledUpdateCheck();
  await runUpdateCheck();
  return getAppUpdateSnapshot();
}

export async function downloadAppUpdate(): Promise<AppUpdateSnapshot> {
  if (!isUpdaterEnabled()) {
    return getAppUpdateSnapshot();
  }

  const requestGeneration = downloadRequestGeneration;
  // A download that was just stopped may still be unwinding inside
  // electron-updater, which would hand a new request its cancelled promise.
  while (activeDownload?.cancellation.cancelled) {
    await activeDownload.finished;
  }

  // Switching downloads off also invalidates requests waiting for an earlier
  // cancellation. A later manual request still works with downloads disabled.
  if (
    requestGeneration !== downloadRequestGeneration ||
    activeDownload ||
    snapshot.status === "downloaded"
  ) {
    return getAppUpdateSnapshot();
  }

  const { autoUpdater, CancellationToken } = electronUpdater();
  const cancellation = new CancellationToken();
  setSnapshot({ status: "downloading", downloadPercent: 0, error: undefined });

  const finished = autoUpdater
    .downloadUpdate(cancellation)
    .then(
      () => undefined,
      (error: unknown) => {
        // A cancelled download already reset the snapshot, and
        // electron-updater removed the partial file itself.
        if (!cancellation.cancelled) {
          setSnapshot({ status: "error", error: formatUpdaterError(error) });
        }
      }
    )
    .finally(() => {
      if (activeDownload?.cancellation === cancellation) {
        activeDownload = undefined;
      }
    });
  activeDownload = { cancellation, finished };

  await finished;
  return getAppUpdateSnapshot();
}

export function setUpdaterPreferences(prefs: {
  autoCheck?: boolean;
  autoDownload?: boolean;
}): AppUpdateSnapshot {
  const next: Partial<AppUpdateSnapshot> = {};

  if (typeof prefs.autoCheck === "boolean") {
    setSetting(AUTO_CHECK_KEY, String(prefs.autoCheck));
    next.autoCheck = prefs.autoCheck;
    if (!prefs.autoCheck) {
      clearScheduledUpdateCheck();
    }
  }

  if (typeof prefs.autoDownload === "boolean") {
    setSetting(AUTO_DOWNLOAD_KEY, String(prefs.autoDownload));
    next.autoDownload = prefs.autoDownload;
    if (!prefs.autoDownload) {
      downloadRequestGeneration += 1;
    }

    // Off means off: stop a download already under way, including one the
    // user started. The update stays available to download on request.
    if (
      !prefs.autoDownload &&
      activeDownload &&
      !activeDownload.cancellation.cancelled
    ) {
      activeDownload.cancellation.cancel();
      next.status = "available";
      next.downloadPercent = undefined;
    }
  }

  setSnapshot(next);

  // Switching it on with an update already found fetches that update now,
  // as if the switch had been on when the update was found.
  if (
    prefs.autoDownload === true &&
    snapshot.status === "available" &&
    isUpdaterEnabled()
  ) {
    void downloadAppUpdate();
  }

  return getAppUpdateSnapshot();
}

/**
 * Moves this install to the C-LINK beta, then checks it at once. Since 0.1.86 there is no way back:
 * "legacy" is kept only where C-LINK doesn't ship.
 * The check reuses the normal flow: the C-LINK update found there is downloaded
 * and offered with "Restart to update".
 */
export async function setUpdateTrack(
  requested: AppUpdateTrack
): Promise<AppUpdateSnapshot> {
  void requested;
  const track: AppUpdateTrack = isClinkTrackSupported() ? "clink" : "legacy";
  setSetting(TRACK_KEY, track);

  const changed = track !== snapshot.track;
  setSnapshot({ track });

  if (!isUpdaterEnabled() || !changed) {
    return getAppUpdateSnapshot();
  }

  // An update found or downloaded on the other track no longer applies.
  downloadRequestGeneration += 1;
  if (activeDownload && !activeDownload.cancellation.cancelled) {
    activeDownload.cancellation.cancel();
  }
  setSnapshot({
    status: "idle",
    availableVersion: undefined,
    releaseNotes: undefined,
    downloadPercent: undefined,
    installMethod: undefined,
    manualInstallUrl: undefined,
    error: undefined
  });
  applyUpdateTrack(track);
  // Let a cancelled download unwind before a new one can start.
  while (activeDownload?.cancellation.cancelled) {
    await activeDownload.finished;
  }

  clearScheduledUpdateCheck();
  await runUpdateCheck();
  return getAppUpdateSnapshot();
}

/** Remembers that the one-time "CorosLink is now C-LINK" notice was seen. */
export function dismissClinkOffer(): AppUpdateSnapshot {
  setSetting(CLINK_NOTICE_SEEN_KEY, "true");
  setSnapshot({ clinkOfferAnswered: true });
  return getAppUpdateSnapshot();
}

export async function quitAndInstallUpdate(): Promise<{
  installMethod: "restart" | "manual";
}> {
  if (!isUpdaterEnabled()) {
    throw new Error("Updates are only available in the installed app.");
  }

  if (snapshot.status !== "downloaded" || !snapshot.availableVersion) {
    throw new Error(
      `Update is not ready to install yet (status: ${snapshot.status}).`
    );
  }

  if (snapshot.installMethod === "manual") {
    const url =
      snapshot.manualInstallUrl ??
      getManualInstallUrl(snapshot.availableVersion);
    await shell.openExternal(url);
    return { installMethod: "manual" };
  }

  setImmediate(() => {
    electronUpdater().autoUpdater.quitAndInstall(false, true);
  });

  return { installMethod: "restart" };
}

function formatReleaseNotes(
  releaseNotes:
    | string
    | Array<{ version?: string; note?: string | null }>
    | null
    | undefined
): string | undefined {
  if (!releaseNotes) {
    return undefined;
  }

  if (typeof releaseNotes === "string") {
    return releaseNotes;
  }

  const sections = releaseNotes.flatMap((entry) => {
    const note = entry.note?.trim();
    if (!note) {
      return [];
    }

    return entry.version
      ? [`## Version ${entry.version}\n\n${note}`]
      : [note];
  });

  return sections.length > 0 ? sections.join("\n\n") : undefined;
}
