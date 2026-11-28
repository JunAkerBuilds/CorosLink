// An activity's detail from its FIT file, off the main thread (activities/corosImport.ts). Built beside the main
// process as activityFit.cjs by scripts/build-main.mjs.
import { parentPort } from "node:worker_threads";
import { detailFromFit } from "./duplicates";

export interface FitDetailRequest { fit: Uint8Array; sport: string; thresholdHR?: number }
export type FitDetailResponse = { detail: Record<string, unknown> | null };

parentPort?.on("message", (message: FitDetailRequest) => {
  parentPort!.postMessage({ detail: detailFromFit(message.fit, message.sport, message.thresholdHR) } satisfies FitDetailResponse);
});
