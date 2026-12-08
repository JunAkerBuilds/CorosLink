// Runs cold personal-best scans off the screen thread in a lazy Web Worker (bests.worker.ts).
import { setBestsBatchRunner, type ActivityEffort, type EffortJob } from "@/data/sync/bests";

interface PendingRequest {
  resolve: (results: Record<string, ActivityEffort[]>) => void;
  reject: (error: Error) => void;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, PendingRequest>();

function failAll(reason: string): void {
  const error = new Error(reason);
  for (const req of pending.values()) req.reject(error);
  pending.clear();
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./bests.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (event: MessageEvent<{ id: number; results: Record<string, ActivityEffort[]> }>) => {
    const req = pending.get(event.data.id);
    if (!req) return;
    pending.delete(event.data.id);
    req.resolve(event.data.results);
  };
  w.onerror = (event) => failAll(event.message || "bests worker failed");
  w.onmessageerror = () => failAll("bests worker message error");
  worker = w;
  return w;
}

function runBatch(jobs: readonly EffortJob[]): Promise<Record<string, ActivityEffort[]>> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    try {
      getWorker().postMessage({ id, jobs });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** Registers the Web Worker runner when Web Workers are available in the renderer. */
export function installBestsWorker(): void {
  if (typeof Worker !== "undefined") setBestsBatchRunner(runBatch);
}
