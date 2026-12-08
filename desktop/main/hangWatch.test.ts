import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { compactStack, hangLine, hangNote, HangSpan, readHang, StallClock, stackFromText, SUSPEND_COUNT_SLOT, SUSPENDED_SLOT, watchForHangs, windowHangLine, writeHang } from "./hangWatch";

const folder = () => mkdtempSync(path.join(tmpdir(), "clink-hangs-"));
const hangFile = (data: string) => path.join(data, "logs", "hang.json");

describe("telling a hang from a pause", () => {
  it("counts the time since the main thread's last beat", () => {
    const clock = new StallClock();
    expect(clock.stalled(1_500, 1_000)).toBe(500);
    expect(clock.stalled(2_500, 1_000)).toBe(1_500);
    expect(clock.stalled(4_500, 1_000)).toBe(3_500);
  });

  it("leaves out time the computer slept", () => {
    const clock = new StallClock();
    clock.stalled(1_000, 1_000);
    // The worker didn't look for 30 s: the whole process was stopped, so the main thread's silence isn't a hang.
    expect(clock.stalled(31_000, 1_000)).toBe(0);
    expect(clock.stalled(32_000, 1_000)).toBe(1_000);
    expect(clock.stalled(33_000, 32_500)).toBe(500);
  });

  it("leaves out time while suspended via powerMonitor, including a brief sleep between looks", () => {
    const clock = new StallClock();
    clock.step(1_000, 1_000, false, 0);
    expect(clock.step(2_000, 1_000, true, 1)).toEqual({ stalled: 0, slept: true, wokeAt: 2_000 });
    expect(clock.step(3_000, 1_000, false, 1)).toEqual({ stalled: 0, slept: true, wokeAt: 3_000 });
    expect(clock.step(4_000, 1_000, false, 1)).toEqual({ stalled: 1_000, slept: false, wokeAt: 3_000 });
    // Suspended and resumed inside one tick: suspendCount moved from 1 to 2, so the gap is excluded.
    expect(clock.step(5_000, 1_000, false, 2)).toEqual({ stalled: 0, slept: true, wokeAt: 5_000 });
  });

  it("does not add sleep time to a hang that was already open", () => {
    const clock = new StallClock();
    clock.step(1_000, 1_000);
    clock.step(5_000, 1_000);
    // Hung since 1_000 (4 s so far), then the computer slept for 60 s and woke at 65_000.
    const span = new HangSpan(4_000, 1_000);
    const onWake = clock.step(65_000, 64_800);
    expect(span.tick(4_000, 65_000, 64_800, 1_000, onWake, false)).toEqual({ ms: 4_000, over: true });

    // Still stuck after waking: only post-wake stall time is added, never the 60 s sleep.
    const clock2 = new StallClock();
    clock2.step(1_000, 1_000);
    clock2.step(5_000, 1_000);
    const span2 = new HangSpan(4_000, 1_000);
    const wakeStillStuck = clock2.step(65_000, 1_000);
    expect(span2.tick(4_000, 65_000, 1_000, 1_000, wakeStillStuck, false)).toEqual({ ms: 4_000, over: false });
    const afterWake = clock2.step(66_000, 1_000);
    expect(span2.tick(4_000, 66_000, 1_000, 1_000, afterWake, false)).toEqual({ ms: 5_000, over: false });
    const recovered = clock2.step(67_000, 66_500);
    expect(span2.tick(5_000, 67_000, 66_500, 1_000, recovered, false)).toEqual({ ms: 5_500, over: true });
  });
});

describe("writing a stack in one line", () => {
  it("names each frame and its file, innermost first", () => {
    expect(compactStack([
      { name: "buildProgram", url: "file:///Applications/C-LINK.app/Contents/Resources/app.asar/dist/main/main.cjs", line: 1, column: 8421 },
      { name: "update", url: "file:///Applications/C-LINK.app/Contents/Resources/app.asar/dist/main/main.cjs?x=1", line: 1, column: 9002 },
      { name: "", url: "" },
    ])).toBe("buildProgram (main.cjs:1:8421) ← update (main.cjs:1:9002) ← (anonymous)");
    expect(compactStack([])).toBeNull();
  });

  it("stops at what the log keeps", () => {
    const frames = Array.from({ length: 60 }, (_, i) => ({ name: `step${i}`, url: "main.cjs", line: 1, column: i + 1 }));
    const line = compactStack(frames, 120)!;
    expect(line.length).toBeLessThanOrEqual(124);
    expect(line.endsWith(" ← …")).toBe(true);
    expect(line.startsWith("step0 (main.cjs:1:1) ← step1")).toBe(true);
  });

  it("reads the stack Chromium gives for a stuck window", () => {
    // As Electron 45's collectJavaScriptCallStack answered for a page spinning in a loop.
    expect(stackFromText("\n    at screenSpin (clink://app/assets/index-4f2a.js:1:53)\n    at onCardButton (clink://app/assets/index-4f2a.js:2:26)\n    at clink://app/assets/index-4f2a.js:9:4"))
      .toBe("screenSpin (index-4f2a.js:1:53) ← onCardButton (index-4f2a.js:2:26) ← (anonymous) (index-4f2a.js:9:4)");
    // What it says to a page without the Document-Policy header, and nothing at all.
    expect(stackFromText("Website owner has not opted in for JS call stacks in crash reports.")).toBeNull();
    expect(stackFromText(undefined)).toBeNull();
  });
});

describe("what a hang leaves in the log", () => {
  it("says how long, and what was running", () => {
    expect(hangLine({ at: 0, ms: 4_230, stack: "buildProgram (main.cjs:1:8421)" }, true)).toBe("The app didn't respond for 4.2 s. It was running: buildProgram (main.cjs:1:8421)");
    expect(hangLine({ at: 0, ms: 48_000, stack: null }, false)).toBe("The app stopped responding and was closed after at least 48.0 s. Its stack couldn't be read.");
    expect(windowHangLine("screenSpin (index.js:1:53)")).toBe("The window stopped responding. It was running: screenSpin (index.js:1:53)");
    expect(hangNote("App", "x".repeat(400))).toHaveLength(300);
    expect(hangNote("Window", null)).toBe("Window stopped responding: stack unknown");
  });

  it("logs a hang the last run was closed in, once", () => {
    const data = folder();
    writeHang(hangFile(data), { at: 1_764_000_000_000, ms: 12_000, stack: "buildProgram (main.cjs:1:2)" });
    const lines: string[] = [];
    const watch = watchForHangs({ folder: data, script: path.join(data, "missing.cjs"), log: (line) => lines.push(line), report: () => {} });
    expect(watch.closedStuck).toEqual({ at: 1_764_000_000_000, ms: 12_000, stack: "buildProgram (main.cjs:1:2)" });
    expect(lines).toEqual(["The app stopped responding and was closed after at least 12.0 s. It was running: buildProgram (main.cjs:1:2)"]);
    expect(existsSync(hangFile(data))).toBe(false);
    expect(watchForHangs({ folder: data, script: path.join(data, "missing.cjs"), log: (line) => lines.push(line), report: () => {} }).closedStuck).toBeNull();
    expect(lines).toHaveLength(1);
  });

  it("logs a hang the app came out of when the worker says so, and reports a long one", async () => {
    const data = folder();
    // A stand-in for hangWorker.ts: it writes a 16 s hang down, as the real one does, and says it's over.
    const script = path.join(data, "worker.cjs");
    writeFileSync(script, `
      const { workerData, parentPort } = require("node:worker_threads");
      const fs = require("node:fs"), path = require("node:path");
      if (!(new BigInt64Array(workerData.beat)[0] > 0n)) throw new Error("no heartbeat");
      fs.mkdirSync(path.dirname(workerData.file), { recursive: true });
      fs.writeFileSync(workerData.file, JSON.stringify({ at: 1, ms: 16000, stack: "spin (main.cjs:1:9)" }));
      parentPort.postMessage("over");
      setInterval(() => {}, 1000);
    `);
    const lines: string[] = [], reports: Array<{ note: string; stack: string | null }> = [];
    const watch = watchForHangs({ folder: data, script, log: (line) => lines.push(line), report: (note, hang) => reports.push({ note, stack: hang.stack }) });
    await vi.waitFor(() => expect(lines).toEqual(["The app didn't respond for 16.0 s. It was running: spin (main.cjs:1:9)"]));
    expect(reports).toEqual([{ note: "App stopped responding: spin (main.cjs:1:9)", stack: "spin (main.cjs:1:9)" }]);
    expect(existsSync(hangFile(data))).toBe(false);
    watch.stop();
  });

  it("counts a hang still written down at quit as one the app came out of", () => {
    const data = folder();
    const script = path.join(data, "worker.cjs");
    writeFileSync(script, "setInterval(() => {}, 1000);");
    const lines: string[] = [];
    const watch = watchForHangs({ folder: data, script, log: (line) => lines.push(line), report: () => {} });
    mkdirSync(path.join(data, "logs"), { recursive: true });
    writeHang(hangFile(data), { at: 1, ms: 3_500, stack: null });
    watch.stop();
    expect(lines).toEqual(["The app didn't respond for 3.5 s. Its stack couldn't be read."]);
    expect(readHang(hangFile(data))).toBeNull();
  });

  it("writes suspend and resume state into shared memory for the worker", async () => {
    const data = folder();
    const seen = path.join(data, "seen");
    const script = path.join(data, "worker.cjs");
    writeFileSync(script, `
      const fs = require("node:fs");
      const { workerData } = require("node:worker_threads");
      const slots = new BigInt64Array(workerData.beat);
      const timer = setInterval(() => {
        if (Atomics.load(slots, ${SUSPEND_COUNT_SLOT}) === 1n && Atomics.load(slots, ${SUSPENDED_SLOT}) === 0n) {
          clearInterval(timer);
          fs.writeFileSync(${JSON.stringify(seen)}, "ok");
        }
      }, 10);
    `);
    const watch = watchForHangs({ folder: data, script, log: () => {}, report: () => {} });
    watch.suspend();
    watch.resume();
    await vi.waitFor(() => expect(existsSync(seen)).toBe(true));
    watch.stop();
  });

  it("ignores a hang file it can't read", () => {
    const data = folder();
    mkdirSync(path.join(data, "logs"), { recursive: true });
    writeFileSync(hangFile(data), "{not json");
    expect(readHang(hangFile(data))).toBeNull();
    writeFileSync(hangFile(data), JSON.stringify({ at: "yesterday" }));
    expect(readHang(hangFile(data))).toBeNull();
  });
});
