import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Rewrites the Windows update feed after both installers are built (and after SignPath signs them).
 *
 * The Windows job builds x64 and arm64 separately with `--prepackaged` (so SignPath can sign each app before its
 * installer is packed), which overwrites clink.yml with whichever architecture ran last, and signing appends a
 * certificate that changes the installer's sha512 and size. This rebuilds every installer's .blockmap with
 * electron-builder's own code and writes one feed listing all Windows installers (x64 first, so top-level path/sha512
 * stay x64 while electron-updater picks `-x64.exe` or `-arm64.exe` by `process.arch`).
 *
 * Usage: node scripts/win-update-feed.mjs [releaseDir]
 */

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Sorts installers so x64 (or any non-arm64 build) comes first and arm64 follows. */
const installerRank = (name) => (/-arm64\.exe$/i.test(name) ? 1 : 0);

export async function rewriteWindowsFeed(releaseDir) {
  const yaml = require("js-yaml");
  const { buildBlockMap } = require("app-builder-lib/out/targets/blockmap/blockmap.js");

  const entries = fs.readdirSync(releaseDir);
  const feeds = entries.filter((name) => /^[a-z]+\.yml$/.test(name));
  if (feeds.length !== 1) throw new Error(`Expected one Windows feed in ${releaseDir}, got: ${feeds.join(", ") || "none"}`);
  const feedPath = path.join(releaseDir, feeds[0]);
  const feed = yaml.load(fs.readFileSync(feedPath, "utf8"));

  const installers = entries
    .filter((name) => /^CorosLink-Setup-.*\.exe$/i.test(name))
    .sort((a, b) => installerRank(a) - installerRank(b) || a.localeCompare(b));
  if (installers.length === 0) throw new Error(`No Windows installers (.exe) in ${releaseDir}`);

  const files = [];
  for (const url of installers) {
    const installer = path.join(releaseDir, url);
    const info = await buildBlockMap(installer, "gzip", `${installer}.blockmap`);
    files.push({ url, sha512: info.sha512, size: info.size });
  }
  feed.files = files;
  feed.path = files[0].url;
  feed.sha512 = files[0].sha512;

  fs.writeFileSync(feedPath, yaml.dump(feed, { lineWidth: 8000 }));
  return feedPath;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const releaseDir = path.resolve(process.argv[2] ?? path.join(repoRoot, "release"));
  const feedPath = await rewriteWindowsFeed(releaseDir);
  process.stdout.write(fs.readFileSync(feedPath, "utf8"));
}
