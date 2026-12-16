// A made-up athlete for the health cards' tests: 40 days and nights up to Thu 10 Dec 2026, 90 days of weigh-ins, the
// watch's goals and a body age.
// Deterministic (no randomness), so the numbers on the cards are the same every run.
import type { NativeDayVitals, NativeSleepNight } from "@/data/sync/native";
import { msToRef } from "@/data/sync/native";
import type { AthleteItems, Clock } from "./items";

const day = (key: string) => { const [year, month, d] = key.split("-").map(Number); return { year, month, day: d }; };
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const NOW = Date.UTC(2026, 11, 10, 9, 0);

export const FIXTURE_CLOCK: Clock = { nowMs: NOW, offsetMin: 0 };

export function healthFixture(options: { shortNight?: boolean } = {}): AthleteItems {
  const days: NativeDayVitals[] = [], nights: NativeSleepNight[] = [];
  for (let back = 40; back >= 0; back--) {
    const k = key(NOW - back * 86_400_000), wave = Math.sin(back / 3);
    days.push({ day: day(k), hrv: Math.round(58 + 4 * wave - (back < 3 && !options.shortNight ? 7 : 0)), restingHR: Math.round(49 + 1.5 * wave), steps: 8000 + Math.round(2500 * wave), exerciseMinutes: 35 + Math.round(10 * wave), calories: 560 + Math.round(80 * wave), stress: 30 + Math.round(12 * wave) });
    const minutes = back === 0 && options.shortNight ? 278 : 440 + Math.round(30 * wave);
    const bed = NOW - back * 86_400_000 - 9 * 3_600_000 - minutes * 60_000 + 15 * 60_000;
    const night: NativeSleepNight = { day: day(k), totalMinutes: minutes, score: 78 + Math.round(6 * wave), deepMinutes: 72, remMinutes: 91, lightMinutes: minutes - 178, awakeMinutes: 15, bedtime: msToRef(bed), wakeTime: msToRef(bed + (minutes + 15) * 60_000) };
    if (back === 0) {
      const stages = (["light", "deep", "light", "rem", "awake", "light", "deep", "rem", "light", "awake", "rem", "light"] as const);
      const step = (minutes + 15) / stages.length;
      night.stages = stages.map((stage, i) => ({ stage, start: msToRef(bed + i * step * 60_000), end: msToRef(bed + (i + 1) * step * 60_000) }));
    }
    nights.push(night);
  }
  const measurements = Array.from({ length: 30 }, (_, i) => ({ day: key(NOW - (89 - i * 3) * 86_400_000), weightKg: Math.round((73.6 - i * 0.04 + 0.25 * Math.sin(i)) * 10) / 10, bodyFatPct: 14.8 }));
  return {
    activities: [], details: {}, days, nights, energy: {}, fuelEntries: [], gymWorkouts: [], watchWorkouts: new Set(), exerciseNames: {}, routines: [], planned: [], measurements, memory: [], briefs: [],
    // The watch's daily goals, the phone's body age and the Fuel profile's age.
    watch: { goals: { steps: 10_000, exerciseMinutes: 30, calories: 600 } },
    body: { bodyAge: { value: 31, at: msToRef(NOW - 86_400_000) } },
    fuelProfile: { weightKg: 72.4, heightCm: 178, age: 34, sex: "male", goal: "maintain" },
  };
}
