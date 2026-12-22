// A sync's workouts, made off the main thread: decoding the sport-record file, writing and reading each FIT file and
// building the details takes seconds after a long gap or a first pairing. Built beside the main process as
// watchWorkouts.cjs (workoutsWorker.ts) by scripts/build-main.mjs.
import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { canonical } from "@/data/sync/canonical";
import { CorosError } from "./bytes";
import { Kept } from "./kept";
import { workoutItems } from "./workouts";

export interface WorkoutsRequest {
  /** The sport-record file. */
  file: Uint8Array;
  /** The folder `Kept` keeps the FIT files and the ids already sent in. */
  folder: string;
  thresholdHR?: number;
}

export interface WorkoutsResult {
  /** Bodies as canonical JSON, ready to hand back. */
  items: { collection: string; id: string; body: string }[];
  count: number;
  /** The ids sent, this sync's included. Not saved here: the caller does once the sync is through. */
  details: string[];
}

/** `workout` after each workout, so the caller can tell slow from stuck; then `result`. */
export type WorkoutsMessage = { workout: true } | { result: WorkoutsResult };

/** Makes the items in this thread, keeping each new FIT file. `alive` false stops the worker between workouts. */
export type MakeWorkouts = (request: WorkoutsRequest, alive?: () => boolean) => Promise<WorkoutsResult>;

/** How long one workout (or decoding the file) may take. */
const WORKOUT_TIMEOUT_MS = 60_000;

export function readWorkouts(request: WorkoutsRequest, each?: () => void): WorkoutsResult {
  const kept = new Kept(request.folder);
  const made = workoutItems(request.file, {
    hasFit: (id) => kept.hasFit(id),
    readFit: (id) => kept.read(kept.fitFile(id)),
    writeFit: (id, bytes) => kept.write(kept.fitFile(id), bytes),
    details: kept.details(),
  }, request.thresholdHR, each);
  return { ...made, items: made.items.map((i) => ({ collection: i.collection, id: i.id, body: canonical(i.body) })) };
}

/**
 * `readWorkouts` in a worker thread; in-process when the worker isn't built or can't start. Rejects when the worker
 * fails, stops, or is stuck on one workout, and when `alive` turns false; the worker has ended by then, so it writes
 * nothing after.
 */
export function workoutsInWorker(script: string, timeoutMs = WORKOUT_TIMEOUT_MS): MakeWorkouts {
  return async (request, alive = () => true) => {
    if (!existsSync(script)) return readWorkouts(request);
    let worker: Worker;
    try { worker = new Worker(script); } catch { return readWorkouts(request); }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<WorkoutsResult>((resolve, reject) => {
        const wait = () => {
          clearTimeout(timer);
          timer = setTimeout(() => reject(new CorosError("Reading the workouts took too long.")), timeoutMs);
        };
        wait();
        worker.on("message", (message: WorkoutsMessage) => {
          if ("result" in message) resolve(message.result);
          else if (!alive()) reject(new CorosError("The watch disconnected. Keep it nearby and reconnect."));
          else wait();
        });
        worker.once("error", reject);
        worker.once("exit", () => reject(new CorosError("The workout reader stopped.")));
        worker.postMessage(request);
      });
    } finally {
      clearTimeout(timer);
      await worker.terminate();
    }
  };
}
