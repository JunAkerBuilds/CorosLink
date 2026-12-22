// A sync's workouts as items, off the main thread (workoutsJob.ts). Built beside the main process as
// watchWorkouts.cjs by scripts/build-main.mjs.
import { parentPort } from "node:worker_threads";
import { readWorkouts, type WorkoutsMessage, type WorkoutsRequest } from "./workoutsJob";

const post = (message: WorkoutsMessage) => parentPort!.postMessage(message);

parentPort?.on("message", (request: WorkoutsRequest) => {
  post({ result: readWorkouts(request, () => post({ workout: true })) });
});
