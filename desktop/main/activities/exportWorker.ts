// Activity files made off the main thread (activities/exporter.ts): decoding a FIT file and writing hours of samples
// as XML or CSV takes far longer than a frame. Built beside the main process as activityExport.cjs by
// scripts/build-main.mjs.
import { parentPort } from "node:worker_threads";
import { exportBytes, formatsFor, recordingOf, type ExportActivity, type ExportFormat, type ExportSource } from "./exportFormats";

export type ExportRequest =
  | { n: number; op: "formats"; source: ExportSource; activity: ExportActivity }
  | { n: number; op: "file"; format: ExportFormat; source: ExportSource; activity: ExportActivity };
export type ExportResponse = { n: number; formats?: ExportFormat[]; full?: boolean; bytes?: Uint8Array | null; error?: string };

/** What one request answers; the same in the worker and, when there is no worker, in this process. */
export function answerExport(request: ExportRequest): ExportResponse {
  try {
    if (request.op === "formats") {
      const recording = recordingOf(request.source, request.activity);
      return { n: request.n, formats: formatsFor(recording), full: request.source.kind === "fit" };
    }
    return { n: request.n, bytes: exportBytes(request.format, request.source, request.activity) };
  } catch (e) {
    return { n: request.n, error: e instanceof Error ? e.message : String(e) };
  }
}

parentPort?.on("message", (request: ExportRequest) => {
  const response = answerExport(request);
  parentPort!.postMessage(response, response.bytes ? [response.bytes.buffer as ArrayBuffer] : []);
});
