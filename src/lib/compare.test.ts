import { describe, expect, it } from "vitest";
import type { StrengthExercise, SwimData } from "@/data/activities";
import { swimSets } from "@/lib/activityDetail";
import {
  aheadBehind, bestIndex, bestPower, betterEachTime, change, compareHref, daysBetween, filterCandidates, heartRateWinner, idsFrom, liftKey, liftNumbers, mainSwimSet, matchLifts,
  matchSwimSets, meanByPart, metresPerBeat, movingClock, pairSplits, bestEfforts, flatPace, paceAtHeartRate, paceByPart, paceInZones, secondHalfFade, sharedHeartRate, raceAt, repSpread, sameLiftOrder, spanSeconds, suggestions, within, withoutStops, type Candidate,
} from "./compare";
import { metresBetween, routeMatcher, routeOverlap, sameRoute, similarDistance, type LatLon } from "./routeMatch";

describe("change", () => {
  it("gives the difference and who did better", () => {
    expect(change(2294.52, 2320.31, "lower")).toEqual({ diff: 2294.52 - 2320.31, winner: "this" });
    expect(change(179, 187, "higher").winner).toBe("other");
    expect(change(187, 179, "higher").winner).toBe("this");
  });
  it("calls it about the same within the margin, and never marks a measure with no better way", () => {
    expect(change(158, 157, "lower", 1).winner).toBe("same");
    expect(change(142, 145, "lower", 1).winner).toBe("this");
    expect(change(98, 104, "none").winner).toBe("same");
    expect(change(98, 104, "none").diff).toBe(-6);
  });
});

/** A steady course: `speed` m/s from the start, sampled every second for `seconds`. */
const steady = (speed: number, seconds: number) => {
  const time = Array.from({ length: seconds + 1 }, (_, i) => i);
  return { time, dist: time.map((s) => s * speed) };
};

describe("ahead or behind", () => {
  it("is the other's time to each place less this one's, over the distance both covered", () => {
    // 8.02 km in 2294.52 s against 8.00 km in 2320 s, as on the canvas: 32 s ahead at 8 km.
    const now = { dist: [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 8020], time: [0, 306, 609, 884, 1158, 1431, 1706, 1996, 2288, 2294.52] };
    const was = { dist: [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000], time: [0, 308, 613, 891, 1167, 1444, 1723, 2020, 2320] };
    const r = aheadBehind(now, was, 9)!;
    expect(r.at).toEqual([0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000]);
    expect(r.gap).toEqual([0, 2, 4, 7, 9, 13, 17, 24, 32]);
  });
  it("is null when either has no distance", () => {
    expect(aheadBehind({ dist: [0, 0], time: [0, 10] }, steady(3, 10))).toBeNull();
  });
  it("races both at the same moment", () => {
    const r = raceAt(steady(4, 600), steady(3.5, 600), 300);
    expect(r).toEqual({ now: 1200, was: 1050, lead: 150 });
  });
  it("times a stretch", () => expect(spanSeconds(steady(4, 600), 400, 1200)).toBe(200));
});

describe("best power", () => {
  it("holds a steady effort at every duration the ride lasted", () => {
    const time = Array.from({ length: 601 }, (_, i) => i);
    const out = bestPower(time, time.map(() => 200), [5, 300, 600, 1200]);
    expect(out).toEqual([200, 200, 200, null]);
  });
  it("finds the hardest stretch of each length", () => {
    const time = Array.from({ length: 601 }, (_, i) => i);
    // 400 W from 100 s to 130 s, 200 W the rest.
    const power = time.map((s) => (s >= 100 && s < 130 ? 400 : 200));
    const [five, thirty, minute] = bestPower(time, power, [5, 30, 60]);
    expect(five).toBe(400);
    expect(thirty).toBe(400);
    expect(minute).toBe(300);
  });
  it("counts a long stop as no power", () => {
    // Two minutes at 300 W, a ten-minute stop, two more at 300 W: the best 10 minutes can't hold 300 W.
    const time = [...Array.from({ length: 121 }, (_, i) => i), ...Array.from({ length: 121 }, (_, i) => 720 + i)];
    const ten = bestPower(time, time.map(() => 300), [600])[0]!;
    expect(ten).toBeLessThan(150);
  });
});

describe("splits", () => {
  const row = (label: string, durationS: number, partial = false) => ({ label, durationS, partial });
  it("pairs whole splits by place and adds them up", () => {
    const now = [row("1", 306), row("2", 303), row("3", 275), row("0.02", 6.52, true)];
    const was = [row("1", 308), row("2", 305), row("3", 278)];
    const { rows, total } = pairSplits(now, was);
    expect(rows.map((r) => r.diff)).toEqual([-2, -2, -3]);
    expect(total).toEqual({ label: "3", now: 884, was: 891, diff: -7 });
  });
  it("has no total with nothing to pair", () => expect(pairSplits([row("0.4", 100, true)], [row("1", 300)]).total).toBeNull());
});

describe("strength", () => {
  const bench: StrengthExercise = { name: "Bench press", sets: [{ weightKg: 60, reps: 8, seconds: null, endS: null, warmUp: true }, { weightKg: 72.5, reps: 6, seconds: null, endS: null }, { weightKg: 77.5, reps: 5, seconds: null, endS: null }, { weightKg: 72.5, reps: 6, seconds: null, endS: null }] };
  it("reads the top set, the estimated one-rep max and the working volume", () => {
    const n = liftNumbers(bench);
    expect(n.top).toMatchObject({ weightKg: 72.5, reps: 6 });
    expect(n.oneRepMax).toBe(90.5);
    expect(n.volumeKg).toBe(72.5 * 6 * 2 + 77.5 * 5);
    expect(n.sets).toBe(3);
    expect(n.reps).toBe(17);
  });
  it("matches exercises by name, this workout's order first", () => {
    const was: StrengthExercise[] = [
      { name: "barbell  row", sets: [{ weightKg: 67.5, reps: 8, seconds: null, endS: null }] },
      { name: "Bench-Press", sets: [{ weightKg: 75, reps: 5, seconds: null, endS: null }] },
      { name: "Face pull", sets: [{ weightKg: 20, reps: 15, seconds: null, endS: null }] },
    ];
    const now: StrengthExercise[] = [bench, { name: "Barbell row", sets: [{ weightKg: 70, reps: 8, seconds: null, endS: null }] }, { name: "Pull-up", bodyweight: true, sets: [{ weightKg: 10, reps: 6, seconds: null, endS: null }] }];
    const pairs = matchLifts(now, was);
    expect(pairs.map((p) => [p.name, !!p.now, !!p.was])).toEqual([["Bench press", true, true], ["Barbell row", true, true], ["Pull-up", true, false], ["Face pull", false, true]]);
    expect(pairs[0].was?.oneRepMax).toBe(87.5);
    expect(pairs[2].bodyweight).toBe(true);
    expect(liftKey("Bench-Press")).toBe(liftKey("bench press "));
    expect(sameLiftOrder(now, was)).toBe(false);
    expect(sameLiftOrder(now, [...now])).toBe(true);
  });
});

describe("swim sets", () => {
  /** Lengths of a 25 m pool: `[count, seconds a length, rest after each rep, lengths a rep]`. */
  const pool = (blocks: [number, number, number, number][]): SwimData => {
    const lengths: SwimData["lengths"] = [];
    for (const [reps, sec, rest, per] of blocks) {
      for (let r = 0; r < reps; r++) for (let k = 0; k < per; k++) lengths.push({ stroke: "Freestyle", seconds: sec, strokes: 13, restAfterS: k === per - 1 ? rest : 0 });
    }
    return { poolM: 25, lengths };
  };
  it("lines up the same sets and pairs what's left by place", () => {
    const now = swimSets(pool([[1, 29, 30, 12], [8, 27, 15, 4], [1, 25, 0, 8]]));
    const was = swimSets(pool([[1, 30, 30, 12], [8, 28, 15, 4], [1, 26, 0, 2]]));
    const pairs = matchSwimSets(now, was);
    expect(pairs.map((p) => p.alike)).toEqual([true, true, false]);
    expect(pairs[2].now?.distanceM).toBe(200);
    expect(pairs[2].was?.distanceM).toBe(50);
    expect(mainSwimSet(now)).toBe(1);
    expect(now[1].avgRepS).toBe(108);
    expect(repSpread(now[1])).toBe(0);
  });
  it("leaves a set with no twin and nothing beside it alone", () => {
    const now = swimSets(pool([[8, 27, 15, 4]]));
    const was = swimSets(pool([[1, 30, 30, 12], [8, 28, 15, 4]]));
    const pairs = matchSwimSets(now, was);
    expect(pairs.map((p) => [!!p.now, !!p.was, p.alike])).toEqual([[false, true, false], [true, true, true]]);
  });
});

describe("picking", () => {
  const c = (id: string, start: string, sameRoute: boolean, similar: boolean): Candidate => ({ id, start, name: id, distanceM: 8000, durationS: 2300, sameRoute, similar });
  const list = [
    c("b6", "2026-11-18T18:10", false, false),
    c("b1", "2026-11-05T07:38", true, true),
    c("b2", "2026-10-15T07:30", true, true),
    c("b5", "2026-10-12T07:00", false, true),
    c("b4", "2025-11-20T07:40", true, true),
    c("later", "2026-11-25T07:40", true, true),
  ];
  it("suggests the last time on the route, a year before, and the same distance elsewhere", () => {
    expect(suggestions("2026-11-19T07:42", list)).toEqual([{ id: "b1", why: "lastRoute" }, { id: "b4", why: "yearAgo" }, { id: "b5", why: "sameDistance" }]);
  });
  it("makes up three from the last ones before it", () => {
    expect(suggestions("2026-11-19T07:42", list.map((x) => ({ ...x, sameRoute: false, similar: false })))).toEqual([{ id: "b6", why: "before" }, { id: "b1", why: "before" }, { id: "b2", why: "before" }]);
  });
  it("filters and searches, newest first", () => {
    expect(filterCandidates(list, "route", "", (s) => s).map((x) => x.id)).toEqual(["later", "b1", "b2", "b4"]);
    expect(filterCandidates(list, "distance", "2026-10", (s) => s).map((x) => x.id)).toEqual(["b2", "b5"]);
    expect(filterCandidates(list, "all", "B6", (s) => s).map((x) => x.id)).toEqual(["b6"]);
  });
  it("counts days by the calendar", () => {
    expect(daysBetween("2026-11-05T23:50", "2026-11-19T00:10")).toBe(14);
    expect(daysBetween("2026-03-28T08:00", "2026-03-30T08:00")).toBe(2);
  });
  it("reads ids from the address and writes them back", () => {
    expect(idsFrom("a,b,a,%2Fc,,d,e")).toEqual(["a", "b", "/c", "d"]);
    expect(idsFrom(null)).toEqual([]);
    expect(idsFrom(compareHref(["x y", "z"]).split("ids=")[1])).toEqual(["x y", "z"]);
  });
});

describe("several on one route", () => {
  it("marks the best of each measure, only when there is a better way", () => {
    expect(bestIndex([2398.4, 2352.06, 2320.31, 2294.52], "lower")).toBe(3);
    expect(bestIndex([1.251, 1.285, 1.318, 1.327], "higher")).toBe(3);
    expect(bestIndex([99, 97, 94, 96], "none")).toBe(-1);
    expect(bestIndex([null, 4, null], "lower")).toBe(-1);
  });
  it("says when each was better than the one before", () => {
    expect(betterEachTime([2398.4, 2352.06, 2320.31, 2294.52], "lower")).toBe(true);
    expect(betterEachTime([160, 159, 157, 158], "lower")).toBe(false);
  });
  it("works out metres a heartbeat", () => {
    expect(metresPerBeat(8020, 2294.52, 158)!.toFixed(3)).toBe("1.327");
    expect(metresPerBeat(null, 2294.52, 158)).toBeNull();
  });
});

describe("same route", () => {
  /** A loop of `n` points around a centre, `r` degrees of latitude across. */
  const loop = (lat: number, lon: number, r: number, n = 60, shift = 0): LatLon[] =>
    Array.from({ length: n }, (_, i) => { const a = (i / (n - 1)) * Math.PI * 2 + shift; return [lat + r * Math.sin(a), lon + r * 1.5 * (1 - Math.cos(a))]; });
  const river = loop(51.5, -0.12, 0.008);
  it("takes the same loop run again", () => {
    expect(sameRoute({ distanceM: 8020, points: river }, { distanceM: 8000, points: loop(51.5001, -0.1201, 0.008, 80) })).toBe(true);
    expect(routeOverlap(river, river)).toBe(1);
  });
  it("tells a different start, a different length or other streets apart", () => {
    expect(sameRoute({ distanceM: 8020, points: river }, { distanceM: 8000, points: loop(51.53, -0.12, 0.008) })).toBe(false);
    expect(sameRoute({ distanceM: 8020, points: river }, { distanceM: 9100, points: river })).toBe(false);
    expect(sameRoute({ distanceM: 8020, points: river }, { distanceM: 8000, points: loop(51.5, -0.12, 0.016) })).toBe(false);
  });
  it("measures metres and similar distances", () => {
    expect(Math.round(metresBetween([51.5, -0.12], [51.501, -0.12]))).toBe(111);
    expect(similarDistance(10000, 9200)).toBe(true);
    expect(similarDistance(10000, 8800)).toBe(false);
    expect(similarDistance(null, 8800)).toBe(false);
  });
});

describe("same route, quickly", () => {
  // About 10 ms on a laptop; the bound is loose so a busy test run doesn't fail it, but an order-of-magnitude slip does.
  it("sorts a long history of loops from one front door", () => {
    const loop = (r: number, shift: number): LatLon[] => Array.from({ length: 400 }, (_, i) => { const a = (i / 399) * Math.PI * 2; return [51.5 + r * Math.sin(a + shift) - r * Math.sin(shift), -0.12 + r * 1.5 * (Math.cos(shift) - Math.cos(a + shift))]; });
    const mine = { distanceM: 8000, points: loop(0.008, 0) };
    // 300 runs from the same door, about the same length: the costly case, where only the overlap can tell.
    const others = Array.from({ length: 300 }, (_, k) => ({ distanceM: 8000 + (k % 7) * 40, points: loop(0.008, (k % 5) * 0.9) }));
    const from = performance.now();
    const match = routeMatcher(mine);
    const same = others.filter((o) => match(o)).length;
    expect(performance.now() - from).toBeLessThan(250);
    expect(same).toBe(60);
  });
});

describe("moving time", () => {
  // A 7.58 km run timed at 50:20 that stood still at lights for 6 min: the recording's clock runs to 56:20.
  const time: number[] = [], speed: number[] = [];
  for (let s = 0, k = 0; s <= 3380; s += 5, k++) { time.push(s); speed.push(s >= 1200 && s < 1560 ? 0 : 2.51); }
  it("leaves out time stood still and ends on the activity's own moving time", () => {
    const clock = movingClock(time, speed, 3020);
    expect(clock[clock.length - 1]).toBeCloseTo(3020, 6);
    // Standing at the light adds nothing to the clock.
    const atLight = time.indexOf(1200), after = time.indexOf(1555);
    expect(clock[after] - clock[atLight]).toBeCloseTo(0, 6);
  });
  it("counts an auto-pause gap as one ordinary step", () => {
    const t2 = [0, 1, 2, 3, 400, 401, 402], v = [3, 3, 3, 3, 3, 3, 3];
    const clock = movingClock(t2, v, 0);
    expect(clock[clock.length - 1]).toBe(6);
  });
  it("needs no speed to cap a pause", () => {
    expect(movingClock([0, 5, 10, 500, 505], null, 0)).toEqual([0, 5, 10, 15, 20]);
  });
});

describe("heart rate", () => {
  const p = (now: number, was: number) => ({ now, was });
  it("is a win only when lower for the same work or more", () => {
    expect(heartRateWinner(150, 166, p(0.38, 0.38))).toBe("this");
    expect(heartRateWinner(150, 166, p(0.36, 0.38))).toBe("this");
    // 58 s a km slower and 16 bpm lower is what slower running does.
    expect(heartRateWinner(150, 166, p(0.456, 0.398))).toBe("same");
  });
  it("is a loss only when higher for the same work or less", () => {
    expect(heartRateWinner(170, 160, p(0.40, 0.40))).toBe("other");
    expect(heartRateWinner(170, 160, p(0.36, 0.40))).toBe("same");
  });
  it("says nothing within 2 bpm or without a pace", () => {
    expect(heartRateWinner(158, 157, p(0.3, 0.31))).toBe("same");
    expect(heartRateWinner(140, 150, null)).toBe("same");
  });
});

describe("stops in a pace line", () => {
  it("holds the last moving pace through a stop", () => {
    expect(withoutStops([300, 305, 3600, 0, 298], true)).toEqual([300, 305, 305, 305, 298]);
  });
  it("does the same for speed", () => {
    expect(withoutStops([0, 28, 0, 1, 30], false)).toEqual([28, 28, 28, 28, 30]);
  });
});

describe("within", () => {
  it("compares by the longer", () => {
    expect(within(8020, 8000, 0.03)).toBe(true);
    expect(within(24000, 7580, 0.1)).toBe(false);
    expect(within(null, 7580, 0.1)).toBe(false);
  });
});

describe("two routes: effort", () => {
  // 10 km at 1 Hz: 5:00 a km for 5 km, then 5:30 a km; flat, heart rate 140 then 160.
  const dist: number[] = [], time: number[] = [], hr: number[] = [];
  for (let s = 0, m = 0; m <= 10010; s++) { dist.push(m); time.push(s); hr.push(m < 5000 ? 140 : 160); m += m < 5000 ? 1000 / 300 : 1000 / 330; }
  const c = { dist, time };
  it("reads the second half's fade", () => {
    expect(secondHalfFade(c)).toBeCloseTo(0.1, 2);
  });
  it("finds the fastest stretch of each distance, anywhere", () => {
    const [k1, k5, k10, half] = bestEfforts(c, [1000, 5000, 10000, 21097.5]);
    expect(k1).toBeCloseTo(300, 0);
    expect(k5).toBeCloseTo(1500, 0);
    expect(k10).toBeCloseTo(3150, 0);
    expect(half).toBeNull();
  });
  it("splits the pace and the heart rate into parts", () => {
    const [first, second] = paceByPart(c, null, 2);
    expect(first! * 1000).toBeCloseTo(300, 0);
    expect(second! * 1000).toBeCloseTo(330, 0);
    const [h1, h2] = meanByPart(c, hr, 2);
    expect(h1).toBeCloseTo(140, 0);
    expect(h2).toBeCloseTo(160, 0);
  });
  it("counts an uphill stretch as more metres of flat", () => {
    const up = dist.map((m) => m * 0.05);
    expect(flatPace(c, up, 0, 5000)!).toBeLessThan(flatPace(c, null, 0, 5000)!);
  });
  it("reads pace at a heart rate, and in each zone", () => {
    expect(paceAtHeartRate(c, hr, null, 140)! * 1000).toBeCloseTo(300, 0);
    expect(paceAtHeartRate(c, hr, null, 120)).toBeNull();
    const [easy, hard] = paceInZones(c, hr, null, [{ fromBpm: null, toBpm: 150 }, { fromBpm: 150, toBpm: null }]);
    expect(easy! * 1000).toBeCloseTo(300, 0);
    expect(hard! * 1000).toBeCloseTo(330, 0);
  });
  it("keeps the highest beat of a zone in that zone", () => {
    const course = { dist: Array.from({ length: 13 }, (_, i) => i * 100), time: Array.from({ length: 13 }, (_, i) => i * 10) };
    const zones = [{ fromBpm: null, toBpm: 129 }, { fromBpm: 130, toBpm: null }];
    const pace = paceInZones(course, course.dist.map(() => 129), null, zones, 60);
    expect(pace[0]).not.toBeNull();
    expect(pace[1]).toBeNull();
  });
  it("picks the heart rate both held longest", () => {
    // One held 140 throughout, the other 150: the band both sat in is centred between them.
    const steady = hr.map(() => 140), other = hr.map(() => 150);
    expect(sharedHeartRate(c, steady, c, other)).toBe(145);
    expect(sharedHeartRate(c, hr.map(() => 120), c, hr.map(() => 180))).toBeNull();
  });
});
