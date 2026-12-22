import { afterEach, describe, expect, it } from "vitest";
import { useUnitsNow } from "./units";
import { corosWorkoutId, intensityLabel, parseCorosWorkoutId } from "./hubWorkout";

describe("helpers", () => {
  afterEach(() => useUnitsNow("metric"));
  it("labels targets", () => {
    expect(intensityLabel({ kind: "power", low: 200, high: 240 })).toBe("Power 200–240 W");
    expect(intensityLabel({ kind: "rpe", low: 7 })).toBe("RPE 7");
    expect(intensityLabel({ kind: "kept" })).toBe("COROS target");
    expect(intensityLabel({ kind: "heartRatePercent", basis: "maxHr", low: 71, high: 80 })).toBe("71–80 % Max Heart Rate");
    expect(intensityLabel({ kind: "heartRatePercent", basis: "reserve", low: 85, high: 88 })).toBe("85–88 % Heart Rate Reserve");
    expect(intensityLabel({ kind: "heartRatePercent", basis: "lthr", low: 96, high: 102 })).toBe("96–102 % Lactate Threshold HR");
    expect(intensityLabel({ kind: "thresholdPacePercent", low: 95, high: 108 })).toBe("95–108 % Threshold Pace");
    expect(intensityLabel({ kind: "effortPacePercent", low: 88, high: 94 })).toBe("88–94 % Effort Pace");
    expect(intensityLabel({ kind: "effortPace", low: 250, high: 265 })).toBe("Effort Pace 4:10–4:25 /km");
    expect(intensityLabel({ kind: "pace", low: 270, high: 280 })).toBe("Pace 4:30–4:40 /km");
    expect(intensityLabel({ kind: "pace", low: 270 })).toBe("Pace 4:30 /km");
    expect(intensityLabel({ kind: "ftpPercent", low: 91, high: 105 })).toBe("91–105 % FTP");
    expect(intensityLabel({ kind: "grade", grade: "5.10a" })).toBe("5.10a");
    expect(intensityLabel({ kind: "grade", grade: "6A", gradeSystem: "font" })).toBe("6A (font)");
    expect(intensityLabel({ kind: "grade", gradeOffset: 0 })).toBe("Onsight grade");
    expect(intensityLabel({ kind: "grade", gradeOffset: -2 })).toBe("Onsight −2");
  });
  it("labels speed and weight targets in the shown units", () => {
    expect(intensityLabel({ kind: "speed", low: 25, high: 30 })).toBe("Speed 25–30 km/h");
    expect(intensityLabel({ kind: "weight", low: 20 })).toBe("Weight 20 kg");
    useUnitsNow("imperial");
    expect(intensityLabel({ kind: "speed", low: 25, high: 30 })).toBe("Speed 15.5–18.6 mph");
    expect(intensityLabel({ kind: "weight", low: 20 })).toBe("Weight 44.1 lb");
    expect(intensityLabel({ kind: "power", low: 200, high: 240 })).toBe("Power 200–240 W");
  });
  it("builds and parses entry IDs", () => {
    expect(parseCorosWorkoutId(corosWorkoutId("2026-11-20", "12-a"))).toEqual({ day: "2026-11-20", idInPlan: "12-a" });
    expect(parseCorosWorkoutId("w-abc")).toBeNull();
  });
});
