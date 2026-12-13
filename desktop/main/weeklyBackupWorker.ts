import { parentPort, workerData } from "node:worker_threads";
import { weeklyBackup, type BackupJob } from "./weeklyBackup";

void weeklyBackup(workerData as BackupJob).then(
  () => parentPort?.postMessage({ ok: true }),
  (error) => parentPort?.postMessage({ ok: false, error: String(error) }),
);
