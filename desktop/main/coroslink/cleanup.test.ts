import { existsSync, mkdirSync, mkdtempSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { cleanUp, cleanupPlan, corosLinkRunning, installedApp, type CleanupHost } from "./cleanup";
import { findCorosLink } from "./detect";
import { makeCorosLinkFolder } from "./fixture";
import { CorosLinkMove, type MoveHost } from "./move";

const temp = (name: string) => mkdtempSync(path.join(tmpdir(), `clink-${name}-`));

/** A Mac app bundle that calls itself `name`. */
function macApp(folder: string, file: string, name: string): string {
  const app = path.join(folder, file);
  mkdirSync(path.join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(path.join(app, "Contents", "Info.plist"), `<plist><dict><key>CFBundleName</key>\n<string>${name}</string></dict></plist>`);
  return app;
}

/** A computer with CorosLink's data, CorosLink.app and its update cache, and a Trash that keeps what it's given. */
function computer() {
  const appData = temp("appdata"), apps = temp("apps"), caches = temp("caches"), bin = temp("trash");
  const data = path.join(appData, "C-LINK");
  mkdirSync(data);
  const folder = makeCorosLinkFolder(path.join(appData, "CorosLink"));
  const app = macApp(apps, "CorosLink.app", "CorosLink");
  const cache = path.join(caches, "coroslink-updater");
  mkdirSync(path.join(cache, "pending"), { recursive: true });
  writeFileSync(path.join(cache, "installer.exe"), "MZ");
  // C-LINK's own cache, which must stay.
  mkdirSync(path.join(caches, "clink-desktop-updater"));
  const trashed: string[] = [];
  const host: CleanupHost = {
    platform: "darwin", appFolders: [apps], cacheRoot: caches, self: path.join(temp("self"), "C-LINK.app", "Contents", "MacOS", "C-LINK"),
    trash: async (target) => { trashed.push(target); renameSync(target, path.join(bin, `${trashed.length}-${path.basename(target)}`)); },
  };
  return { appData, data, folder, apps, app, caches, cache, host, trashed };
}

describe("cleaning CorosLink up", () => {
  it("finds its data, its app and its update cache, and sends them to the Trash", async () => {
    const { appData, data, folder, app, cache, caches, host, trashed } = computer();
    const found = findCorosLink({ appData, ownData: data });
    expect(cleanupPlan(found, host)).toEqual({ data: folder, app, cache });
    expect(await cleanUp(found, folder, host)).toEqual({ removed: ["data", "cache", "app"], failed: [] });
    expect(trashed.sort()).toEqual([app, cache, folder].sort());
    for (const gone of [folder, app, cache]) expect(existsSync(gone)).toBe(false);
    expect(existsSync(path.join(caches, "clink-desktop-updater"))).toBe(true);
    expect(existsSync(data)).toBe(true);
  });

  it("never touches C-LINK's own folder or C-LINK's own app, even when it sits in CorosLink.app", () => {
    const { appData, apps, host } = computer();
    // The switch shared CorosLink's folder: the data is C-LINK's now.
    const shared = findCorosLink({ appData: temp("elsewhere"), ownData: path.join(appData, "CorosLink") });
    expect(shared?.sameFolder).toBe(true);
    expect(cleanupPlan(shared, host).data).toBeNull();
    // An update in place left C-LINK under CorosLink's name.
    const renamed = temp("apps");
    macApp(renamed, "CorosLink.app", "C-LINK");
    expect(installedApp({ ...host, appFolders: [renamed] })).toBeNull();
    // C-LINK running from CorosLink.app.
    expect(installedApp({ ...host, self: path.join(apps, "CorosLink.app", "Contents", "MacOS", "CorosLink") })).toBeNull();
  });

  it("does nothing while CorosLink is open", async () => {
    const { appData, data, folder, host, trashed } = computer();
    symlinkSync(`this-host-${process.pid}`, path.join(folder, "SingletonLock"));
    expect(corosLinkRunning(folder, "darwin")).toBe(true);
    expect(await cleanUp(findCorosLink({ appData, ownData: data }), folder, host)).toEqual({ removed: [], failed: [], blocked: "running" });
    expect(trashed).toEqual([]);
    // A lock left by a CorosLink that quit badly doesn't count.
    const stale = temp("stale");
    symlinkSync("this-host-999999999", path.join(stale, "SingletonLock"));
    expect(corosLinkRunning(stale, "darwin")).toBe(false);
  });

  it("removes the Windows app with its own uninstaller, and says so when there isn't one", async () => {
    const programs = temp("programs"), dir = path.join(programs, "CorosLink");
    mkdirSync(dir);
    writeFileSync(path.join(dir, "CorosLink.exe"), "MZ");
    const ran: string[] = [];
    const host: CleanupHost = { platform: "win32", appFolders: [programs], self: "C:\\Programs\\C-LINK\\C-LINK.exe", trash: async () => {}, uninstall: async (exe) => { ran.push(exe); } };
    expect(installedApp(host)).toBe(dir);
    expect(await cleanUp(null, temp("gone"), host)).toEqual({ removed: [], failed: ["app"] });
    writeFileSync(path.join(dir, "Uninstall CorosLink.exe"), "MZ");
    expect(await cleanUp(null, temp("gone"), host)).toEqual({ removed: ["app"], failed: [] });
    expect(ran).toEqual([path.join(dir, "Uninstall CorosLink.exe")]);
  });
});

describe("cleaning up around the move", () => {
  const ai = { current: () => ({ picked: null, models: {}, efforts: {}, localUrl: null }), choose: () => {}, hasSecret: async () => false, setSecret: async () => {} };
  const moveHost = (c: ReturnType<typeof computer>): MoveHost => ({ data: c.data, appData: c.appData, store: () => null, saveRoute: async () => ({ id: "x" }), ai, log: () => {}, cleanup: c.host });
  const ask = async (move: CorosLinkMove) => (await move.answer(new Request("clink://app/api/desktop/move/cleanup"))).json();

  it("cleans up on its own after a move from the intro, and asks nothing after", async () => {
    const c = computer();
    const move = new CorosLinkMove(moveHost(c));
    // Every tile with something in it is picked, and copies.
    vi.spyOn(move as unknown as { copy: () => Promise<void> }, "copy").mockResolvedValue(undefined);
    const picked = (await move.look())!.tiles.filter((tile) => tile.on).map((tile) => tile.id);
    expect(picked.length).toBeGreaterThan(0);
    const { job } = await move.start(picked, true);
    expect(job.cleanUpAfter).toBe(true);
    await move.running;
    expect((await (await move.answer(new Request("clink://app/api/desktop/move/progress"))).json()).job).toMatchObject({ stage: "done", cleanup: { removed: ["data", "cache", "app"], failed: [] } });
    expect(existsSync(c.folder)).toBe(false);
    expect(await ask(move)).toMatchObject({ ask: false });
  });

  it("leaves CorosLink when a tile with something in it was left off", async () => {
    const c = computer();
    const move = new CorosLinkMove(moveHost(c));
    vi.spyOn(move as unknown as { copy: () => Promise<void> }, "copy").mockResolvedValue(undefined);
    const on = (await move.look())!.tiles.filter((tile) => tile.on).map((tile) => tile.id);
    const { job } = await move.start(on.slice(1), true);
    expect(job.cleanUpAfter).toBeUndefined();
    await move.running;
    expect((await (await move.answer(new Request("clink://app/api/desktop/move/progress"))).json()).job.cleanup).toBeUndefined();
    expect(c.trashed).toEqual([]);
    expect(existsSync(c.folder)).toBe(true);
  });

  it("leaves CorosLink when a tile didn't copy", async () => {
    const c = computer();
    const move = new CorosLinkMove(moveHost(c));
    await move.start((await move.look())!.tiles.filter((tile) => tile.on).map((tile) => tile.id), true);
    await move.running;
    const job = (await (await move.answer(new Request("clink://app/api/desktop/move/progress"))).json()).job;
    expect(job.tiles.acts.state).toBe("failed");
    expect(job.cleanup).toBe("skipped");
    expect(c.trashed).toEqual([]);
  });

  it("asks someone already using C-LINK, and not again once they keep it", async () => {
    const c = computer();
    const move = new CorosLinkMove(moveHost(c));
    expect(await ask(move)).toEqual({ ask: true, data: true, app: true, cache: true, moved: false });
    await move.answer(new Request("clink://app/api/desktop/move/cleanup/keep", { method: "POST" }));
    expect(await ask(move)).toMatchObject({ ask: false });
    // Remembered across launches.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await ask(new CorosLinkMove(moveHost(c)))).toMatchObject({ ask: false });
    // Cleaning up when asked.
    expect(await (await move.answer(new Request("clink://app/api/desktop/move/cleanup", { method: "POST" }))).json()).toEqual({ removed: ["data", "cache", "app"], failed: [] });
  });

  it("asks nothing without a clean-up (development) or with nothing left", async () => {
    const c = computer();
    expect(await ask(new CorosLinkMove({ ...moveHost(c), cleanup: undefined }))).toMatchObject({ ask: false });
    const empty = computer();
    await cleanUp(findCorosLink({ appData: empty.appData, ownData: empty.data }), empty.folder, empty.host);
    expect(await ask(new CorosLinkMove(moveHost(empty)))).toMatchObject({ ask: false, data: false, app: false, cache: false });
  });
});
