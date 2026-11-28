// Reads a run's COROS MCP health answers off the main thread (corosHealth.ts); built to dist/main/corosHealth.cjs.
import { parentPort } from "node:worker_threads";
import { parseHealthAnswers, type HealthAnswer, type ParsedHealth } from "./corosHealthParse";

export type HealthWorkerRequest = HealthAnswer[];
export type HealthWorkerResponse = ParsedHealth | { error: string };

parentPort?.on("message", (answers: HealthWorkerRequest) => {
  try {
    parentPort!.postMessage(parseHealthAnswers(answers) satisfies HealthWorkerResponse);
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies HealthWorkerResponse);
  }
});
