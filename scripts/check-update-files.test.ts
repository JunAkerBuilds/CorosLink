import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
// @ts-expect-error: plain .mjs release scripts, no types
import { configProblems, feedProblems } from "./check-update-files.mjs";
// @ts-expect-error: plain .mjs release scripts, no types
import { appUpdateConfig } from "./win-app-update-yml.mjs";
// @ts-expect-error: plain .mjs release scripts, no types
import { rewriteWindowsFeed } from "./win-update-feed.mjs";

// js-yaml comes with electron-builder; it has no types here.
const yaml = createRequire(import.meta.url)("js-yaml") as { dump(value: unknown): string; load(text: string): unknown };
const root = path.resolve(import.meta.dirname, "..");
const beta = { name: "clink-desktop", version: "0.2.0-clink.11", build: { publish: { provider: "github", owner: "JunAkerBuilds", repo: "CorosLink", releaseType: "draft", channel: "clink" } } };

describe("release gate: the app can update itself", () => {
  it("the Windows app-update.yml is what electron-builder would write, and passes the gate", () => {
    const config = appUpdateConfig(beta);
    expect(config).toMatchObject({ provider: "github", owner: "JunAkerBuilds", repo: "CorosLink", channel: "clink", updaterCacheDirName: "clink-desktop-updater" });
    expect(configProblems(yaml.dump(config), beta)).toEqual([]);
  });

  it("refuses an installer with no app-update.yml (0.2.0-clink.10 on Windows)", () => {
    expect(configProblems(null, beta)).toEqual(["app-update.yml is missing"]);
    expect(configProblems("", beta)).toEqual(["app-update.yml is missing"]);
  });

  it("refuses one that points elsewhere or on the wrong channel", () => {
    const wrong = yaml.dump({ provider: "github", owner: "someone", repo: "CorosLink", updaterCacheDirName: "x" });
    expect(configProblems(wrong, beta)).toEqual([
      'app-update.yml owner is "someone", not "JunAkerBuilds"',
      'app-update.yml channel is null, not "clink"',
    ]);
  });

  it("refuses a feed whose file changed after it was written (signing), or of another version", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clink-feed-"));
    const bytes = Buffer.from("installer");
    fs.writeFileSync(path.join(dir, "Setup.exe"), bytes);
    const sha512 = createHash("sha512").update(bytes).digest("base64");
    const feed = (version: string, sha: string, size: number) => fs.writeFileSync(path.join(dir, "clink.yml"), yaml.dump({ version, files: [{ url: "Setup.exe", sha512: sha, size }] }));

    feed(beta.version, sha512, bytes.length);
    expect(feedProblems(path.join(dir, "clink.yml"), beta)).toEqual([]);
    expect(feedProblems(path.join(dir, "clink.yml"), beta, ["Setup.exe", "Setup-arm64.exe"])).toEqual([
      "clink.yml doesn't list Setup-arm64.exe",
    ]);

    feed("0.2.0-clink.10", "unsigned", 3);
    expect(feedProblems(path.join(dir, "clink.yml"), beta)).toEqual([
      "clink.yml is for 0.2.0-clink.10, not 0.2.0-clink.11",
      "clink.yml: Setup.exe is 9 bytes, the feed says 3",
      "clink.yml: Setup.exe's sha512 isn't the one the feed names",
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("rewrites the Windows feed with both x64 and arm64 installers (x64 first) and fresh blockmaps", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clink-win-feed-"));
    try {
      const x64 = `CorosLink-Setup-${beta.version}-x64.exe`;
      const arm64 = `CorosLink-Setup-${beta.version}-arm64.exe`;
      fs.writeFileSync(path.join(dir, x64), Buffer.from("signed-x64-installer"));
      fs.writeFileSync(path.join(dir, arm64), Buffer.from("signed-arm64-installer"));
      // Simulate the second `--prepackaged` build overwriting clink.yml with only arm64.
      fs.writeFileSync(path.join(dir, "clink.yml"), yaml.dump({
        version: beta.version,
        files: [{ url: arm64, sha512: "stale", size: 1 }],
        path: arm64,
        sha512: "stale",
        releaseDate: "2026-12-08T00:00:00.000Z",
      }));

      await rewriteWindowsFeed(dir);

      expect(feedProblems(path.join(dir, "clink.yml"), beta, [x64, arm64])).toEqual([]);
      expect(fs.existsSync(path.join(dir, `${x64}.blockmap`))).toBe(true);
      expect(fs.existsSync(path.join(dir, `${arm64}.blockmap`))).toBe(true);
      const written = yaml.load(fs.readFileSync(path.join(dir, "clink.yml"), "utf8")) as {
        path: string;
        sha512: string;
        files: { url: string; sha512: string; size: number }[];
      };
      expect(written.files.map((f) => f.url)).toEqual([x64, arm64]);
      expect(written.path).toBe(x64);
      expect(written.sha512).toBe(written.files[0].sha512);

      // Confirm electron-updater picks the right installer for each Windows architecture.
      const { findFile, resolveFiles } = createRequire(import.meta.url)("electron-updater/out/providers/Provider") as {
        resolveFiles(info: unknown, base: URL): { url: URL; info: { url: string } }[];
        findFile(files: { url: URL; info: { url: string } }[], ext: string): { info: { url: string } } | null;
      };
      const resolved = resolveFiles(written, new URL("https://github.com/JunAkerBuilds/CorosLink/releases/download/v0.2.0-clink.11/"));
      const realArch = Object.getOwnPropertyDescriptor(process, "arch")!;
      try {
        Object.defineProperty(process, "arch", { value: "x64", configurable: true });
        expect(findFile(resolved, "exe")?.info.url).toBe(x64);
        Object.defineProperty(process, "arch", { value: "arm64", configurable: true });
        expect(findFile(resolved, "exe")?.info.url).toBe(arm64);
      } finally {
        Object.defineProperty(process, "arch", realArch);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("every release job runs the gate, and Windows writes app-update.yml for both arches between --dir and --prepackaged", () => {
    const workflow = yaml.load(fs.readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8")) as { jobs: Record<string, { steps: { run?: string }[] }> };
    const runs = (job: string) => workflow.jobs[job].steps.map((s) => s.run ?? "");
    for (const [job, platform] of [["macos", "mac"], ["windows", "win"], ["linux", "linux"]]) {
      expect(runs(job).some((r) => r.includes(`check-update-files.mjs ${platform}`)), `${job} runs the gate`).toBe(true);
    }
    const win = runs("windows");
    const dir = win.findIndex((r) => r.includes("--x64 --dir") && r.includes("--arm64 --dir"));
    const yml = win.findIndex((r) => r.includes("win-app-update-yml.mjs release/win-unpacked") && r.includes("win-app-update-yml.mjs release/win-arm64-unpacked"));
    const installer = win.findIndex((r) => r.includes("--x64 --prepackaged") && r.includes("--arm64 --prepackaged"));
    const feed = win.findIndex((r) => r.includes("win-update-feed.mjs"));
    const gate = win.findIndex((r) => r.includes("check-update-files.mjs win"));
    expect(dir).toBeGreaterThanOrEqual(0);
    expect(yml).toBeGreaterThan(dir);
    expect(installer).toBeGreaterThan(yml);
    expect(feed).toBeGreaterThan(installer);
    expect(gate).toBeGreaterThan(feed);
  });
});
