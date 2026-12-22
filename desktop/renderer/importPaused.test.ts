import { describe, expect, it, vi } from "vitest";
import { importPaused, switchToConnected } from "./importPaused";

const away = { localMode: true, paired: { name: "COROS PACE", display: "PACE", pairedAt: "2026-12-17T20:42:39Z" }, connected: null, busy: null, problem: "The watch did not connect." };

describe("the COROS import paused by Local mode", () => {
  it("is said when the watch can't be reached and COROS is signed in", () => {
    expect(importPaused(away, true)).toBe(true);
    expect(importPaused(away, false)).toBe(false);
    expect(importPaused(null, true)).toBe(false);
  });

  it("isn't said in Connected mode, before pairing, or while the watch link works or is being tried", () => {
    expect(importPaused({ ...away, localMode: false }, true)).toBe(false);
    expect(importPaused({ ...away, paired: null }, true)).toBe(false);
    expect(importPaused({ ...away, connected: { name: "COROS PACE", display: "PACE" } }, true)).toBe(false);
    expect(importPaused({ ...away, busy: "syncing" }, true)).toBe(false);
    expect(importPaused({ ...away, problem: null }, true)).toBe(false);
  });

  it("imports as soon as the mode is Connected, then shows what came in", async () => {
    const order: string[] = [];
    const status = await switchToConnected({
      connect: async () => { order.push("connect"); return { dataMode: "connected" }; },
      runImport: async () => { order.push("import"); return { state: "idle" }; },
      sync: async () => { order.push("sync"); throw new Error("offline"); },
    });
    expect(order).toEqual(["connect", "import", "sync"]);
    expect(status).toEqual({ state: "idle" });
  });

  it("asks COROS nothing when the athlete keeps Local mode", async () => {
    const runImport = vi.fn(), sync = vi.fn();
    expect(await switchToConnected({ connect: async () => ({ dataMode: "localOnly" }), runImport, sync })).toBeNull();
    expect(runImport).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });
});
