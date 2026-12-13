// One GPX import. Only the main process owns the serialized route index and writes files.
import { parentPort, workerData } from "node:worker_threads";
import { prepareRoutes, type GpxRequest, type GpxResult } from "./routes";
import { RoutingProblem } from "./routing/net";

try {
  const routes = prepareRoutes(workerData as GpxRequest);
  parentPort!.postMessage({ routes } satisfies GpxResult);
} catch (error) {
  if (!(error instanceof RoutingProblem)) throw error;
  const { message, code, status } = error;
  parentPort!.postMessage({ message, code, status } satisfies GpxResult);
}
