// A distance recording has two clocks. Elapsed time keeps every stop (personal records and file timestamps).
// Workout time excludes timer pauses, but keeps rests with the timer running, even at zero distance or speed.
export interface SampleClocks {
  elapsedS?: readonly unknown[];
  timerS?: readonly unknown[];
}

/** A complete, monotone sample clock in seconds from the first record. Don't bridge a corrupt clock like a sensor dropout. */
export function sampleClock(values: unknown, n: number): number[] | null {
  if (!Array.isArray(values) || n < 2 || values.length !== n) return null;
  const time: number[] = [];
  for (const t of values) {
    if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || (time.length && t < time[time.length - 1])) return null;
    time.push(t);
  }
  if (time[n - 1] === time[0]) return null;
  return time[0] === 0 ? time : time.map((t) => t - time[0]);
}

/** Timer seconds cannot advance faster than elapsed seconds. Allow for the copy's 0.1 s rounding. */
export function sampleTimer(clocks: SampleClocks, n: number, elapsed = sampleClock(clocks.elapsedS, n)): number[] | null {
  const timer = sampleClock(clocks.timerS, n);
  if (timer && elapsed && timer.some((t, i) => i > 0 && t - timer[i - 1] > elapsed[i] - elapsed[i - 1] + 0.101)) return null;
  return timer;
}

/**
 * Prefer the FIT timer. Older details have only elapsed timestamps and a workout duration. Use the difference
 * as a pause budget, taking it out of unusually long gaps first. Never remove an ordinary stationary stretch
 * just because distance didn't advance. Without a recorded clock the caller keeps its legacy fallback.
 */
export function workoutClock(clocks: SampleClocks, n: number, durationS?: number | null): number[] | null {
  const elapsed = sampleClock(clocks.elapsedS, n);
  const timer = sampleTimer(clocks, n, elapsed);
  if (timer) return timer;
  if (!elapsed || !durationS || !Number.isFinite(durationS) || durationS <= 0 || durationS >= elapsed[n - 1]) return elapsed;
  const gaps = elapsed.slice(1).map((t, i) => t - elapsed[i]);
  const positive = gaps.filter((dt) => dt > 0).sort((a, b) => a - b);
  const step = positive[Math.floor((positive.length - 1) / 2)];
  const excess = gaps.map((dt) => dt > step * 2 ? dt - step : 0);
  const total = excess.reduce((a, b) => a + b, 0);
  const share = total ? Math.min(1, (elapsed[n - 1] - durationS) / total) : 0;
  const out = [0];
  for (let i = 0; i < gaps.length; i++) out.push(out[i] + gaps[i] - excess[i] * share);
  // Round-off and any remaining unlocated pause are shared proportionally.
  return out[n - 1] === durationS ? out : out.map((t) => t / out[n - 1] * durationS);
}

/** Best power counts moving seconds only. A missing distance gives no evidence that the athlete stopped. */
export function movingTimer(x: readonly (number | null)[], time: readonly number[]): number[] {
  const moving = [0];
  for (let i = 1; i < time.length; i++) {
    const a = x[i - 1], b = x[i];
    moving.push(moving[i - 1] + (a != null && b != null && b === a ? 0 : time[i] - time[i - 1]));
  }
  return moving;
}

/** First crossing of an interior marker. Resting right on it counts towards the next split. */
export function timeAtDistance(x: readonly number[], time: readonly number[], metres: number): number {
  const last = x.length - 1;
  if (metres <= x[0]) return time[0];
  if (metres >= x[last]) return time[last];
  let lo = 0, hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (x[mid] < metres) lo = mid; else hi = mid;
  }
  return time[lo] + (time[hi] - time[lo]) * ((metres - x[lo]) / (x[hi] - x[lo]));
}

/** Match the selected unit on every full lap, allowing watch rounding and a shorter final lap. */
export function lapsMatchStep(laps: readonly { distanceM?: number | null; durationS: number }[], step: number): boolean {
  if (!laps.length || !(step > 0)) return false;
  return laps.every((l, i) => {
    const m = l.distanceM;
    if (m == null || !(m >= 0) || !Number.isFinite(l.durationS) || !(l.durationS > 0)) return false;
    return Math.abs(m - step) <= Math.min(30, step * 0.02) || (i > 0 && i === laps.length - 1 && m < step);
  });
}
