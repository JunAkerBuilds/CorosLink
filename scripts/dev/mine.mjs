// `npm run dev:mine`: the development app on a copy of the installed app's data folder, so it shows your own
// activities, calendar and plans and keeps your connections (COROS, AI keys, map keys, the watch).
//
// The installed app's folder is never written: the database is read with VACUUM INTO and everything else is copied.
// The copy lives in "C-LINK Dev (mine)", made on the first run and kept after that; `--refresh` makes it again.
// Its secrets are sealed under the shipped app's keychain item ("CorosLink Safe Storage"): the development build opens
// them through its fallback (main.ts, setKeychainFallback), so macOS asks once to allow that item, and each one is
// sealed again with the development build's own key as it is read.
//
// Left out, because two apps must not share them: paired phones (each phone syncs to one computer), Reach from anywhere
// (one computer per relay link), the weekly backup (it would write into, and prune, the installed app's backups), and
// Chromium's own caches and cookies (sealed under a key the development build doesn't have; they rebuild).
import { DatabaseSync } from "node:sqlite";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Top-level names in the data folder that are not copied. */
export const LEFT_OUT = new Set([
  // Ours, kept apart on purpose.
  "phones.db", "phones.db-wal", "phones.db-shm", "remote", "cloudflared", "keychain-asked.json", "logs", "updates.json", ".updaterId",
  // The database: copied whole by VACUUM INTO, never file by file.
  "clink.db", "clink.db-wal", "clink.db-shm", "sample.db-wal", "sample.db-shm",
  // Chromium's own: caches, sealed cookies, the running instance's lock.
  "Cache", "Code Cache", "GPUCache", "GPUPersistentCache", "DawnGraphiteCache", "DawnWebGPUCache", "GraphiteDawnCache",
  "Shared Dictionary", "Session Storage", "Extension State", "IndexedDB", "WebStorage", "blob_storage", "Partitions", "Crashpad",
  "Cookies", "Cookies-journal", "DIPS", "DIPS-wal", "Trust Tokens", "Trust Tokens-journal", "TransportSecurity",
  "Network Persistent State", "Preferences", "Local State", "SingletonLock", "SingletonSocket", "SingletonCookie", "DevToolsActivePort",
  "declarative_performance_observer.db", "declarative_performance_observer.db-journal",
]);

/** The installed app's data folder and the copy's, as Electron names them on this system. */
export function folders(home = os.homedir(), platform = process.platform, env = process.env) {
  const appData = platform === "darwin" ? path.join(home, "Library", "Application Support")
    : platform === "win32" ? env.APPDATA ?? path.join(home, "AppData", "Roaming")
    : env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  return { from: path.join(appData, "C-LINK"), to: path.join(appData, "C-LINK Dev (mine)") };
}

/** Whether an Electron app holds `folder` now: its SingletonLock names a live process ("host-pid"). */
export function inUse(folder) {
  try {
    const pid = Number(readlinkSync(path.join(folder, "SingletonLock")).split("-").pop());
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Makes `to` a copy of `from`, as described above. Built beside `to` and swapped in, so a failed copy leaves the old one. */
export function copyProfile(from, to) {
  if (!existsSync(path.join(from, "clink.db"))) throw new Error(`No C-LINK data in ${from}. Open the installed app once first.`);
  const building = `${to}.building`;
  rmSync(building, { recursive: true, force: true });
  mkdirSync(building, { recursive: true });
  for (const name of readdirSync(from)) {
    if (LEFT_OUT.has(name)) continue;
    // sample.db is copied like clink.db when it is there: a plain copy could catch it mid-write.
    if (name === "sample.db") continue;
    cpSync(path.join(from, name), path.join(building, name), { recursive: true, preserveTimestamps: true });
  }
  for (const db of ["clink.db", "sample.db"]) {
    if (!existsSync(path.join(from, db))) continue;
    const source = new DatabaseSync(path.join(from, db), { readOnly: true });
    try {
      source.exec(`VACUUM INTO '${path.join(building, db).replaceAll("'", "''")}'`);
    } finally {
      source.close();
    }
  }
  // The copy never makes backups of its own.
  const setup = path.join(building, "setup.json");
  if (existsSync(setup)) {
    const saved = JSON.parse(readFileSync(setup, "utf8"));
    writeFileSync(setup, JSON.stringify({ ...saved, weeklyBackup: false }));
  }
  rmSync(to, { recursive: true, force: true });
  renameSync(building, to);
}

async function main() {
  const { from, to } = folders();
  const refresh = process.argv.includes("--refresh");
  if (refresh || !existsSync(path.join(to, "clink.db"))) {
    if (inUse(to)) throw new Error(`The development app is open on ${to}. Quit it, then run this again.`);
    console.log(`[dev:mine] Copying ${from} → ${to}`);
    copyProfile(from, to);
  } else {
    console.log(`[dev:mine] Using the copy in ${to} (npm run dev:mine -- --refresh copies again)`);
  }
  process.env.CLINK_USER_DATA = to;
  await import("../dev.mjs");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[dev:mine] ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
