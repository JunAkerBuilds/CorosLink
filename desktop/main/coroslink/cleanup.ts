// Cleaning up what CorosLink left on this computer once C-LINK has it: its data folder and the installed app.
//
// Offered two ways (move.ts): straight after the move from CorosLink in the intro, it runs on its own; for someone
// already using C-LINK when CorosLink's data is found, the app asks first (parts/CorosLinkCleanup.tsx).
//
// Three things: the data folder, the installed app, and electron-updater's download cache (`coroslink-updater`: on
// Windows %LOCALAPPDATA%\coroslink-updater with a ~300 MB installer.exe, on a Mac ~/Library/Caches/coroslink-updater).
// C-LINK's own cache is `clink-desktop-updater` (package.json updaterCacheDirName), so it's never this one.
//
// Nothing is deleted for good: the folders and CorosLink.app go to the Trash (Recycle Bin), so they can be put back.
// On Windows the app is removed by its own uninstaller, which the athlete sees. Never touched: C-LINK's own folder
// (when the switch shared CorosLink's folder), C-LINK's own app (an update in place can leave C-LINK in
// CorosLink.app), and anything while CorosLink is still open.
import { closeSync, existsSync, openSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import path from "node:path";
import type { FoundCorosLink } from "./detect";

export interface CleanupHost {
  platform: NodeJS.Platform;
  /** Folders holding CorosLink.app (Mac) or the CorosLink install folder (Windows). */
  appFolders: string[];
  /** C-LINK's own running executable, so its own app is never taken for CorosLink's. */
  self: string;
  /** Where electron-updater keeps its caches: %LOCALAPPDATA%, ~/Library/Caches, ~/.cache. */
  cacheRoot?: string | null;
  /** Moves a file or folder to the Trash (Electron's shell.trashItem). */
  trash: (target: string) => Promise<void>;
  /** Starts an uninstaller the athlete sees (Windows). */
  uninstall?: (exe: string) => Promise<void>;
}

/** What there is to clean up. */
export interface CleanupPlan {
  /** CorosLink's data folder, unless it is C-LINK's own. */
  data: string | null;
  /** CorosLink.app (Mac) or the install folder (Windows), unless it is C-LINK itself. */
  app: string | null;
  /** CorosLink's update download cache. */
  cache: string | null;
}

/** CorosLink's electron-updater cache folder name. */
export const COROSLINK_UPDATER_CACHE = "coroslink-updater";
type Part = "data" | "app" | "cache";

export interface CleanupResult {
  /** What went to the Trash or was handed to the uninstaller. */
  removed: Part[];
  /** Why nothing was done, when that's the answer. */
  blocked?: "running";
  failed: Part[];
}

const real = (p: string) => { try { return realpathSync(p); } catch { return path.resolve(p); } };
const within = (child: string, parent: string) => { const rel = path.relative(parent, child); return !rel.startsWith("..") && !path.isAbsolute(rel); };
/** Whether `child` is in `parent`, through links or not (/var is /private/var on a Mac). */
const inside = (child: string, parent: string) =>
  [path.resolve(child), real(child)].some((c) => [path.resolve(parent), real(parent)].some((p) => within(c, p)));

/** The name a Mac app gives itself (CFBundleName, else CFBundleExecutable). */
function bundleName(app: string): string | null {
  try {
    const plist = readFileSync(path.join(app, "Contents", "Info.plist"), "utf8");
    for (const key of ["CFBundleName", "CFBundleExecutable"]) {
      const found = new RegExp(`<key>${key}</key>\\s*<string>([^<]+)</string>`).exec(plist);
      if (found) return found[1].trim();
    }
  } catch { /* no plist */ }
  return null;
}

/** The installed CorosLink, if it's there and isn't C-LINK itself. */
export function installedApp(host: Pick<CleanupHost, "platform" | "appFolders" | "self">): string | null {
  for (const folder of host.appFolders) {
    if (host.platform === "darwin") {
      const app = path.join(folder, "CorosLink.app");
      if (!existsSync(app) || inside(host.self, app)) continue;
      if (bundleName(app) !== "CorosLink") continue;
      return app;
    }
    if (host.platform === "win32") {
      const dir = path.join(folder, "CorosLink");
      if (!existsSync(path.join(dir, "CorosLink.exe")) || inside(host.self, dir)) continue;
      return dir;
    }
  }
  return null;
}

/** What cleaning up would remove. */
export function cleanupPlan(found: FoundCorosLink | null, host: Pick<CleanupHost, "platform" | "appFolders" | "self" | "cacheRoot">): CleanupPlan {
  const cache = host.cacheRoot ? path.join(host.cacheRoot, COROSLINK_UPDATER_CACHE) : null;
  return { data: found && !found.sameFolder ? found.folder : null, app: installedApp(host), cache: cache && existsSync(cache) ? cache : null };
}

/**
 * Whether CorosLink has its folder open. Chromium keeps `SingletonLock` (a link to "host-pid") there on a Mac and
 * Linux, and holds `lockfile` shut to others on Windows.
 */
export function corosLinkRunning(folder: string, platform: NodeJS.Platform): boolean {
  if (platform === "win32") {
    const lock = path.join(folder, "lockfile");
    if (!existsSync(lock)) return false;
    try { closeSync(openSync(lock, "r+")); return false; } catch { return true; }
  }
  let target: string;
  try { target = readlinkSync(path.join(folder, "SingletonLock")); } catch { return false; }
  const pid = Number(/-(\d+)$/.exec(target)?.[1]);
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/** Whether there's anything to clean up. */
export const hasAnything = (plan: CleanupPlan) => !!(plan.data || plan.app || plan.cache);

/**
 * Sends CorosLink's folder, app and update cache to the Trash. Does nothing while CorosLink is open; `lockFolder` is
 * where to look for that when its data folder is already gone.
 */
export async function cleanUp(found: FoundCorosLink | null, lockFolder: string, host: CleanupHost): Promise<CleanupResult> {
  const plan = cleanupPlan(found, host);
  if (corosLinkRunning(found?.folder ?? lockFolder, host.platform)) return { removed: [], failed: [], blocked: "running" };
  const removed: Part[] = [], failed: Part[] = [];
  for (const part of ["data", "cache"] as const) {
    const target = plan[part];
    if (!target) continue;
    try { await host.trash(target); removed.push(part); } catch { failed.push(part); }
  }
  if (plan.app) {
    try {
      if (host.platform === "win32") {
        const exe = path.join(plan.app, "Uninstall CorosLink.exe");
        if (!host.uninstall || !existsSync(exe)) throw new Error("no uninstaller");
        await host.uninstall(exe);
      } else {
        await host.trash(plan.app);
      }
      removed.push("app");
    } catch { failed.push("app"); }
  }
  return { removed, failed };
}
