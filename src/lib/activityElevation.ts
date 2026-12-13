import type { NativeActivity } from "@/data/sync/native";

// Match TrainingInsights before the activity list groups treadmill and trail runs together.
// Keep the watch's raw measurements intact for sync, exports and reprocessing.
export function supportsElevation({ sport, sportCode }: Pick<NativeActivity, "sport" | "sportCode">): boolean {
  switch (sport) {
    case "poolSwim": case "openWater": case "indoorRun": case "indoorBike": case "strength": return false;
    case "row": return sportCode !== 701;
    case "cardio":
    case "other": // Older imports used "other" for elliptical, yoga, Pilates and boxing.
      return ![400, 901, 903, 904, 905, 906].includes(sportCode ?? -1);
    default: return true;
  }
}

export function climbOf(activity: NativeActivity): number | null {
  const gain = activity.elevationGain;
  return supportsElevation(activity) && typeof gain === "number" && Number.isFinite(gain) && gain >= 1 ? gain : null;
}
