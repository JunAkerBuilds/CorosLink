// Hangs: when the app's main thread or its window stops responding, what it was running goes in the error log.
//
// The main thread can't log its own hang: it is the thing that's stuck. So it writes a heartbeat into shared memory
// twice a second, and a worker thread (hangWorker.ts) watches it. Past HANG_AFTER_MS without one, the worker pauses
// the main thread through Node's in-process inspector just long enough to read its JavaScript stack, lets it go, and
// writes the hang down (logs/hang.json). The main thread logs it once it runs again; when the app had to be force
// quit instead, the next launch logs it and sends it as a crash report (where those are on).
//
// A window that stops answering is caught by Electron's `unresponsive`; its stack comes from Chromium
// (`collectJavaScriptCallStack`, which needs the Document-Policy header on the app's pages: DOCUMENT_POLICY).
// No Electron imports here: the worker bundles this file too.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";

/** The main thread not answering for this long is a hang worth a line in the log. */
export const HANG_AFTER_MS = 3_000;
/** A hang this long, or one the app never came out of, also goes out as a crash report. */
export const REPORT_AFTER_MS = 15_000;
/** How often the main thread beats, and how often the worker looks. */
export const BEAT_MS = 500;
export const WATCH_MS = 1_000;
/** A gap this long between the worker's own looks means the computer slept, not that the app hung. */
export const SUSPEND_GAP_MS = 5_000;
/** Chromium hands a hung window's stack only to pages that ask for it (`collectJavaScriptCallStack`). */
export const DOCUMENT_POLICY = "include-js-call-stacks-in-crash-reports";
export const STACK_FEATURE = "DocumentPolicyIncludeJSCallStacksInCrashReports";

const MAX_STACK = 420;

/** A hang as the worker writes it down: when it began (wall clock), how long it has lasted, and the stack. */
export interface HangRecord { at: number; ms: number; stack: string | null }

/** Shared memory slots between the main thread and hangWorker.ts (BigInt64Array). */
export const BEAT_SLOT = 0;
export const SUSPENDED_SLOT = 1;
export const SUSPEND_COUNT_SLOT = 2;

/** Milliseconds on the clock both threads share: monotonic, and (on a Mac) stopped while the computer sleeps. */
export const clock = (): number => Number(process.hrtime.bigint() / 1_000_000n);

export interface StallStep {
  /** Uninterrupted silence since the main thread's last beat or the last wake, whichever is newer. */
  stalled: number;
  /** True while the computer is suspended or on the first tick after a suspend/sleep gap. */
  slept: boolean;
  /** Timestamp of the most recent wake (or -Infinity before any sleep). */
  wokeAt: number;
}

/** How long the main thread hasn't beaten, leaving out time the computer slept (via `powerMonitor` or a gap in looks). */
export class StallClock {
  private lastLook: number | null = null;
  private wokeAt = Number.NEGATIVE_INFINITY;
  private wasSuspended = false;
  private lastSuspendCount = 0;

  step(now: number, beat: number, suspended = false, suspendCount = 0): StallStep {
    const gap = this.lastLook !== null && now - this.lastLook > SUSPEND_GAP_MS;
    const counted = suspendCount !== this.lastSuspendCount;
    this.lastLook = now;
    this.lastSuspendCount = suspendCount;
    if (suspended) {
      this.wasSuspended = true;
      this.wokeAt = now;
      return { stalled: 0, slept: true, wokeAt: this.wokeAt };
    }
    const slept = gap || this.wasSuspended || counted;
    if (slept) {
      this.wasSuspended = false;
      this.wokeAt = now;
    }
    return { stalled: Math.max(0, now - Math.max(beat, this.wokeAt)), slept, wokeAt: this.wokeAt };
  }

  stalled(now: number, beat: number, suspended = false, suspendCount = 0): number {
    return this.step(now, beat, suspended, suspendCount).stalled;
  }
}

/** Tracks one open hang's duration without adding any sleep gaps that happen before the main thread recovers. */
export class HangSpan {
  private baseMs: number;
  private anchor: number;

  constructor(initialMs: number, anchor: number, sleptBeforeStart = false) {
    this.baseMs = sleptBeforeStart ? initialMs : 0;
    this.anchor = anchor;
  }

  tick(currentMs: number, now: number, lastBeat: number, stuckAt: number, step: StallStep, suspended: boolean): { ms: number; over: boolean } {
    if (step.slept) {
      this.baseMs = currentMs;
      this.anchor = step.wokeAt;
    }
    if (lastBeat !== stuckAt) {
      const extra = suspended ? 0 : Math.max(0, lastBeat - this.anchor);
      return { ms: Math.max(currentMs, this.baseMs + extra), over: true };
    }
    if (suspended || step.slept) return { ms: currentMs, over: false };
    return { ms: Math.max(currentMs, this.baseMs + Math.max(0, now - this.anchor)), over: false };
  }
}

export interface Frame { name: string; url: string; line?: number; column?: number }

/** One line for the log: `buildProgram (main.cjs:1:8421) ← update (main.cjs:1:9002) ← …`, innermost first. */
export function compactStack(frames: Frame[], max = MAX_STACK): string | null {
  const parts = frames.map((f) => {
    const file = f.url.replace(/[?#].*$/, "").split(/[\\/]/).pop() ?? "";
    const where = file ? ` (${file}${f.line ? `:${f.line}${f.column ? `:${f.column}` : ""}` : ""})` : "";
    return `${f.name || "(anonymous)"}${where}`;
  });
  if (!parts.length) return null;
  let out = parts[0].slice(0, max);
  for (const part of parts.slice(1)) {
    if (out.length + part.length + 3 > max) return `${out} ← …`;
    out += ` ← ${part}`;
  }
  return out;
}

/** The frames in a V8 stack as Chromium writes it ("    at fn (url:line:col)"), or null when there are none. */
export function stackFromText(text: unknown): string | null {
  if (typeof text !== "string") return null;
  const frames: Frame[] = [];
  for (const line of text.split("\n")) {
    const at = /^\s*at\s+(?:(.*?)\s+\()?(.*?)(?::(\d+))?(?::(\d+))?\)?\s*$/.exec(line);
    if (!at) continue;
    frames.push({ name: at[1] ?? "", url: at[2] ?? "", line: at[3] ? Number(at[3]) : undefined, column: at[4] ? Number(at[4]) : undefined });
  }
  return compactStack(frames);
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const running = (stack: string | null) => (stack ? ` It was running: ${stack}` : " Its stack couldn't be read.");

/** The log line for a hang: one the app came out of, or one it was closed in. */
export function hangLine(hang: HangRecord, cameBack: boolean): string {
  return cameBack
    ? `The app didn't respond for ${seconds(hang.ms)}.${running(hang.stack)}`
    : `The app stopped responding and was closed after at least ${seconds(hang.ms)}.${running(hang.stack)}`;
}

/** The crash report's short note for a hang (reports.ts keeps 300 characters). */
export const hangNote = (what: "App" | "Window", stack: string | null): string =>
  `${what} stopped responding: ${stack ?? "stack unknown"}`.slice(0, 300);

/** The log line for a window that stopped answering. */
export const windowHangLine = (stack: string | null): string => `The window stopped responding.${running(stack)}`;

export function readHang(file: string): HangRecord | null {
  try {
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<HangRecord>;
    if (typeof raw.at !== "number" || typeof raw.ms !== "number") return null;
    return { at: raw.at, ms: raw.ms, stack: typeof raw.stack === "string" ? raw.stack : null };
  } catch {
    return null;
  }
}

/** Written whole (a temporary file renamed over), so the main thread never reads half a hang. */
export function writeHang(file: string, hang: HangRecord): void {
  const temp = `${file}.tmp`;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(temp, JSON.stringify(hang));
    renameSync(temp, file);
  } catch { /* the hang goes unwritten; the app is no worse off */ }
}

export interface HangWatchHost {
  /** The app's data folder: the hang is written to logs/hang.json in it. */
  folder: string;
  /** The built worker (dist/main/hangWatch.cjs). Without it hangs aren't watched, as in unit tests. */
  script: string;
  log: (line: string) => void;
  /** A crash report, for a long hang the app came out of. One it never came out of is `closedStuck`. */
  report: (note: string, hang: HangRecord) => void;
  /** A debugger is attached (development): hangs are logged, but the main thread isn't paused to read its stack. */
  debugging?: boolean;
}

export interface HangWatch {
  /** The hang the last run was closed in, already logged here; the caller reports it once reports can go. */
  closedStuck: HangRecord | null;
  /** Pauses hang detection while the computer sleeps (`powerMonitor` `suspend`). */
  suspend(): void;
  /** Resumes hang detection once the computer wakes (`powerMonitor` `resume`). */
  resume(): void;
  stop(): void;
}

/** Starts watching the main thread for hangs, and logs one the last run was closed in. */
export function watchForHangs(host: HangWatchHost): HangWatch {
  const file = path.join(host.folder, "logs", "hang.json");
  const closedStuck = readHang(file);
  if (closedStuck) host.log(hangLine(closedStuck, false));
  rmSync(file, { force: true });
  const noop = { closedStuck, suspend: () => {}, resume: () => {}, stop: () => {} };
  if (!existsSync(host.script)) return noop;

  // The worker says when a hang is over; the hang itself is read from the file, so there's one account of it.
  const settle = () => {
    const hang = readHang(file);
    if (!hang) return;
    rmSync(file, { force: true });
    host.log(hangLine(hang, true));
    if (hang.ms >= REPORT_AFTER_MS) host.report(hangNote("App", hang.stack), hang);
  };
  const shared = new BigInt64Array(new SharedArrayBuffer(24));
  const tick = () => { Atomics.store(shared, BEAT_SLOT, BigInt(clock())); };
  tick();
  const timer = setInterval(tick, BEAT_MS);
  timer.unref();
  let worker: Worker;
  try {
    worker = new Worker(host.script, { workerData: { beat: shared.buffer, file, debugging: !!host.debugging } });
  } catch (error) {
    clearInterval(timer);
    host.log(`Hangs aren't being watched: ${error instanceof Error ? error.message : String(error)}`);
    return noop;
  }
  worker.unref();
  worker.on("message", settle);
  worker.on("error", (error) => host.log(`Hangs aren't being watched any more: ${error.message}`));
  return {
    closedStuck,
    suspend: () => {
      Atomics.store(shared, SUSPENDED_SLOT, 1n);
      Atomics.add(shared, SUSPEND_COUNT_SLOT, 1n);
    },
    resume: () => {
      tick();
      Atomics.store(shared, SUSPENDED_SLOT, 0n);
    },
    // Quitting means the main thread runs again: a hang still written down is one it came out of.
    stop: () => { clearInterval(timer); void worker.terminate(); settle(); },
  };
}
