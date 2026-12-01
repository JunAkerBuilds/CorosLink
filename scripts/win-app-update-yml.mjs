import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * Writes resources/app-update.yml into the unpacked Windows app.
 *
 * The Windows job builds the app with `--dir` (so SignPath can sign it) and the installer with `--prepackaged`.
 * electron-builder only writes app-update.yml after packing an installer-type target, never for `dir`, and
 * `--prepackaged` doesn't pack at all, so the installed app had no feed to read: every check failed at once with
 * "The update didn't work" (0.2.0-clink.10 shipped that way). This writes the same file electron-builder writes for
 * NSIS: the first `build.publish` entry plus updaterCacheDirName. No publisherName: the build sets no Windows signing
 * of its own, so electron-builder wouldn't add one either.
 *
 * Usage: node scripts/win-app-update-yml.mjs [appDir]   (default release/win-unpacked)
 */

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function appUpdateConfig(pkg) {
  const publish = Array.isArray(pkg.build?.publish) ? pkg.build.publish[0] : pkg.build?.publish;
  if (!publish || publish.provider !== "github" || !publish.owner || !publish.repo) {
    throw new Error("package.json build.publish must name a GitHub owner and repo");
  }
  const { sanitizeFileName } = require("builder-util/out/filename");
  return { owner: publish.owner, repo: publish.repo, ...publish, updaterCacheDirName: `${sanitizeFileName(pkg.name).toLowerCase()}-updater` };
}

export function writeAppUpdateYml(appDir, pkg) {
  const resources = path.join(appDir, "resources");
  if (!fs.existsSync(path.join(resources, "app.asar"))) throw new Error(`${appDir} isn't an unpacked app (no resources/app.asar)`);
  const { serializeToYaml } = require("builder-util");
  const file = path.join(resources, "app-update.yml");
  fs.writeFileSync(file, serializeToYaml(appUpdateConfig(pkg)));
  return file;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const appDir = path.resolve(process.argv[2] ?? path.join(repoRoot, "release", "win-unpacked"));
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  const file = writeAppUpdateYml(appDir, pkg);
  process.stdout.write(fs.readFileSync(file, "utf8"));
}
