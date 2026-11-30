import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Rewrites the Windows update feed after SignPath signs the installer.
 *
 * electron-builder writes clink.yml (or latest.yml) and the .blockmap while it builds the installer, with the
 * unsigned file's sha512 and size. Signing appends a certificate, so electron-updater would reject the download
 * (sha512 mismatch) and a differential update would assemble the wrong bytes. This rebuilds the blockmap from the
 * signed installer with electron-builder's own code and puts the new sha512 and size into the feed.
 *
 * Usage: node scripts/win-update-feed.mjs [releaseDir]
 */

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function rewriteWindowsFeed(releaseDir) {
  const yaml = require("js-yaml");
  const { buildBlockMap } = require("app-builder-lib/out/targets/blockmap/blockmap.js");

  const feeds = fs.readdirSync(releaseDir).filter((name) => /^[a-z]+\.yml$/.test(name));
  if (feeds.length !== 1) throw new Error(`Expected one Windows feed in ${releaseDir}, got: ${feeds.join(", ") || "none"}`);
  const feedPath = path.join(releaseDir, feeds[0]);
  const feed = yaml.load(fs.readFileSync(feedPath, "utf8"));

  const files = feed.files ?? [];
  if (files.length === 0) throw new Error(`${feeds[0]} lists no files`);
  for (const entry of files) {
    const installer = path.join(releaseDir, entry.url);
    if (!fs.existsSync(installer)) throw new Error(`${feeds[0]} names ${entry.url}, which isn't in ${releaseDir}`);
    const info = await buildBlockMap(installer, "gzip", `${installer}.blockmap`);
    entry.sha512 = info.sha512;
    entry.size = info.size;
    if (feed.path === entry.url) feed.sha512 = info.sha512;
  }

  fs.writeFileSync(feedPath, yaml.dump(feed, { lineWidth: 8000 }));
  return feedPath;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const releaseDir = path.resolve(process.argv[2] ?? path.join(repoRoot, "release"));
  const feedPath = await rewriteWindowsFeed(releaseDir);
  process.stdout.write(fs.readFileSync(feedPath, "utf8"));
}
