import { describe, expect, it } from "vitest";
import {
  COACH_KEY_WORDS, coachKeyConnected, connectedCount, hevyCachedLabel, hevyPill, hevyProgress, monogram, shownUnder, tally, toneOf,
} from "./connections";

describe("connected count", () => {
  it("counts only what is known to be on", () => {
    expect(connectedCount([true, false, null, undefined, true])).toBe(2);
    expect(connectedCount([])).toBe(0);
  });
  it("counts Coach with a real key, not the scripted model or none", () => {
    expect(coachKeyConnected("own")).toBe(true);
    expect(coachKeyConnected("mock")).toBe(false);
    expect(coachKeyConnected("none")).toBe(false);
    expect(COACH_KEY_WORDS.none).toBe("None yet");
  });
});

describe("the Hevy card", () => {
  it("says what the connection is doing on its pill", () => {
    expect(hevyPill({ connected: false, syncing: false, syncProblem: null })).toEqual({ tone: "quiet", text: "Not connected" });
    expect(hevyPill({ connected: true, syncing: true, syncProblem: "old" })).toEqual({ tone: "quiet", text: "Syncing…" });
    expect(hevyPill({ connected: true, syncing: false, syncProblem: "Hevy couldn't be reached." })).toEqual({ tone: "bad", text: "Couldn't sync" });
    expect(hevyPill({ connected: true, syncing: false, syncProblem: null })).toEqual({ tone: "ok", text: "Connected" });
  });
  it("counts as connected once a key is saved, whatever the last sync did", () => {
    expect(connectedCount([true, true, false, hevyPill({ connected: true, syncing: false, syncProblem: "x" }).text !== "Not connected"])).toBe(3);
  });
  it("words the progress and the cached count", () => {
    expect(hevyProgress(null)).toBeNull();
    expect(hevyProgress(1240)).toBe("Read 1,240 so far");
    expect(hevyCachedLabel(null)).toBeNull();
    expect(hevyCachedLabel(1)).toBe("1 workout");
    expect(hevyCachedLabel(128)).toBe("128 workouts");
  });
});

describe("the page's counts and filters", () => {
  const rows = [
    { area: "training", standing: "ok" as const },
    { area: "training", standing: "off" as const },
    { area: "training", standing: "warn" as const },
    { area: "health", standing: "quiet" as const },
    { area: "maps", standing: "ok" as const },
  ];
  it("counts every row but the quiet ones, and each area's connected out of those", () => {
    const counts = tally(rows);
    expect([counts.all, counts.ok, counts.warn, counts.off]).toEqual([4, 2, 1, 1]);
    expect(counts.areas.training).toEqual({ on: 1, of: 3 });
    expect(counts.areas.maps).toEqual({ on: 1, of: 1 });
    // An area with only quiet rows is still listed, with nothing to count.
    expect(counts.areas.health).toEqual({ on: 0, of: 0 });
  });
  it("shows quiet rows only under All", () => {
    expect(shownUnder("all", "quiet")).toBe(true);
    expect(shownUnder("off", "quiet")).toBe(false);
    expect(shownUnder("warn", "warn")).toBe(true);
    expect(shownUnder("ok", "warn")).toBe(false);
  });
  it("gives each standing a pill tone and each name two letters", () => {
    expect([toneOf("ok"), toneOf("warn"), toneOf("off"), toneOf("quiet")]).toEqual(["ok", "bad", "quiet", "quiet"]);
    expect(monogram("Claude Code")).toBe("CC");
    expect(monogram("DeepSeek")).toBe("DE");
    expect(monogram("Qwen (China)")).toBe("QC");
    expect(monogram("Gemini CLI")).toBe("GC");
  });
});
