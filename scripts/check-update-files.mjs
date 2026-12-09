import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Release gate: opens what people actually download and checks it can update itself.
 *
 * 0.2.0-clink.10 for Windows shipped without resources/app-update.yml, so every copy failed each update check and
 * could never be told why. A check on the build folder isn't enough (the installer is what ships), so this reads the
 * file out of the finished installer or zip, and checks the feed beside it:
 * - app-update.yml is there and points at the repo and channel in package.json's build.publish;
 * - the feed (clink*.yml / latest*.yml) carries this version, and each file it names is in the release with the
 *   sha512 and size the feed says (signing after the feed is written changes both).
 *
 * Usage: node scripts/check-update-files.mjs mac|win|linux [releaseDir]
 */

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Problems with an app-update.yml's text, against package.json. */
export function configProblems(text, pkg) {
  const yaml = require("js-yaml");
  if (text == null || text.trim() === "") return ["app-update.yml is missing"];
  let config;
  try { config = yaml.load(text); } catch (error) { return [`app-update.yml isn't YAML: ${error.message}`]; }
  const publish = Array.isArray(pkg.build?.publish) ? pkg.build.publish[0] : pkg.build?.publish;
  const problems = [];
  for (const key of ["provider", "owner", "repo"]) {
    if (config?.[key] !== publish?.[key]) problems.push(`app-update.yml ${key} is ${JSON.stringify(config?.[key])}, not ${JSON.stringify(publish?.[key])}`);
  }
  if ((config?.channel ?? null) !== (publish?.channel ?? null)) {
    problems.push(`app-update.yml channel is ${JSON.stringify(config?.channel ?? null)}, not ${JSON.stringify(publish?.channel ?? null)}`);
  }
  if (!config?.updaterCacheDirName) problems.push("app-update.yml has no updaterCacheDirName");
  return problems;
}

/** Problems with a feed file, against package.json and the files in the release folder. */
export function feedProblems(feedPath, pkg, expectedInstallers = []) {
  const yaml = require("js-yaml");
  const name = path.basename(feedPath);
  if (!fs.existsSync(feedPath)) return [`${name} is missing`];
  const feed = yaml.load(fs.readFileSync(feedPath, "utf8"));
  const problems = [];
  if (feed?.version !== pkg.version) problems.push(`${name} is for ${feed?.version}, not ${pkg.version}`);
  const files = feed?.files ?? [];
  if (files.length === 0) problems.push(`${name} names no files`);
  const listed = new Set(files.map((e) => e.url));
  for (const installer of expectedInstallers) {
    if (!listed.has(installer)) problems.push(`${name} doesn't list ${installer}`);
  }
  for (const entry of files) {
    const file = path.join(path.dirname(feedPath), entry.url);
    if (!fs.existsSync(file)) { problems.push(`${name} names ${entry.url}, which isn't in the release`); continue; }
    const bytes = fs.readFileSync(file);
    if (entry.size != null && entry.size !== bytes.length) problems.push(`${name}: ${entry.url} is ${bytes.length} bytes, the feed says ${entry.size}`);
    if (createHash("sha512").update(bytes).digest("base64") !== entry.sha512) problems.push(`${name}: ${entry.url}'s sha512 isn't the one the feed names`);
  }
  return problems;
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { maxBuffer: 1 << 30, ...opts });

function readFromInstaller(platform, file, scratch) {
  switch (platform) {
    case "mac": {
      const names = run("unzip", ["-Z1", file]).toString().split("\n");
      const inner = names.find((n) => /^[^/]+\.app\/Contents\/Resources\/app-update\.yml$/.test(n));
      return inner ? run("unzip", ["-p", file, inner]).toString() : null;
    }
    case "win": {
      // NSIS: the app is $PLUGINSDIR/app-64.7z (x64) or $PLUGINSDIR/app-arm64.7z (arm64) inside the installer.
      const sevenZip = process.platform === "darwin" ? "7zz" : "7z";
      const archiveName = /-arm64\.exe$/i.test(file) ? "app-arm64.7z" : "app-64.7z";
      run(sevenZip, ["x", "-y", `-o${scratch}`, file, `$PLUGINSDIR/${archiveName}`], { stdio: "ignore" });
      const app = path.join(scratch, "$PLUGINSDIR", archiveName);
      if (!fs.existsSync(app)) return null;
      run(sevenZip, ["x", "-y", `-o${scratch}`, app, "resources/app-update.yml"], { stdio: "ignore" });
      const yml = path.join(scratch, "resources", "app-update.yml");
      return fs.existsSync(yml) ? fs.readFileSync(yml, "utf8") : null;
    }
    case "linux": {
      // Only the AppImage updates itself (the deb doesn't).
      fs.chmodSync(file, 0o755);
      run(path.resolve(file), ["--appimage-extract", "resources/app-update.yml"], { cwd: scratch, stdio: "ignore" });
      const yml = path.join(scratch, "squashfs-root", "resources", "app-update.yml");
      return fs.existsSync(yml) ? fs.readFileSync(yml, "utf8") : null;
    }
    default: throw new Error(`Unknown platform ${platform}`);
  }
}

const INSTALLERS = { mac: /\.zip$/, win: /^CorosLink-Setup-.*\.exe$/, linux: /\.AppImage$/ };
const FEEDS = { mac: /-mac\.yml$/, win: /^(clink|latest)\.yml$/, linux: /-linux\.yml$/ };

export function checkRelease(platform, releaseDir, pkg) {
  const names = fs.readdirSync(releaseDir);
  const problems = [];
  const installers = names.filter((n) => INSTALLERS[platform].test(n));
  if (installers.length === 0) problems.push(`No ${platform} installer in ${releaseDir}`);
  for (const name of installers) {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "clink-update-check-"));
    try {
      problems.push(...configProblems(readFromInstaller(platform, path.join(releaseDir, name), scratch), pkg).map((p) => `${name}: ${p}`));
    } catch (error) {
      problems.push(`${name}: couldn't be opened (${error.message.split("\n")[0]})`);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
  const feeds = names.filter((n) => FEEDS[platform].test(n));
  if (feeds.length !== 1) problems.push(`Expected one ${platform} feed in ${releaseDir}, got: ${feeds.join(", ") || "none"}`);
  for (const feed of feeds) problems.push(...feedProblems(path.join(releaseDir, feed), pkg, installers));
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const platform = process.argv[2];
  if (!INSTALLERS[platform]) { console.error("Usage: node scripts/check-update-files.mjs mac|win|linux [releaseDir]"); process.exit(2); }
  const releaseDir = path.resolve(process.argv[3] ?? path.join(repoRoot, "release"));
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  const problems = checkRelease(platform, releaseDir, pkg);
  if (problems.length) {
    console.error(`This ${platform} release can't update itself:\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`${platform}: every installer has app-update.yml for ${pkg.build.publish.owner}/${pkg.build.publish.repo}, and the feed matches ${pkg.version}.`);
}
