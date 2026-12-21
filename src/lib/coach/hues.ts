// The one colour map Coach's cards use, from the iPhone app (Restructure canvas, CK2System): run mint, ride blue,
// swim sky, strength pink, HYROX orange, climbing coral; a workout's warm-up gold, cool-down blue, rest grey.
// A card is drawn in its sport's colour whatever colour it was saved with, so older cards follow the map too.
import type { CoachHue } from "@/data/coach";
import type { HubSport } from "@/data/hub";

export const SPORT_HUE: Record<HubSport, CoachHue> = {
  run: "mint", trailRun: "grass", bike: "blue", swim: "sky", strength: "pink", hyrox: "orange", xcSki: "cyan", indoorClimb: "coral", bouldering: "coral",
};

/** The families the week and plan views group sports into. */
export const FAMILY_HUE: Record<string, CoachHue> = { run: "mint", walk: "lime", hike: "coral", ride: "blue", swim: "sky", strength: "pink", other: "gold" };

/** A plan's sports, by the names plans use for them. */
export const PLAN_SPORT_HUE: Record<string, CoachHue> = { ...SPORT_HUE, ride: "blue" };

/** A step's colour by its kind: warm-up gold, cool-down blue (sky on a ride, which is blue already), rest grey. */
export function stepHue(kind: "warmup" | "cooldown" | "rest" | "recovery" | "work", sport: CoachHue): CoachHue {
  if (kind === "warmup") return "gold";
  if (kind === "cooldown") return sport === "blue" ? "sky" : "blue";
  if (kind === "rest" || kind === "recovery") return "grey";
  return sport;
}
