// The hang watch's worker thread (hangWatch.ts, built as dist/main/hangWatch.cjs). Once a second it looks at the main
// thread's heartbeat; when that has stopped for HANG_AFTER_MS it reads the main thread's JavaScript stack and keeps the
// hang written down (logs/hang.json) until the heartbeat comes back, then tells the main thread.
import { Session } from "node:inspector";
import { parentPort, workerData } from "node:worker_threads";
import { clock, compactStack, HANG_AFTER_MS, StallClock, WATCH_MS, writeHang, type Frame, type HangRecord } from "./hangWatch";

/** The main thread answers the inspector between two JavaScript steps; one stuck in native code never does. */
const READ_WITHIN_MS = 2_000;
const LET_GO_WITHIN_MS = 1_000;

const { beat: shared, file, debugging } = workerData as { beat: SharedArrayBuffer; file: string; debugging: boolean };
const beat = new BigInt64Array(shared);
const lastBeat = () => Number(Atomics.load(beat, 0));
const stalls = new StallClock();
let hang: HangRecord | null = null;
/** The last beat before the hang: it changes the moment the main thread runs again. */
let stuckAt = 0;
let reading = false;

setInterval(() => {
  const now = clock(), last = lastBeat();
  const stalled = stalls.stalled(now, last);
  if (hang) {
    if (last !== stuckAt) {
      hang.ms = Math.max(hang.ms, last - stuckAt);
      writeHang(file, hang);
      hang = null;
      parentPort?.postMessage("over");
    } else {
      hang.ms = Math.max(hang.ms, stalled);
      writeHang(file, hang);
    }
    return;
  }
  if (reading || stalled < HANG_AFTER_MS) return;
  reading = true;
  stuckAt = last;
  void readMainStack().then((stack) => {
    reading = false;
    // Running again by the time its stack came back: the stack is of whatever ran next, not of the hang.
    const still = lastBeat() === stuckAt;
    hang = { at: Date.now() - stalled, ms: Math.max(stalled, clock() - stuckAt), stack: still ? stack : null };
    writeHang(file, hang);
  });
}, WATCH_MS);

/**
 * The main thread's stack, read by pausing it through the inspector and letting it go at once. Pause is asked only
 * once the main thread has answered Debugger.enable, so one stuck in native code is never left with a pause to take
 * later; disconnecting turns the debugger off again either way.
 */
function readMainStack(): Promise<string | null> {
  if (debugging) return Promise.resolve(null);
  return new Promise((resolve) => {
    const session = new Session();
    try { session.connectToMainThread(); } catch { resolve(null); return; }
    const scripts = new Map<string, string>();
    let settled = false, gone = false;
    const letGo = (stack: string | null) => {
      if (gone) return;
      gone = true;
      try { session.disconnect(); } catch { /* already gone */ }
      resolve(stack);
    };
    const done = (stack: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const fallback = setTimeout(() => letGo(stack), LET_GO_WITHIN_MS);
      session.post("Debugger.resume", () => { clearTimeout(fallback); letGo(stack); });
    };
    const timer = setTimeout(() => done(null), READ_WITHIN_MS);
    session.on("Debugger.scriptParsed", ({ params }) => { if (params.url) scripts.set(params.scriptId, params.url); });
    session.once("Debugger.paused", ({ params }) => {
      const frames: Frame[] = params.callFrames.map((f) => ({
        name: f.functionName, url: f.url || scripts.get(f.location.scriptId) || "",
        line: f.location.lineNumber + 1, column: (f.location.columnNumber ?? 0) + 1,
      }));
      done(compactStack(frames));
    });
    session.post("Debugger.enable", (error) => {
      if (error) done(null);
      else if (!settled) session.post("Debugger.pause");
    });
  });
}
