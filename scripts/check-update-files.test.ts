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

    feed("0.2.0-clink.10", "unsigned", 3);
    expect(feedProblems(path.join(dir, "clink.yml"), beta)).toEqual([
      "clink.yml is for 0.2.0-clink.10, not 0.2.0-clink.11",
      "clink.yml: Setup.exe is 9 bytes, the feed says 3",
      "clink.yml: Setup.exe's sha512 isn't the one the feed names",
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("every release job runs the gate, and Windows writes app-update.yml between --dir and --prepackaged", () => {
    const workflow = yaml.load(fs.readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8")) as { jobs: Record<string, { steps: { run?: string }[] }> };
    const runs = (job: string) => workflow.jobs[job].steps.map((s) => s.run ?? "");
    for (const [job, platform] of [["macos", "mac"], ["windows", "win"], ["linux", "linux"]]) {
      expect(runs(job).some((r) => r.includes(`check-update-files.mjs ${platform}`)), `${job} runs the gate`).toBe(true);
    }
    const win = runs("windows");
    const dir = win.findIndex((r) => r.includes("--dir"));
    const yml = win.findIndex((r) => r.includes("win-app-update-yml.mjs"));
    const installer = win.findIndex((r) => r.includes("--prepackaged"));
    expect(dir).toBeGreaterThanOrEqual(0);
    expect(yml).toBeGreaterThan(dir);
    expect(installer).toBeGreaterThan(yml);
  });
});
