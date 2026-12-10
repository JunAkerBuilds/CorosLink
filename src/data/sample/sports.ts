/**
 * The Sports pages for the sample athlete: the same maths as a synced athlete's, run over the sample activities,
 * with the canvas's readings where the sample has no recordings or history to work them out from.
 */
import { SAMPLE_TODAY } from "@/data/core";
import { isMissing, type Sports } from "@/data/sports";
import { dateToRef, type NativeActivity, type NativeSport } from "@/data/sync/native";
import { sportsFromItems } from "@/data/sync/sports";
import { SAMPLE_ACTIVITIES, SAMPLE_THRESHOLDS } from "./activities";
import { sampleBiggestClimb, samplePredictionTrend } from "./sportsReadings";

const NATIVE: Record<string, NativeSport> = { Run: "run", Ride: "bike", Swim: "poolSwim", Strength: "strength", Other: "other" };

/** The sample athlete's activities as the phone would sync them. */
export function sampleSportActivities(): NativeActivity[] {
  return SAMPLE_ACTIVITIES.map((a) => ({
    id: a.id, name: a.name, sport: NATIVE[a.sport] ?? "other", start: dateToRef(new Date(a.start)),
    distanceMeters: a.distanceM ?? undefined, durationSeconds: a.durationS, averageHR: a.avgHr ?? undefined,
    elevationGain: a.elevationGainM ?? undefined, trainingLoad: a.load ?? undefined,
  }));
}

/** The sample athlete's evening. */
export const sampleSportsNow = (): Date => new Date(SAMPLE_TODAY.getFullYear(), SAMPLE_TODAY.getMonth(), SAMPLE_TODAY.getDate(), 20, 0);

export function sampleSports(): Sports {
  const activities = sampleSportActivities(), now = sampleSportsNow();
  const sports = sportsFromItems({
    activities, details: [], gym: [], planned: [],
    training: { thresholdHr: SAMPLE_THRESHOLDS.hr, ftp: SAMPLE_THRESHOLDS.ftp, maxHr: SAMPLE_THRESHOLDS.maxHr },
    body: { weightKg: SAMPLE_THRESHOLDS.weightKg },
  }, now);
  const { run, ride } = sports;
  return {
    ...sports,
    run: run && !isMissing(run.engine) ? { ...run, engine: { ...run.engine, trend: run.engine.trend ?? samplePredictionTrend() } } : run,
    ride: ride && !isMissing(ride.climb) ? { ...ride, climb: { ...ride.climb, biggest: ride.climb.biggest ?? sampleBiggestClimb() } } : ride,
  };
}
