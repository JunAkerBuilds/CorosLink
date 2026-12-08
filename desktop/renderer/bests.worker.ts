// Web Worker that computes per-activity personal bests off the screen thread during cold scans.
import { activityEfforts, type ActivityEffort, type EffortJob } from "@/data/sync/bests";

interface RequestMessage {
  id: number;
  jobs: readonly EffortJob[];
}

interface ResponseMessage {
  id: number;
  results: Record<string, ActivityEffort[]>;
}

self.onmessage = (event: MessageEvent<RequestMessage>) => {
  const { id, jobs } = event.data;
  const results: Record<string, ActivityEffort[]> = {};
  for (const job of jobs) results[job.id] = activityEfforts(job.activity, job.detail);
  const reply: ResponseMessage = { id, results };
  self.postMessage(reply);
};
