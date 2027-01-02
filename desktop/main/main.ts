// The main process: one window showing the app from the private `clink://app` origin. The same origin answers
// the web app's /api routes here, so the screens and their server code run unchanged.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { url as inspectorUrl } from "node:inspector";
import path from "node:path";
import { app, BrowserWindow, clipboard, dialog, Menu, nativeTheme, net, Notification, powerMonitor, protocol, safeStorage, session, shell, type MenuItemConstructorOptions } from "electron";
import { readAccount, setLocalAccountServer, signInLocally } from "@/server/local/http";
import { setMapTokenSource } from "@/server/local/mapToken";
import { sampleServer } from "./sampleExit";
import { hostAI } from "@/server/ai/host";
import { setHubLogin } from "@/server/hub/login";
import { setCookieSecret } from "@/server/hub/seal";
import { setHubTrace } from "@/server/hub/trace";
import { readShared, SHARED_COLLECTION, SHARED_ID } from "@/server/hub/shared";
import { scheduled as hubScheduled, toPlanned as hubToPlanned } from "@/server/hub/calendar";
import { TrainingHub } from "@/server/hub/client";
import { hubDetail } from "@/data/training";
import { dayKey } from "@/lib/format";
import { CalendarSyncService } from "./calendar/service";
import { corosPlannedKey } from "./calendar/events";
import { ChatGPTAccount } from "./ai/chatgpt";
import { AntigravityAccount } from "./ai/antigravity";
import { ClaudeCodeAccount } from "./ai/claudeCode";
import { setProgramLog } from "./ai/cli";
import { GeminiCliAccount } from "./ai/geminiCli";
import { OpenCodeAccount } from "./ai/opencode";
import { McpHub } from "./ai/mcp";
import { checkInput, McpStore } from "./ai/mcpStore";
import { AIService } from "./ai/service";
import { AIVault, type SecretId } from "./ai/vault";
import { provider as aiProvider } from "./ai/catalog";
import { answerApi } from "./api";
import { rejectUntrustedDesktopRequest } from "./csrf";
import { CookieJar } from "./cookieJar";
import { DevMode } from "./devMode";
import { ErrorLog } from "./errorLog";
import { DOCUMENT_POLICY, hangNote, STACK_FEATURE, stackFromText, watchForHangs, windowHangLine } from "./hangWatch";
import { LocalStore } from "./localStore";
import { electronWeb } from "./media/electronWeb";
import { MediaService } from "./media/service";
import { WatchfaceStudio } from "./watchface/studio";
import { StudioAutomation } from "./watchface/automation";
import { claudeEngine, codexEngine, Watchmaker } from "./watchface/watchmaker";
import { CorosAccount } from "./watchface/corosAccount";
import { CoachHub } from "./phones/coachHub";
import { coachModels } from "./phones/coachModels";
import { PhoneSync } from "./phones/phoneSync";
import { CloudLink } from "./remote/cloud/cloudLink";
import { isAuthCallback } from "./remote/cloud/websiteAccount";
import { EnvironmentKey } from "./remote/identity";
import { runInRequest } from "./requestScope";
import { cookieSecret, keychain, keychainName, keychainSecure, setKeychainFallback } from "./secrets";
import { askedNamesFile, corosLinkKeychain } from "./coroslink/oldKeychain";
import { guardSession } from "./dataMode";
import { Updates, type Updater } from "./updates";
import { DesktopSettings, platformLabel } from "./settings";
import { CATALOG_ORIGIN } from "./watchface/community";
import { release } from "node:os";
import { USAGE_PATH, UsageCheckIn } from "./usage";
import { ReportSender } from "./reports";
import { goneNote, GpuContextLossGate, gpuSummary } from "./gpuInfo";
import { applyLanguage } from "./language";
import { t } from "@/lib/i18n";
import { FirstRun } from "./setup";
import { WatchEngine } from "./watch/engine/engine";
import { workoutsInWorker } from "./watch/engine/workoutsJob";
import { spawnBle } from "./watch/engine/transport";
import { MapsService } from "./maps/service";
import { LocalWatch } from "./watch/service";
import { ActivityScreens } from "./watch/activityScreens";
import { runSmoke } from "./smoke";
import { CorosLinkMove } from "./coroslink/move";
import { CorosLogin } from "./corosLogin";
import { CorosImport, detailInWorker } from "./activities/corosImport";
import { CorosHealth, corosMcpAccess, parseInWorker } from "./activities/corosHealth";
import { hubCorosRegion } from "./ai/corosMcp";
import { ActivityRules } from "./activities/duplicates";
import { ActivityExport } from "./activities/exporter";
import { formatInfo } from "./activities/exportFormats";
import { smokeWatchmakerEngine } from "./smokeStudioWatchmaker";
import { simulatedPacePro } from "./smokeActivityScreens";
import { answerWindow, frameOptions, windowBackground, windowIcon } from "./windowChrome";
import { opensWindowOnActivate } from "./reopen";

const ORIGIN = "clink://app";
// Set by `npm run dev`: the Vite server for the screens. Never in a shipped app: whatever it serves would be the app,
// with all of /api.
const DEV_SERVER = app.isPackaged ? undefined : process.env.CLINK_DEV_SERVER;
const RENDERER = path.join(__dirname, "..", "renderer");

protocol.registerSchemesAsPrivileged([
  { scheme: "clink", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);
// Lets the window hand over its JavaScript stack when it stops responding (hangWatch.ts), with DOCUMENT_POLICY below.
app.commandLine.appendSwitch("enable-features", STACK_FEATURE);

// Before anything reads it: the web app's server code takes its settings from process.env.
process.env.NODE_ENV = app.isPackaged ? "production" : "development";
// A separate data folder (tests, a second profile) when asked for. A development build otherwise keeps its own,
// "C-LINK Dev": it seals with a different keychain item than the shipped app, so sharing the shipped app's folder
// would leave values there that the shipped app has to ask the system for.
// Folders and secrets a development run may be handed; a shipped app takes none of them from its surroundings.
if (app.isPackaged) for (const name of ["CLINK_WATCH_PATH", "CLINK_COOKIE_SECRET", "HUB_COOKIE_SECRET"]) delete process.env[name];
// Development builds only: in a shipped app the variable would let anything that can set it swap in another folder.
if (!app.isPackaged && process.env.CLINK_USER_DATA) app.setPath("userData", process.env.CLINK_USER_DATA);
else if (!app.isPackaged) app.setPath("userData", path.join(app.getPath("appData"), "C-LINK Dev"));
// Shipped Mac builds seal with CorosLink's keychain item (secrets.ts keychainName): its name is fixed now, before
// ready. The data folder is pinned first so it stays C-LINK's; the name shown goes back to C-LINK once ready.
const KEYCHAIN = keychainName(app.isPackaged, process.platform);
const SHOWN_NAME = app.getName();
if (KEYCHAIN) {
  app.setPath("userData", app.getPath("userData"));
  app.setName(KEYCHAIN);
}
if (process.platform === "darwin") {
  // What was sealed under the other name (a development build's "C-LINK", or CorosLink's when this is one) opens once.
  // The system is asked for that name on one launch only: what it doesn't open then is treated as gone.
  setKeychainFallback(corosLinkKeychain({
    platform: "darwin", folder: "", names: [KEYCHAIN ? "C-LINK" : "CorosLink"],
    asked: askedNamesFile(path.join(app.getPath("userData"), "keychain-asked.json")),
  }));
}

// A second launch hands its links to the first (second-instance below) and stops here, before it opens a database.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let window: BrowserWindow | null = null;
// Startup has run and opened the first window: only from then on does a Dock click open one (reopen.ts).
let started = false;
/** "A phone wants to connect" notifications still showing. */
const phoneNotes = new Set<Notification>();

// Error logs (Settings → Error logs): what the main process and the screens report as errors, kept on this computer.
const errors = new ErrorLog(app.getPath("userData"));
const consoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  consoleError(...args);
  errors.add("app", args.map((a) => (a instanceof Error ? a.stack ?? a.message : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
};
// Crash reports (reports.ts) once the app is ready; until then a crash is only logged.
let reporter: ReportSender | null = null;
process.on("uncaughtExceptionMonitor", (error) => {
  errors.add("app", error.stack ?? String(error));
  reporter?.crashed(`App: ${error.message || String(error)}`.slice(0, 300));
});
// Electron's main process only warns on stderr about a promise nobody caught, so the monitor above never sees one.
process.on("unhandledRejection", (reason) => {
  let text: string;
  try { text = reason instanceof Error ? reason.stack ?? reason.message : typeof reason === "string" ? reason : JSON.stringify(reason) ?? String(reason); } catch { text = String(reason); }
  consoleError("Unhandled rejection:", reason);
  errors.add("app", `Unhandled rejection: ${text}`);
});
// The graphics, kept current via `gpu-info-update` (gpuInfo.ts) and also read once `getGPUInfo("basic")` resolves
// as a fallback in case `gpu-info-update` already fired earlier and doesn't repeat.
let gpuBasic: unknown = null;
let gpu: string | null = null;
const refreshGpu = () => {
  if (!gpuBasic) return;
  let features: Record<string, string> = {};
  try { features = app.getGPUFeatureStatus() as unknown as Record<string, string>; } catch { /* not ready yet */ }
  gpu = gpuSummary(gpuBasic, features, process.env, process.platform);
};
app.on("gpu-info-update", refreshGpu);
const gpuGate = new GpuContextLossGate();
app.on("child-process-gone", (_event, details) => {
  if (details.reason === "clean-exit" || details.reason === "killed") return;
  const note = goneNote(details, gpu);
  errors.add("app", `A ${note.replace(" process: ", " process stopped: ")}`);
  if (gpuGate.shouldReportGone(details)) reporter?.crashed(note);
});

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2",
  ".woff": "font/woff", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
};

// Scripts and styles only from the app itself; data from the app, Mapbox and the weather service.
const CSP = [
  "default-src 'self'",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'self'",
  "script-src 'self'" + (DEV_SERVER ? " 'unsafe-inline' http://localhost:5174" : ""),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://api.mapbox.com https://tile.waymarkedtrails.org https://*.tile.opentopomap.org https://tiles.openfreemap.org https://server.arcgisonline.com https://elevation-tiles-prod.s3.amazonaws.com",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self' https://api.mapbox.com https://events.mapbox.com https://api.open-meteo.com https://archive-api.open-meteo.com https://tile.waymarkedtrails.org https://*.tile.opentopomap.org https://tiles.openfreemap.org https://server.arcgisonline.com https://elevation-tiles-prod.s3.amazonaws.com" + (DEV_SERVER ? " ws://localhost:5174 http://localhost:5174" : ""),
].join("; ");

/** A file of the built screens, or index.html for any path that isn't a file (the router takes it from there). */
async function serveFile(pathname: string): Promise<Response> {
  const resolved = path.normalize(path.join(RENDERER, decodeURIComponent(pathname)));
  const inside = resolved.startsWith(RENDERER + path.sep);
  let file = path.join(RENDERER, "index.html");
  if (inside && path.extname(resolved)) {
    const info = await stat(resolved).catch(() => null);
    if (info?.isFile()) file = resolved;
  }
  const type = CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream";
  const headers: Record<string, string> = { "Content-Type": type };
  if (type.startsWith("text/html")) Object.assign(headers, { "Content-Security-Policy": CSP, "Document-Policy": DOCUMENT_POLICY });
  else headers["Cache-Control"] = "public, max-age=31536000, immutable";
  return new Response(await readFile(file), { headers });
}

/** In development the screens come from the Vite server (with hot reload); index.html gets the CSP like the build. */
async function serveFromDevServer(request: Request, pathname: string): Promise<Response> {
  const url = new URL(request.url);
  // A page of the app (/settings, /calendar…) is always index.html: asked for by path, Vite would answer with a
  // source file of the same name instead (/settings → Settings.tsx, the file system being case-insensitive).
  const isNavigation = request.headers.get("sec-fetch-dest") === "document" || (!path.extname(pathname) && (request.headers.get("accept") ?? "").includes("text/html"));
  const asked = await net.fetch(isNavigation ? `${DEV_SERVER}/` : `${DEV_SERVER}${pathname}${url.search}`, { headers: { Accept: request.headers.get("accept") ?? "*/*" } });
  const isPage = (asked.headers.get("content-type") ?? "").startsWith("text/html");
  if (!isPage) return asked;
  const headers = new Headers(asked.headers);
  headers.set("Content-Security-Policy", CSP);
  headers.set("Document-Policy", DOCUMENT_POLICY);
  return new Response(asked.body, { status: asked.status, headers });
}

function createWindow(): void {
  const icon = windowIcon(process.platform, app.isPackaged, process.resourcesPath, app.getAppPath());
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 640,
    show: false,
    backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
    // Linux: the window's own icon (package.json desktopName ties the window to clink.desktop for the dock's icon).
    ...(icon ? { icon } : {}),
    // The content runs up to the top edge: on a Mac with the window buttons inside the sidebar, elsewhere with them
    // over the page's top-right corner and no menu strip (windowChrome.ts; desktop.css makes the top strip draggable).
    ...frameOptions(process.platform, nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  window.once("ready-to-show", () => window?.show());
  const current = window;
  current.on("closed", () => { if (window === current) window = null; });
  window.webContents.on("console-message", (event) => { if (event.level === "error") errors.add("screen", event.message); });
  window.webContents.on("render-process-gone", (_event, details) => {
    errors.add("screen", `The window stopped: ${details.reason}`);
    if (details.reason !== "clean-exit" && details.reason !== "killed") reporter?.crashed(`Window: ${details.reason}`);
  });
  // Chromium calls the window unresponsive once it has left a click or key unanswered for about 15 s; what its
  // JavaScript was running then is read from it (hangWatch.ts). No stack comes when it runs no JavaScript.
  let stuckSince = 0;
  window.webContents.on("unresponsive", () => {
    if (stuckSince) return;
    stuckSince = Date.now();
    const frame = window?.webContents.mainFrame;
    const read = frame ? Promise.resolve(frame.collectJavaScriptCallStack()).catch(() => undefined) : Promise.resolve(undefined);
    void Promise.race([read, new Promise<undefined>((resolve) => setTimeout(resolve, 5_000))]).then((text) => {
      const stack = stackFromText(text);
      errors.add("screen", windowHangLine(stack));
      reporter?.crashed(hangNote("Window", stack));
    });
  });
  window.webContents.on("responsive", () => {
    if (stuckSince) errors.add("screen", `The window responded again after ${((Date.now() - stuckSince) / 1000).toFixed(1)} s.`);
    stuckSince = 0;
  });
  window.webContents.on("preload-error", (_event, preloadPath, error) => errors.add("screen", `The window's preload failed (${path.basename(preloadPath)}): ${error.stack ?? error.message}`));
  window.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    // -3 is a load that was stopped or replaced by another, not a failure.
    if (isMainFrame && code !== -3) errors.add("screen", `The window couldn't load ${url}: ${description} (${code})`);
  });
  if (process.env.CLINK_SMOKE && !app.isPackaged) {
    void runSmoke(window, ORIGIN, process.env.CLINK_SMOKE);
    return;
  }

  // Links to other sites open in the browser; the window never leaves the app.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(ORIGIN + "/")) return;
    event.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  });

  void window.loadURL(`${ORIGIN}/`);
}

/**
 * The menu bar: the usual Mac menus, a Developer Mode switch in the app menu, and with it on, a Developer menu
 * (sample data, its reset, reload and the developer tools).
 */
function buildMenu(dev: DevMode, change: (c: { devMode?: boolean; sample?: boolean; resetSample?: boolean }, reload: boolean) => Promise<void>): void {
  const state = dev.state;
  const isMac = process.platform === "darwin";
  // ⌘, opens Settings, or Coach settings from inside Coach.
  const inCoach = () => { try { return new URL(window?.webContents.getURL() ?? "").pathname.startsWith("/coach"); } catch { return false; } };
  const settingsItem: MenuItemConstructorOptions = { label: t("Settings…"), accelerator: "CmdOrCtrl+,", click: () => void window?.loadURL(`${ORIGIN}${inCoach() ? "/coach/settings" : "/settings"}`) };
  const aiItem: MenuItemConstructorOptions = { label: t("Coach Settings…"), click: () => void window?.loadURL(`${ORIGIN}/coach/settings`) };
  const updatesItem: MenuItemConstructorOptions = { label: t("Check for Updates…"), click: () => void window?.loadURL(`${ORIGIN}/settings/about?check=1`) };
  // Straight to Settings → Error logs, the message box ready: the error log and a note go to the developer (reports.ts).
  const reportItem: MenuItemConstructorOptions = { label: t("Report a Problem…"), click: () => void window?.loadURL(`${ORIGIN}/settings/logs?send`) };
  // This release's What's new sheet again (desktop/renderer/whatsNew.ts), over the page that's open.
  const whatsNewItem: MenuItemConstructorOptions = { label: t("What's New…"), click: () => {
    const at = (() => { try { return new URL(window?.webContents.getURL() ?? "").pathname; } catch { return "/"; } })();
    void window?.loadURL(`${ORIGIN}${at.startsWith("/welcome") || at === "/setup" ? "/" : at}?whats-new`);
  } };
  const devSwitch: MenuItemConstructorOptions = { label: t("Developer Mode"), type: "checkbox", checked: state.devMode, click: (item) => void change({ devMode: item.checked }, true) };
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: "appMenu" as const, submenu: [
      { role: "about" as const }, updatesItem, { type: "separator" as const }, settingsItem, aiItem, devSwitch, { type: "separator" as const },
      { role: "services" as const }, { type: "separator" as const }, { role: "hide" as const }, { role: "hideOthers" as const }, { role: "unhide" as const },
      { type: "separator" as const }, { role: "quit" as const },
    ] }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    { label: t("View"), submenu: [
      ...(state.devMode ? [{ role: "reload" as const }, { role: "forceReload" as const }, { role: "toggleDevTools" as const }, { type: "separator" as const }] : []),
      { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" },
    ] },
    ...(state.devMode ? [{ label: t("Developer"), submenu: [
      { label: t("Sample Data"), type: "checkbox" as const, checked: state.sample, accelerator: "CmdOrCtrl+Shift+S", click: (item: Electron.MenuItem) => void change({ sample: item.checked }, true) },
      { label: t("Reset Sample Data"), enabled: state.sample, click: () => void change({ resetSample: true }, true) },
      { type: "separator" as const },
      { label: t("Developer Page"), click: () => void window?.loadURL(`${ORIGIN}/developer`) },
      { label: t("Run Setup Again"), click: () => void window?.loadURL(`${ORIGIN}/setup`) },
      { label: t("Open Data Folder"), click: () => void shell.openPath(app.getPath("userData")) },
      ...(isMac ? [] : [{ type: "separator" as const }, devSwitch]),
    ] }] : []),
    { role: "windowMenu" },
    isMac ? { role: "help", submenu: [whatsNewItem, reportItem] } : { label: t("Help"), submenu: [updatesItem, settingsItem, aiItem, ...(state.devMode ? [] : [devSwitch]), { type: "separator" }, whatsNewItem, reportItem] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Reach from anywhere's sign-in comes back as coroslink://auth/callback: on macOS as open-url, elsewhere in the
// command line of a second launch (or this one's).
let cloudLink: CloudLink | null = null;
const pendingLinks: string[] = [];
const takeDeepLink = (url: string) => { if (!isAuthCallback(url)) return; if (cloudLink) cloudLink.handleDeepLink(url); else pendingLinks.push(url); };
if (app.isPackaged) app.setAsDefaultProtocolClient("coroslink");
else if (process.argv[1]) app.setAsDefaultProtocolClient("coroslink", process.execPath, [path.resolve(process.argv[1])]);
app.on("open-url", (event, url) => { event.preventDefault(); takeDeepLink(url); });
process.argv.forEach(takeDeepLink);

app.on("second-instance", (_event, argv) => {
  argv.forEach(takeDeepLink);
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});

void app.whenReady().then(async () => {
  void app.getGPUInfo("basic")
    .then((info) => { gpuBasic = info; refreshGpu(); })
    .catch(() => { /* the report goes without it */ });
  // The keychain's name is fixed by now; menus and dialogs say C-LINK.
  if (KEYCHAIN) app.setName(SHOWN_NAME);
  // What stops on quit, in the order added, behind one before-quit listener: one per part would pass Node's limit
  // of 10 and print a MaxListenersExceededWarning. One that throws doesn't keep the rest from stopping.
  const quitting: (() => void)[] = [];
  const onQuit = (stop: () => void) => { quitting.push(stop); };
  app.on("before-quit", () => {
    for (const stop of quitting) {
      try { stop(); } catch (error) { console.error("Stopping on quit:", error); }
    }
  });
  const data = app.getPath("userData");
  // From here on a main thread that stops responding is logged with what it was running; a hang the last run was
  // closed in is logged now and reported once reports can go (below).
  const hangs = watchForHangs({
    folder: data, script: path.join(__dirname, "hangWatch.cjs"),
    log: (line) => errors.add("app", line),
    report: (note, hang) => gpuGate.reportHang(hang.stack, () => reporter?.crashed(note)),
    debugging: inspectorUrl() !== undefined,
  });
  const onSuspend = () => hangs.suspend();
  const onResume = () => hangs.resume();
  powerMonitor.on("suspend", onSuspend);
  powerMonitor.on("resume", onResume);
  onQuit(() => {
    powerMonitor.off("suspend", onSuspend);
    powerMonitor.off("resume", onResume);
    hangs.stop();
    gpuGate.flushPendingHangs();
  });
  // The shipped app always seals with its own secret; a development build may be handed one. Kept in memory only
  // (never left in process.env) so no child process can inherit it.
  const devSecret = app.isPackaged ? undefined : process.env.CLINK_COOKIE_SECRET;
  delete process.env.CLINK_COOKIE_SECRET;
  delete process.env.HUB_COOKIE_SECRET;
  setCookieSecret(devSecret || (await cookieSecret(path.join(data, "secret.bin"))));
  const jar = await CookieJar.open(path.join(data, "cookies.bin"), keychain);

  // Everything stays on this computer: the app's own store answers the sync API, and the app is always signed in
  // to it. There is no C-LINK account and no C-LINK cloud.
  const store = new LocalStore(path.join(data, "clink.db"));
  // Checkpoint WAL on will-quit (safe if async stops still write) and close only on final quit.
  app.once("will-quit", () => store.checkpoint());
  app.once("quit", () => { try { store.close(); } catch { /* already closed */ } });
  // One workout, one activity: a run read from the watch and the same run from the phone become one (activities/
  // duplicates.ts), on every write and once over everything here at launch.
  const parseFit = detailInWorker(path.join(__dirname, "activityFit.cjs"));
  const activityRules = new ActivityRules(store, { parseFit, fitFolder: path.join(data, "watch", "fit"), ledger: path.join(data, "activity-merges.json"), log: (line) => errors.add("app", line) });
  store.attachRules(activityRules);
  {
    const { merged, details } = activityRules.cleanup();
    if (merged || details) errors.add("app", `Workouts: ${merged} duplicate${merged === 1 ? "" : "s"} merged, ${details} detail${details === 1 ? "" : "s"} made from FIT files`);
  }
  // The sets the watch logged, for strength workouts whose detail came without them, then the charts of recordings
  // once read with gaps, then the running dynamics, for runs whose detail came without them: parsed in the FIT worker, one pass after the other.
  // A worker that fails mid-pass leaves the pass to be made again at the next launch, not marked done.
  const parseFitOrRetry = detailInWorker(path.join(__dirname, "activityFit.cjs"), "throw");
  void activityRules.whenRepaired().then(() => activityRules.fillSets(parseFitOrRetry)).catch(() => 0)
    .then(() => activityRules.refillSplit(parseFitOrRetry)).then((n) => { if (n) errors.add("app", `Workouts: charts of ${n} activit${n === 1 ? "y" : "ies"} made again from FIT files`); }).catch(() => undefined)
    .then(() => activityRules.fillDynamics(parseFitOrRetry))
    .then((runs) => { if (runs) errors.add("app", `Workouts: running dynamics added to ${runs} run${runs === 1 ? "" : "s"} from FIT files`); })
    .catch(() => { /* asked again at the next launch */ });
  // Developer mode, and with it sample data in a store of its own (devMode.ts). `npm run dev:sample` starts in it.
  const dev = new DevMode(data, store, { devMode: !app.isPackaged, sample: false });
  if (process.env.CLINK_SAMPLE) dev.set({ devMode: true, sample: true });
  // Signed in to whichever store the app reads now (the real one, or the sample athlete's).
  const ensureSignedIn = () => runInRequest({ jar, path: "/", headers: new Headers() }, async () => {
    const { store: current, viewer } = dev.current;
    // On the sample athlete, signing in to COROS is the athlete's own: saved with their data, and sample view goes.
    setLocalAccountServer(current === store ? current : sampleServer(current, store, () => setImmediate(() => void changeDev({ sample: false }, true))));
    if ((await readAccount())?.viewer.id !== viewer.id) await signInLocally(current.token, viewer);
  });
  await ensureSignedIn();

  /** A developer setting changed (from the menu or the page): the app reads the right store, and the window starts over. */
  const changeDev = async (change: Parameters<DevMode["set"]>[0] & { resetSample?: boolean }, reload: boolean) => {
    const { resetSample, ...settings } = change;
    dev.set(settings);
    if (resetSample) dev.resetSample();
    await ensureSignedIn();
    buildMenu(dev, changeDev);
    if (reload) window?.webContents.reload();
  };
  buildMenu(dev, changeDev);

  // Who answers Coach, the notes, meal estimates and titles: the athlete's pick on the AI page (ai/service.ts).
  const vault = new AIVault(data, keychain);
  // An AI program that can't start, or doesn't answer, says so in Error logs.
  setProgramLog((line) => errors.add("app", line));
  const antigravity = new AntigravityAccount(
    data,
    { openExternal: (url) => void shell.openExternal(url), log: (line) => errors.add("app", line) },
    () => vault.current.programs.antigravity ?? null,
  );
  // Coach's Claude Code row; Watchmaker asks it too (where the program is, whether it is signed in).
  const claudeCode = new ClaudeCodeAccount(data, () => vault.current.programs["claude-code"] ?? null);
  const ai = new AIService(vault, {
    chatgpt: new ChatGPTAccount({
      load: () => vault.secret("chatgpt"),
      save: (value) => vault.setSecret("chatgpt", value),
      // Its own window and an in-memory session each time, so the account picker always shows.
      openSignIn: (url, state, onClosed) => {
        const signIn = new BrowserWindow({ width: 520, height: 720, title: t("Sign in with ChatGPT"), parent: window ?? undefined, webPreferences: { partition: `chatgpt-signin-${state}`, sandbox: true, contextIsolation: true, nodeIntegration: false } });
        signIn.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        signIn.on("closed", onClosed);
        void signIn.loadURL(url);
        return () => { signIn.removeListener("closed", onClosed); if (!signIn.isDestroyed()) signIn.close(); };
      },
    }),
    "claude-code": claudeCode,
    "gemini-cli": new GeminiCliAccount(data, () => vault.current.programs["gemini-cli"] ?? null),
    opencode: new OpenCodeAccount(data, () => vault.current.programs.opencode ?? null),
    antigravity,
  });
  // The athlete's own MCP servers: their tools, once turned on, go to Coach next to its own (ai/mcp.ts).
  const mcpStore = new McpStore(data, vault);
  const mcp = new McpHub(mcpStore, { openExternal: (url) => void shell.openExternal(url), log: (line) => errors.add("app", line) });
  ai.extraTools = () => mcp.coachTools();
  // The athlete's MCP servers close; Antigravity, kept running between answers, is ended (its programs would outlive
  // C-LINK on Windows).
  onQuit(() => { void mcp.closeAll(); antigravity.stopNow(); });
  app.on("will-quit", () => mcp.stopNow());
  hostAI.current = ai;

  // Coach for the paired phones: the same conversations and the same Coach route as the Coach page (phones/coachHub.ts).
  const coachHub = new CoachHub({
    items: () => store,
    ask: async (apiPath, body, signal) => {
      await ensureSignedIn();
      return answerApi(new Request(`clink://app${apiPath}`, {
        method: "POST", signal, body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", Accept: "application/x-ndjson", "X-Clink-Hub": "1" },
      }), jar);
    },
    provider: async () => vault.current.picked ?? "",
    seqFile: path.join(data, "coach-event-numbers.json"),
  });
  onQuit(() => coachHub.stop());

  // Phones sync straight to this store and use Coach, on the local network (pairing by QR code, on the Connections
  // page).
  const phones = new PhoneSync(path.join(data, "phones.db"), store, app.getVersion(), { coach: { hub: coachHub, models: coachModels(ai) } });
  // Pairing a phone means the athlete wants their own data: the sample athlete ("Just look around") goes, and the
  // window starts over on the store the phone syncs to.
  phones.onPaired(() => { if (dev.state.sample) setImmediate(() => void changeDev({ sample: false }, true)); });
  // Reach from anywhere (remote/): off until the athlete turns it on, on the Connections page.
  const environmentKey = await EnvironmentKey.load(path.join(data, "remote"), keychain).catch((error: unknown) => { errors.add("app", `Reach from anywhere: this computer's key couldn't be read (${error instanceof Error ? error.message : "unknown"})`); return null; });
  if (environmentKey) {
    cloudLink = new CloudLink({
      dir: path.join(data, "remote"), sealer: keychain, key: environmentKey, environmentId: phones.sessions.environmentId, label: phones.name,
      platform: process.platform, port: () => phones.port, isPackaged: app.isPackaged, openExternal: (url) => shell.openExternal(url),
      cloudflaredDir: path.join(data, "cloudflared"),
    });
    phones.connectCloud(cloudLink, environmentKey);
    // A phone this computer doesn't know asking through the relay: the athlete answers on the Connections page.
    phones.onRequest(() => {
      const show = () => {
        if (!window) return;
        if (window.isMinimized()) window.restore();
        window.focus();
        // Already there: the page finds the request by itself, and a reload would drop what's on screen.
        let at = "";
        try { at = new URL(window.webContents.getURL()).pathname; } catch { /* nothing loaded yet */ }
        if (at !== "/connect") void window.loadURL(`${ORIGIN}/connect`);
      };
      if (Notification.isSupported()) {
        const note = new Notification({ title: t("A phone wants to connect"), body: t("A phone signed in to your coroslink.com account is asking to reach this computer. Allow it on the Connections page if it's yours.") });
        // Held until it's clicked or goes away: one nothing refers to can be collected, and then its click does nothing.
        phoneNotes.add(note);
        note.on("click", () => { phoneNotes.delete(note); show(); });
        note.on("close", () => phoneNotes.delete(note));
        note.show();
      }
      if (window && !window.isFocused()) {
        const flashing = window;
        flashing.flashFrame(true);
        flashing.once("focus", () => flashing.flashFrame(false));
      }
      app.dock?.bounce("informational");
    });
    pendingLinks.splice(0).forEach((url) => cloudLink!.handleDeepLink(url));
  }
  void phones.startIfPaired().then(() => cloudLink?.start()).catch((error: unknown) => errors.add("app", `Reach from anywhere couldn't start: ${error instanceof Error ? error.message : "unknown"}`));
  onQuit(() => { void cloudLink?.stop(); void phones.stop(); });

  // First-run setup (setup.ts): shown at launch until done; an install that already has data isn't asked.
  const firstRun = new FirstRun(data, {
    store: () => dev.current.store,
    realStore: () => store,
    // Running from source, the login item would be Electron itself: only a built app is put there.
    loginItem: app.isPackaged && process.platform !== "linux"
      ? { get: () => app.getLoginItemSettings().openAtLogin, set: (on) => app.setLoginItemSettings({ openAtLogin: on }) }
      : null,
    existingInstall: store.size > 0 || phones.sessions.list().length > 0,
    showOnLaunch: !process.env.CLINK_SMOKE,
    log: (line) => errors.add("app", line),
  });
  firstRun.startBackups();
  onQuit(() => firstRun.stop());

  // Usage counts and error reports go to the Faces server: packaged builds only, unless a development build is pointed
  // at a test server (CLINK_TELEMETRY_ORIGIN); never in smoke runs.
  const telemetryOrigin = process.env.CLINK_SMOKE ? null : app.isPackaged ? CATALOG_ORIGIN : process.env.CLINK_TELEMETRY_ORIGIN || null;
  const usage = new UsageCheckIn(data, {
    version: app.getVersion(), platform: process.platform, arch: process.arch, endpoint: telemetryOrigin ? `${telemetryOrigin}${USAGE_PATH}` : undefined,
    allowed: () => !!telemetryOrigin && settings.usageAllowed,
  });
  const system = platformLabel(process.platform, process.arch, release());
  reporter = new ReportSender(data, {
    version: app.getVersion(), platform: process.platform, arch: process.arch, system: system, electron: process.versions.electron,
    origin: telemetryOrigin, log: (hours) => errors.report(hours, `C-LINK ${app.getVersion()} · ${system} · Electron ${process.versions.electron}`),
    installId: () => usage.installId(), crashesAllowed: () => settings.crashesAllowed,
  });
  const reports: ReportSender = reporter;

  // The Settings page's own state: data mode, backups, storage, logs (settings.ts).
  const settings = new DesktopSettings(data, errors, {
    version: app.getVersion(),
    store: () => store,
    saveDialog: async (name) => {
      const options = { defaultPath: path.join(app.getPath("documents"), name), filters: [{ name: t("C-LINK backup"), extensions: ["clinkbackup"] }] };
      const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
      return picked.canceled ? null : picked.filePath ?? null;
    },
    openDialog: async () => {
      const options = { properties: ["openFile" as const], filters: [{ name: t("C-LINK backup"), extensions: ["clinkbackup"] }] };
      const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      return picked.canceled ? null : picked.filePaths[0] ?? null;
    },
    reveal: (target) => shell.showItemInFolder(target),
    restored: () => { void ensureSignedIn().then(() => window?.webContents.reload()); },
    confirm: async (message, detail, button) => {
      const options = { type: "question" as const, message, detail, buttons: [button, t("Cancel")], defaultId: 1, cancelId: 1 };
      return (window ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)).response === 0;
    },
    lastPhoneSync: () => phones.sessions.list().map((p) => p.lastUsedAt).sort().at(-1) ?? null,
    modeChanged: (mode) => { if (mode === "connected") { watch.leftLocalMode(); usage.start(); } else watch.enteredLocalMode(); },
    languageChanged: (lang) => { applyLanguage(lang); buildMenu(dev, changeDev); },
    usageChanged: (on) => { if (on) usage.start(); else usage.forget(); },
    sendReport: (input) => reports.send(input),
  }, { replayIntro: !app.isPackaged && !!process.env.CLINK_INTRO, skipIntro: !app.isPackaged && !!process.env.CLINK_SMOKE });
  usage.start();
  // Settings exist by now, so the report knows whether crash reports are on.
  if (hangs.closedStuck) reports.crashed(hangNote("App", hangs.closedStuck.stack));
  void reports.flush();
  // The menu in the language the page spoke last time, until the page says otherwise.
  applyLanguage(settings.language);
  buildMenu(dev, changeDev);
  // Local mode's watch over Bluetooth (watch/service.ts): the TypeScript watch engine over clink-ble (watch/engine,
  // docs/watch-engine.md), every platform.
  const bleBinary = app.isPackaged ? path.join(process.resourcesPath, process.platform === "win32" ? "clink-ble.exe" : "clink-ble")
    : path.join(app.getAppPath(), "native/ble/target/release", process.platform === "win32" ? "clink-ble.exe" : "clink-ble");
  const watch = new LocalWatch(data, {
    store: () => store,
    sealer: keychain,
    secure: keychainSecure,
    localMode: () => settings.guard.localOnly(),
    engine: existsSync(bleBinary) ? (onEvent, onLog) => new WatchEngine(spawnBle(bleBinary), onEvent, onLog, workoutsInWorker(path.join(__dirname, "watchWorkouts.cjs"))) : null,
    log: (line) => errors.add("app", line),
    // The watch asks this when it's plugged into a computer, as the COROS app's "Connect device to computer" does.
    usbAccess: async (signal) => {
      // Allow sits where each platform puts the affirmative button; Return means Don't Allow, as the watch may be on a
      // computer the athlete doesn't trust.
      const options = {
        type: "question" as const, buttons: [t("Allow"), t("Don't Allow")], defaultId: 1, cancelId: 1, noLink: true, signal,
        message: t("Let your watch share its files over USB?"),
        detail: t("Your watch is plugged into a computer. Allow only if you trust that computer."),
      };
      const owner = window && !window.isDestroyed() && window.isVisible() ? window : null;
      // The watch waits on this answer, so it shouldn't sit unseen behind other windows.
      if (owner?.isMinimized()) owner.restore();
      if (process.platform === "darwin") app.dock?.bounce("informational"); else owner?.flashFrame(true);
      try {
        return (owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options)).response === 0;
      } finally {
        if (owner && !owner.isDestroyed()) owner.flashFrame(false);
      }
    },
    keyFiles: {
      save: async (name) => {
        const options = { title: t("Back up watch key"), defaultPath: path.join(app.getPath("documents"), name), filters: [{ name: t("Watch key backup"), extensions: ["coroswatchkey"] }] };
        const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
        return picked.canceled ? null : picked.filePath ?? null;
      },
      open: async () => {
        const options = { title: t("Restore watch key"), properties: ["openFile" as const], filters: [{ name: t("Watch key backup"), extensions: ["coroswatchkey"] }] };
        const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
        return picked.canceled ? null : picked.filePaths[0] ?? null;
      },
    },
  });
  onQuit(() => watch.stop());
  // The COROS login Training Hub signs in again with when COROS ends the session, as CorosLink did ("Remember this
  // account" on Connections, or CorosLink's saved login brought over by the move): sealed with the keychain (corosLogin.ts).
  const corosLogin = new CorosLogin(path.join(data, "coros-login.bin"), { sealer: keychain, secure: keychainSecure, store: () => store, log: (line) => errors.add("app", line) });
  setHubLogin(corosLogin);
  // Each COROS sign-in step and what COROS answered, in Diagnostics (hub/trace.ts): never the email, password or code.
  setHubTrace((line) => errors.add("app", line));
  // Activities from the COROS account, for someone with the COROS app and no phone paired here: Connected mode only,
  // signed in to COROS on Connections (activities/corosImport.ts).
  const corosImport = new CorosImport({
    store: () => store,
    renew: (deadToken) => corosLogin.renew(deadToken),
    localMode: () => settings.guard.localOnly(),
    fitFolder: path.join(data, "watch", "fit"),
    stateFile: path.join(data, "coros-import.json"),
    detail: detailInWorker(path.join(__dirname, "activityFit.cjs")),
    log: (line) => errors.add("app", line),
  });
  corosImport.start();
  onQuit(() => corosImport.stop());
  // Activities as FIT, GPX, TCX, KML or CSV, one through a save dialog or many into a folder (activities/exporter.ts).
  const activityExport = new ActivityExport({
    store: () => store,
    fitFolder: path.join(data, "watch", "fit"),
    originalFile: (id, sportCode, fileType) => corosImport.originalFile(id, sportCode, fileType),
    canAskCoros: () => corosImport.canAsk(),
    saveDialog: async (suggested, format) => {
      const info = formatInfo(format);
      const options = { title: t("Export activity"), defaultPath: path.join(app.getPath("downloads"), suggested), filters: [{ name: t("{format} file", { format: info.label }), extensions: [info.extension] }] };
      const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
      return picked.canceled ? null : picked.filePath ?? null;
    },
    folderDialog: async () => {
      const options = { title: t("Export activities to a folder"), buttonLabel: t("Export here"), properties: ["openDirectory" as const, "createDirectory" as const] };
      const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      return picked.canceled ? null : picked.filePaths[0] ?? null;
    },
    reveal: (target) => shell.showItemInFolder(target),
    workerScript: path.join(__dirname, "activityExport.cjs"),
    log: (line) => errors.add("app", line),
  });
  onQuit(() => activityExport.stop());
  // Apple Calendar (iCloud CalDAV), Google Calendar (OAuth 2.0) and .ics export (calendar/service.ts).
  const calendarHub = new TrainingHub();
  const calendarSync = new CalendarSyncService(data, {
    store: () => store,
    sealer: keychain,
    openExternal: (url) => shell.openExternal(url),
    saveDialog: async (suggested) => {
      const options = {
        title: t("Export calendar"),
        defaultPath: path.join(app.getPath("downloads"), suggested),
        filters: [{ name: t("iCalendar file"), extensions: ["ics"] }],
      };
      const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
      return picked.canceled ? null : picked.filePath ?? null;
    },
    reveal: (target) => shell.showItemInFolder(target),
    corosPlanned: async (lookbackDays) => {
      if (settings.guard.localOnly()) return [];
      const shared = readShared(store.get(SHARED_COLLECTION, SHARED_ID));
      if (!shared) return [];
      const now = new Date();
      const back = lookbackDays > 0 ? lookbackDays : 365;
      const at = (offset: number) => dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
      const { workouts } = await hubScheduled(calendarHub, shared.session, at(-back), at(120));
      const seenKeys = new Map<string, number>();
      return workouts.map((entry) => {
        const p = hubToPlanned(entry);
        return {
          key: corosPlannedKey({ day: p.day, planId: entry.planId, idInPlan: p.idInPlan, planProgramId: entry.planProgramId, name: p.name, sportCode: entry.sportCode }, seenKeys),
          date: p.day,
          name: p.name,
          sport: p.sport ?? undefined,
          detail: hubDetail(p.totals),
          load: p.load ?? undefined,
        };
      });
    },
    log: (line) => errors.add("app", line),
  });
  const unwatchCalendar = store.onWrite((changed) => calendarSync.notifyStoreChanged(changed));
  onQuit(() => { unwatchCalendar(); calendarSync.stop(); });
  // Sleep and daily health from COROS's own MCP server, for someone with the COROS app and no phone paired here:
  // Connected mode only, with COROS MCP added and signed in (activities/corosHealth.ts).
  const corosHealth = new CorosHealth({
    store: () => store,
    localMode: () => settings.guard.localOnly(),
    // The account's region from its Training Hub session, so the COROS server that holds it is the one read.
    mcp: corosMcpAccess(mcpStore, mcp, () => hubCorosRegion(readShared(store.get(SHARED_COLLECTION, SHARED_ID))?.session.baseURL)),
    stateFile: path.join(data, "coros-health.json"),
    parse: parseInWorker(path.join(__dirname, "corosHealth.cjs")),
    log: (line) => errors.add("app", line),
  });
  corosHealth.start();
  onQuit(() => corosHealth.stop());
  // C-LINK's own updates from the CorosLink release feed (updates.ts); packaged builds only.
  const updater = app.isPackaged ? ((await import("electron-updater")).autoUpdater as unknown as Updater) : null;
  const updates = new Updates(data, app.getVersion(), updater, (line) => errors.add("app", line));
  updates.start();
  // Developer → Activity screens: a PACE Pro activity's data pages over the same watch link (watch/activityScreens.ts).
  const activityScreens = new ActivityScreens({
    // Development builds in developer mode only, as in CorosLink (refused in packaged builds).
    enabled: () => !app.isPackaged && dev.state.devMode, link: () => watch.activityLink(), exchange: (op, payload) => watch.activityExchange(op, payload),
    folder: path.join(data, "activity-screens"),
    // Its smoke uses a simulated PACE Pro, never a real watch.
    ...(process.env.CLINK_SMOKE_ACTIVITY_SCREENS && !app.isPackaged ? simulatedPacePro() : {}),
  });
  // Media: the music library on this computer and the watch as a USB drive (media/service.ts).
  const media = new MediaService(data, undefined, (line) => errors.add("app", line), {
    web: electronWeb(() => window, (line) => errors.add("app", line)), sealer: keychain, appPath: app.getAppPath(), reveal: (file) => shell.showItemInFolder(file),
    chooseFiles: async (extensions) => {
      const options = { title: t("Choose an audiobook"), buttonLabel: t("Choose"), properties: ["openFile" as const, "multiSelections" as const], filters: [{ name: t("Audiobooks"), extensions: [...extensions] }] };
      const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      return picked.canceled ? null : picked.filePaths;
    },
  });
  // Maps: Route Studio, Map areas and COROS Maps (maps/service.ts), with the Bluetooth watch and the USB drive.
  const maps = new MapsService({ data, sealer: keychain, watch: () => watch, drive: media.drive, log: (line) => errors.add("app", line) });
  onQuit(() => maps.routes.stopShare());
  // The activity map's Mapbox token, when the athlete saved one (maps/mapbox.ts, src/app/api/map/token).
  setMapTokenSource(() => maps.mapbox.token());
  // Studio: watch faces on COROS's templates, kept on this computer and built into BINs (watchface/studio.ts).
  // Its COROS account (official faces, saved faces) keeps its session sealed with the keychain (watchface/corosAccount.ts).
  const studio = new WatchfaceStudio(data, {
    watch,
    log: (line) => errors.add("app", line),
    appVersion: app.getVersion(),
    account: new CorosAccount(path.join(data, "studio"), { sealer: keychain, secure: keychainSecure }),
    pickFolder: async () => {
      const options = { properties: ["openDirectory" as const, "createDirectory" as const], buttonLabel: t("Save here") };
      const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      return picked.canceled ? null : picked.filePaths[0] ?? null;
    },
  });
  void studio.community.cleanup();
  // Moved from CorosLink before Training Hub kept a login: CorosLink's saved one is in Studio's account. Taken up when
  // it is the account Training Hub is signed in with.
  void (async () => {
    const saved = await studio.account?.savedLogin();
    const signedIn = readShared(store.get(SHARED_COLLECTION, SHARED_ID))?.email;
    if (saved && signedIn && saved.account.trim().toLowerCase() === signedIn.trim().toLowerCase()) await corosLogin.adopt(saved.account, saved.pwdHash);
  })().catch(() => { /* signs in again only after the next sign-in on Connections */ });
  // Bringing CorosLink's data over (coroslink/move.ts), offered by the first-run intro. CorosLink's folder is only read.
  // CLINK_COROSLINK_DIR (development) points it at a copy of CorosLink's folder instead of finding one.
  const corosLinkApps = process.platform === "darwin" ? ["/Applications", path.join(app.getPath("home"), "Applications")]
    : process.platform === "win32" ? [process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs"), process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter((f): f is string => !!f)
    : [];
  const move = new CorosLinkMove({
    data,
    appData: app.getPath("appData"),
    appFolders: corosLinkApps,
    // Cleaning CorosLink up (coroslink/cleanup.ts): to the Trash only. electron-updater's cache root is %LOCALAPPDATA%,
    // ~/Library/Caches or ~/.cache. A development build would find the developer's own CorosLink, so it cleans up only
    // with CLINK_COROSLINK_CLEANUP=1 beside CLINK_COROSLINK_DIR, and then only inside that folder's parent: the app
    // from <parent>/Applications, the update cache from <parent>/Caches.
    ...(app.isPackaged ? {
      cleanup: {
        platform: process.platform,
        appFolders: corosLinkApps,
        self: process.execPath,
        cacheRoot: process.platform === "win32" ? process.env.LOCALAPPDATA ?? null
          : process.platform === "darwin" ? path.join(app.getPath("home"), "Library", "Caches")
          : process.env.XDG_CACHE_HOME || path.join(app.getPath("home"), ".cache"),
        trash: (target: string) => shell.trashItem(target),
        uninstall: async (exe: string) => { const failed = await shell.openPath(exe); if (failed) throw new Error(failed); },
      },
    } : process.env.CLINK_COROSLINK_DIR && process.env.CLINK_COROSLINK_CLEANUP === "1" ? {
      cleanup: {
        platform: process.platform,
        appFolders: [path.join(path.dirname(path.resolve(process.env.CLINK_COROSLINK_DIR)), "Applications")],
        self: process.execPath,
        cacheRoot: path.join(path.dirname(path.resolve(process.env.CLINK_COROSLINK_DIR)), "Caches"),
        trash: (target: string) => shell.trashItem(target),
      },
    } : {}),
    only: app.isPackaged ? null : process.env.CLINK_COROSLINK_DIR ?? null,
    store: () => store,
    saveRoute: (route) => maps.routes.save(route),
    ai: {
      current: () => vault.current,
      // Only C-LINK's own providers and their ids (ai/catalog.ts).
      choose: ({ picked, models = {}, efforts = {}, localUrl }) => {
        const known = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).filter(([id]) => aiProvider(id)));
        vault.choose({ ...(picked && aiProvider(picked) ? { picked: aiProvider(picked)!.id } : {}), models: known(models), efforts: known(efforts), ...(localUrl ? { localUrl } : {}) });
      },
      hasSecret: (id) => vault.hasSecret(id as SecretId),
      setSecret: (id, value) => vault.setSecret(id as SecretId, value),
    },
    // Shipped Mac builds open CorosLink's values with their own safeStorage (same item, no prompt) and never ask for
    // the development "coroslink" item; development builds ask the system for both names.
    keychain: (folder) => corosLinkKeychain({
      platform: process.platform, folder,
      ...(KEYCHAIN ? { own: async (d: Buffer) => (await safeStorage.decryptStringAsync(d)).result, names: [] } : app.isPackaged ? { names: ["CorosLink"] } : {}),
    }),
    watch,
    localMode: { on: () => settings.guard.localOnly(), enter: () => settings.enterLocalMode() },
    studioAccount: studio.account,
    corosLogin,
    adoptOrsKey: (key) => maps.routes.adoptOrsKey(key),
    adoptCartoKey: (key) => maps.carto.adoptKey(key),
    mcp: {
      urls: () => mcpStore.list().flatMap((s) => (s.url ? [s.url] : [])),
      add: async (input) => (await mcpStore.add(checkInput(input))).id,
      setOAuth: (id, oauth) => mcpStore.setOAuth(id, oauth as Parameters<McpStore["setOAuth"]>[1]),
    },
    media: {
      // Library.add moves the file in, so it gets a copy; CorosLink's own file stays.
      addTrack: async (file, name, origin) => {
        if (media.library.byOrigin(origin)) return false;
        const temp = path.join(data, "media", "incoming", `coroslink-${randomUUID()}.mp3`);
        await mkdir(path.dirname(temp), { recursive: true });
        await copyFile(file, temp);
        try { await media.library.add(temp, name, { origin }); return true; } catch { return false; }
      },
      setting: (key) => media.services.vault.setting(key),
      setSetting: (key, value) => media.services.vault.setSetting(key, value),
    },
    paceMs: app.isPackaged ? 0 : Number(process.env.CLINK_MOVE_PACE_MS ?? 0) || 0,
    log: (line) => errors.add("app", line),
  });
  onQuit(() => studio.phone.stop());
  // The broker to the open editor (MCP server, Watchmaker) and the opt-in watch-face MCP server (watchface/automation).
  const automation = new StudioAutomation(studio.root, {
    sealer: keychain,
    projects: async () => (await studio.list()).map((p) => ({ id: p.projectId, name: p.name, watch: p.firmwareType, updatedAt: p.updatedAt })),
    copy: (text) => clipboard.writeText(text),
  });
  void automation.start();
  // Watchmaker, Studio's AI designer: the athlete's own Codex CLI with its own harness, or their Claude Code with
  // Watchmaker's tools only, driving the open face through the same broker. The smoke runs neither; a scripted
  // engine stands in (development builds only).
  const watchmaker = new Watchmaker({
    broker: automation.broker, assets: automation.assets, projectsDir: path.join(studio.root, "projects"),
    engine: process.env.CLINK_SMOKE_STUDIO_WATCHMAKER && !app.isPackaged ? smokeWatchmakerEngine() : [codexEngine(automation.assets), claudeEngine(automation.assets, claudeCode)],
  });
  onQuit(() => void automation.stop());
  // Local-Only Mode holds for Chromium's own requests too, not only the server code's fetch (dataMode.ts).
  guardSession(session.defaultSession, settings.guard.localOnly, settings.guard.blocked);
  lockDevices(session.defaultSession, false);
  app.on("session-created", (made) => {
    guardSession(made, settings.guard.localOnly, settings.guard.blocked);
    lockDevices(made, true);
  });

  protocol.handle("clink", async (request) => {
    const { pathname, host } = new URL(request.url);
    if (host !== "app") return new Response("Not found", { status: 404 });
    if (pathname.startsWith("/api/desktop/")) {
      const blocked = rejectUntrustedDesktopRequest(request);
      if (blocked) return blocked;
    }
    if (pathname.startsWith("/api/desktop/window/")) return answerWindow(request, window);
    if (pathname.startsWith("/api/desktop/phones") && phones) return phones.answer(request);
    if (pathname === "/api/desktop/coros-import") return corosImport.answer(request);
    if (pathname === "/api/desktop/activity-export" || pathname.startsWith("/api/desktop/activity-export/")) return activityExport.answer(request);
    if (pathname === "/api/desktop/calendar-sync" || pathname.startsWith("/api/desktop/calendar-sync/")) return calendarSync.answer(request);
    if (pathname === "/api/desktop/settings" || pathname.startsWith("/api/desktop/settings/")) return settings.answer(request);
    if (pathname === "/api/desktop/updates" || pathname.startsWith("/api/desktop/updates/")) return updates.answer(request);
    if (pathname === "/api/desktop/setup") return firstRun.answer(request);
    if (pathname === "/api/desktop/watch" || pathname.startsWith("/api/desktop/watch/")) return watch.answer(request);
    if (pathname === "/api/desktop/ai" || pathname.startsWith("/api/desktop/ai/")) return ai.answer(request);
    if (pathname === "/api/desktop/mcp" || pathname.startsWith("/api/desktop/mcp/")) return mcp.answer(request);
    if (pathname === "/api/desktop/coros-health") return corosHealth.answer(request);
    if (pathname === "/api/desktop/media" || pathname.startsWith("/api/desktop/media/")) return media.answer(request);
    if (pathname.startsWith("/api/desktop/studio/watchmaker")) return (await watchmaker.answer(request)) ?? new Response("Not found", { status: 404 });
    if (pathname.startsWith("/api/desktop/studio/automation")) return (await automation.answer(request)) ?? new Response("Not found", { status: 404 });
    if (pathname === "/api/desktop/studio" || pathname.startsWith("/api/desktop/studio/")) return studio.answer(request);
    if (pathname === "/api/desktop/maps" || pathname.startsWith("/api/desktop/maps/")) return maps.answer(request);
    if (pathname === "/api/desktop/move" || pathname.startsWith("/api/desktop/move/")) return move.answer(request);
    if (pathname.startsWith("/api/desktop/developer/activity-screens")) return activityScreens.answer(request);
    if (pathname === "/api/desktop/developer" && dev) {
      if (request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const pick = (k: string) => (typeof body[k] === "boolean" ? { [k]: body[k] as boolean } : {});
        await changeDev({ ...pick("devMode"), ...pick("sample"), ...pick("resetSample") }, false);
      }
      return Response.json(dev.state, { headers: { "Cache-Control": "no-store" } });
    }
    if (pathname.startsWith("/api/")) {
      await ensureSignedIn();
      return answerApi(request, jar);
    }
    return DEV_SERVER ? serveFromDevServer(request, pathname) : serveFile(pathname);
  });

  // The only browser permissions: writing to the clipboard, and listing this computer's fonts for Studio's font picker.
  const allowed = new Set(["clipboard-sanitized-write", "local-fonts"]);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));

  started = true;
  createWindow();
});

/**
 * No web page in the app gets this computer's devices (Bluetooth, USB, HID, serial: the watch is reached by the
 * native helper), and the sign-in and music sessions get no browser permissions at all. The app's window has its
 * own short list (above).
 */
function lockDevices(ses: Electron.Session, denyAll: boolean): void {
  if (denyAll) {
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
  }
  ses.setDevicePermissionHandler(() => false);
  ses.on("select-hid-device", (event, _details, callback) => { event.preventDefault(); callback(); });
  ses.on("select-serial-port", (event, _ports, _contents, callback) => { event.preventDefault(); callback(""); });
  ses.on("select-usb-device", (event, _details, callback) => { event.preventDefault(); callback(); });
}
app.on("web-contents-created", (_event, contents) => {
  contents.on("select-bluetooth-device", (event, _devices, callback) => { event.preventDefault(); callback(""); });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (opensWindowOnActivate(started, BrowserWindow.getAllWindows().length)) createWindow();
});
