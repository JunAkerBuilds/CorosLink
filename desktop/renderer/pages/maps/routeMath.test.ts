import { afterEach, describe, expect, it } from "vitest";
import { useUnitsNow } from "@/lib/units";
import { mapAreasRefusal, mapAreasTested, quadkey, tileAt, tileBounds, type TrackPoint } from "../../../maps/types";
import { clock, estimate, flippedLeg, joinLegs, keptLegs, MAX_ROUTED_POINTS, missingRuns, pointAt, profile, routeOnShow, shares, splitLegs, straightLeg, terrain, trimLegs, trimRoute, withAnswers } from "./routeMath";
import { haversine, lengthM, place, shapeOutline, textOutline } from "./sketchShapes";

afterEach(() => useUnitsNow("metric"));

describe("route sums", () => {
  it("joins drawn legs without repeating the shared point, and adds their makeup", () => {
    const a = { points: [[47, -122, 10], [47.01, -122, 20]] as [number, number, number][], distanceM: 1112, ascentM: 10, descentM: 0,
      makeup: { ways: [{ kind: "path" as const, meters: 1000 }], surfaces: [{ kind: "paved" as const, meters: 1112 }], busyMeters: 0, retracedMeters: 0 } };
    const b = { points: [[47.01, -122, 20], [47.02, -122, 15]] as [number, number, number][], distanceM: 1112, ascentM: 0, descentM: 5,
      makeup: { ways: [{ kind: "busy" as const, meters: 1112 }, { kind: "path" as const, meters: 112 }], surfaces: [{ kind: "paved" as const, meters: 1112 }], busyMeters: 1112, retracedMeters: 0 } };
    const j = joinLegs([a, b])!;
    expect(j.points).toHaveLength(3);
    expect(j.distanceM).toBe(2224);
    expect(j.ascentM).toBe(10);
    expect(j.descentM).toBe(5);
    expect(j.makeup!.ways.find((w) => w.kind === "path")!.meters).toBe(1112);
    expect(shares(j.makeup)!.carFree).toBeCloseTo(0.5, 2);
    expect(terrain(j.makeup)).toBe("Paved");
    expect(joinLegs([])).toBeNull();
  });

  it("cuts a saved line back into one leg per pair of waypoints, adding up to the route as saved", () => {
    const points: [number, number, number][] = Array.from({ length: 9 }, (_, i) => [47 + i * 0.001, -122, i]);
    const route = { points, distanceM: 900, ascentM: 8, descentM: 0,
      makeup: { ways: [{ kind: "path" as const, meters: 900 }], surfaces: [{ kind: "paved" as const, meters: 900 }], busyMeters: 0, retracedMeters: 90 } };
    const waypoints: [number, number][] = [[47, -122], [47.00205, -122.0001], [47.006, -122], [47.008, -122]];
    const legs = splitLegs(route, waypoints);
    expect(legs).toHaveLength(waypoints.length - 1);
    expect(legs.map((l) => l.points.length)).toEqual([3, 5, 3]);
    const j = joinLegs(legs)!;
    expect(j.points).toEqual(points);
    expect(j.distanceM).toBeCloseTo(900, 6);
    expect(j.ascentM).toBeCloseTo(8, 6);
    expect(j.makeup!.retracedMeters).toBeCloseTo(90, 6);
    // An out-and-back passes each place twice: the first pass belongs to the earlier waypoint.
    const back = [...points, ...points.slice(0, -1).reverse()];
    const there = splitLegs({ points: back, distanceM: 1800, ascentM: 8, descentM: 8 }, [[47, -122], [47.004, -122], [47.008, -122], [47.004, -122], [47, -122]]);
    expect(there.map((l) => l.points.length)).toEqual([5, 5, 5, 5]);
    // More waypoints than the line has points still gives every pair a leg.
    expect(splitLegs({ points: points.slice(0, 2), distanceM: 111, ascentM: 1, descentM: 0 }, waypoints)).toHaveLength(3);
    expect(splitLegs(route, waypoints.slice(0, 2))).toEqual([route]);
  });

  it("keeps the last drag's line when two drags of a point overlap, whichever router answer comes first", () => {
    const A: [number, number] = [47, -122], C: [number, number] = [47.01, -122];
    const first: [number, number] = [47.005, -121.99], second: [number, number] = [47.005, -122.01];
    const B: [number, number] = [47.005, -122];
    let legs = [straightLeg(A, B), straightLeg(B, C)];
    // Drag one, then drag two before the router has answered drag one.
    const one = [straightLeg(A, first), straightLeg(first, C)] as const;
    legs = keptLegs([A, B, C], legs, [A, first, C]).map((l, i) => l ?? one[i]);
    const two = [straightLeg(A, second), straightLeg(second, C)] as const;
    legs = keptLegs([A, first, C], legs, [A, second, C]).map((l, i) => l ?? two[i]);
    const routed = (from: [number, number], to: [number, number]) => ({ ...straightLeg(from, to), distanceM: 1 });
    // Drag one's answer first: it finds none of its placeholders and is dropped…
    legs = withAnswers(legs, [[one[0], routed(A, first)], [one[1], routed(first, C)]]);
    expect(legs).toEqual([two[0], two[1]]);
    // …and drag two's answer replaces its own.
    const answer = [routed(A, second), routed(second, C)];
    legs = withAnswers(legs, [[two[0], answer[0]], [two[1], answer[1]]]);
    expect(legs).toEqual(answer);
    expect(legs.map((l) => l.points)).toEqual([[A, second], [second, C]]);
  });

  it("asks the router only for the pairs of points a change made new", () => {
    const pts = Array.from({ length: 31 }, (_, i): [number, number] => [43 + i * 0.01, -1.5]);
    const legs = pts.slice(1).map((p, i) => straightLeg(pts[i], p));
    // The last point removed: every other leg stays the very same, nothing to ask.
    const end = keptLegs(pts, legs, pts.slice(0, -1));
    end.forEach((l, i) => expect(l).toBe(legs[i]));
    expect(missingRuns(end)).toEqual([]);
    // One in the middle: its neighbours need one leg between them.
    expect(missingRuns(keptLegs(pts, legs, pts.filter((_, i) => i !== 10)))).toEqual([[9, 10]]);
    // One added, one moved.
    expect(missingRuns(keptLegs(pts, legs, [...pts, [44, -1.4]]))).toEqual([[30, 31]]);
    expect(missingRuns(keptLegs(pts, legs, pts.map((p, i) => (i === 5 ? [43.05, -1.6] : p))))).toEqual([[4, 5], [5, 6]]);
    // Two laps of the same pair use its two legs, each once.
    const [a, b] = pts, laps = [straightLeg(a, b), straightLeg(b, a), straightLeg(a, b)];
    keptLegs([a, b, a, b], laps, [a, b, a, b]).forEach((l, i) => expect(l).toBe(laps[i]));
  });

  it("asks for a long run of new legs in as few requests as the services take", () => {
    expect(missingRuns(Array(30).fill(null))).toEqual([[0, 30]]);
    const long = missingRuns(Array(100).fill(null));
    expect(long).toEqual([[0, 49], [49, 98], [98, 100]]);
    for (const [from, to] of long) expect(to - from + 1).toBeLessThanOrEqual(MAX_ROUTED_POINTS);
  });

  it("turns a leg round with its climb", () => {
    const leg = { points: [[47, -122, 0], [47.01, -122, 50]] as [number, number, number][], distanceM: 1112, ascentM: 50, descentM: 0 };
    expect(flippedLeg(leg)).toEqual({ points: [[47.01, -122, 50], [47, -122, 0]], distanceM: 1112, ascentM: 0, descentM: 50 });
  });

  it("gives each leg the climb on its own points, so moving the flat half keeps the climb", () => {
    // Two legs of equal length: the first climbs 200 m, the second is flat.
    const points: [number, number, number][] = Array.from({ length: 9 }, (_, i) => [47 + i * 0.001, -122, i <= 4 ? i * 50 : 200]);
    const route = { points, distanceM: 900, ascentM: 200, descentM: 0 };
    const legs = splitLegs(route, [[47, -122], [47.004, -122], [47.008, -122]]);
    expect(legs.map((l) => Math.round(l.ascentM))).toEqual([200, 0]);
    expect(legs.map((l) => Math.round(l.distanceM))).toEqual([450, 450]);
    // The flat second leg moved somewhere else flat: the whole climb is still there.
    const moved = joinLegs([legs[0], straightLeg([47.004, -122], [47.004, -121.99])])!;
    expect(moved.ascentM).toBeCloseTo(200, 6);
    // A line without heights shares the saved climb by length, as before.
    const flat = splitLegs({ ...route, points: points.map(([a, b]) => [a, b] as [number, number]) }, [[47, -122], [47.004, -122], [47.008, -122]]);
    expect(flat.map((l) => Math.round(l.ascentM))).toEqual([100, 100]);
  });

  it("trims the start and end independently, interpolating ends and keeping heights", () => {
    const points: [number, number, number][] = Array.from({ length: 11 }, (_, i) => [47 + i * 0.001, -122, i * 10]);
    const total = haversine([47, -122], [47.01, -122]);
    const route = { points, distanceM: total, ascentM: 100, descentM: 0,
      makeup: { ways: [{ kind: "path" as const, meters: total }], surfaces: [{ kind: "paved" as const, meters: total }], busyMeters: 0, retracedMeters: 0 } };
    // Keep the middle half: the new ends are on the line, with heights interpolated.
    const middle = trimRoute(route, { from: 0.25, to: 0.75 })!;
    expect(middle.points).toHaveLength(7);
    expect(middle.points[0][0]).toBeCloseTo(47.0025, 6);
    expect(middle.points[0][2]).toBeCloseTo(25, 5);
    expect(middle.points.at(-1)![0]).toBeCloseTo(47.0075, 6);
    expect(middle.points.at(-1)![2]).toBeCloseTo(75, 5);
    expect(middle.points[3][0]).toBeCloseTo(47.005, 6);
    expect(middle.distanceM).toBeCloseTo(haversine([47.0025, -122], [47.0075, -122]), 0);
    expect(middle.ascentM).toBeCloseTo(50, 5);
    expect(middle.descentM).toBe(0);
    expect(middle.makeup).toBeUndefined();
    // A route without heights keeps its share of the original climb.
    const flat = { points: points.map(([lat, lon]) => [lat, lon] as [number, number]), distanceM: total, ascentM: 100, descentM: 40 };
    const cutFlat = trimRoute(flat, { from: 0.25, to: 0.75 })!;
    expect(cutFlat.distanceM).toBeCloseTo(total / 2, 0);
    expect(cutFlat.ascentM).toBeCloseTo(50, 5);
    expect(cutFlat.descentM).toBeCloseTo(20, 5);
  });

  it("cuts a middle section out and bridges the two kept sides", () => {
    const zig: TrackPoint[] = [[0, 0, 0], [0, 0.002, 10], [0.002, 0.002, 20], [0.002, 0, 30], [0, 0, 40]];
    const route = { points: zig, distanceM: 900, ascentM: 40, descentM: 0 };
    const full = trimRoute(route, { from: 0.05, to: 0.95 })!;
    const cut = trimRoute(route, { from: 0.05, to: 0.95, cut: { from: 0.2, to: 0.8 } })!;
    expect(cut.points.length).toBeLessThan(full.points.length);
    expect(cut.distanceM).toBeLessThan(full.distanceM - 200);
    expect(cut.points[0]).toEqual(full.points[0]);
    expect(cut.points.at(-1)).toEqual(full.points.at(-1));
    // The detour corner around distance 2/4 is gone; the bridge joins the two kept ends directly.
    expect(cut.points.some((p) => Math.abs(p[0] - 0.002) < 1e-9 && Math.abs(p[1] - 0.002) < 1e-9)).toBe(false);
    expect(cut.points.some((p) => Math.abs(p[0] - 0.002) < 1e-9)).toBe(false);
    expect(cut.makeup).toBeUndefined();
  });

  it("refuses a trim with no length", () => {
    const route = { points: [[47, -122], [47.001, -122]] as [number, number][], distanceM: 111, ascentM: 0, descentM: 0 };
    expect(trimRoute(route, { from: 0.5, to: 0.5 })).toBeNull();
    expect(trimRoute(route, { from: 0.7, to: 0.2 })).toBeNull();
    expect(trimRoute({ ...route, points: [[47, -122]] }, { from: 0, to: 1 })).toBeNull();
    expect(trimRoute({ ...route, points: [[47, -122], [47, -122]] }, { from: 0, to: 1 })).toBeNull();
  });

  it("profiles heights along the line and finds the point at a distance", () => {
    const pts: [number, number, number][] = [[0, 0, 5], [0, 0.01, 15], [0, 0.02, 10]];
    const p = profile(pts)!;
    expect(p.min).toBe(5);
    expect(p.max).toBe(15);
    expect(p.total).toBeCloseTo(2 * haversine([0, 0], [0, 0.01]), 3);
    expect(pointAt(p.d, p.total * 0.8)).toBe(2);
    expect(profile([[0, 0], [0, 1]])).toBeNull();
  });

  it("maps uneven profile distances to the original track while skipping unavailable heights", () => {
    const p = profile([[0, 0, 6], [0, 0.01], [0, 0.02, 8], [0, 0.2, 10]])!;
    expect(p.indices).toEqual([0, 2, 3]);
    expect(p.indices[pointAt(p.d, p.total * 0.1)]).toBe(2);
    expect(pointAt(p.d, -2)).toBe(0);
    expect(pointAt(p.d, p.total + 1)).toBe(2);
    expect(profile([[0, 0, 1], [0, 0, 2]])).toBeNull();
  });

  it("rounds at minute and hour boundaries before formatting", () => {
    expect(clock(3599)).toBe("1:00");
    expect(clock(7199)).toBe("2:00");
    expect(estimate("run", 10_000, 199).pace).toBe("7:00");
  });

  it("estimates time from pace and climbing", () => {
    expect(estimate("run", 10_000, 0).time).toBe("1:00");
    expect(estimate("run", 10_000, 0).pace).toBe("6:00");
    expect(estimate("road", 25_000, 0).pace).toBe("25.0");
  });

  it("shows the estimate per mile and in mph in imperial", () => {
    useUnitsNow("imperial");
    expect(estimate("run", 10_000, 0)).toMatchObject({ time: "1:00", pace: "9:39", paceUnit: " /mi", speed: false });
    expect(estimate("road", 25_000, 0)).toMatchObject({ pace: "15.5", paceUnit: " mph", speed: true });
  });
});

describe("sketch outlines", () => {
  it("closes shapes and fills [-1, 1]", () => {
    for (const id of ["circle", "heart", "star", "square", "triangle", "bolt"] as const) {
      const o = shapeOutline(id);
      expect(o[0]).toEqual(o.at(-1));
      const span = Math.max(Math.max(...o.map((p) => p[0])) - Math.min(...o.map((p) => p[0])), Math.max(...o.map((p) => p[1])) - Math.min(...o.map((p) => p[1])));
      expect(span).toBeCloseTo(2, 5);
    }
  });

  it("writes text as one line and places it at the asked size", () => {
    expect(textOutline("")).toEqual([]);
    const placed = place(textOutline("HI"), [47.6, -122.3], 2000, 0);
    const lons = placed.map((p) => p[1]);
    const width = haversine([47.6, Math.min(...lons)], [47.6, Math.max(...lons)]);
    expect(width).toBeGreaterThan(1900);
    expect(width).toBeLessThan(2100);
    expect(lengthM(placed)).toBeGreaterThan(width);
  });
});

describe("maps rules", () => {
  it("tried map areas on PACE 4, PACE 4 Pro, PACE Pro and APEX 4", () => {
    for (const w of ["PACE 4", "PACE 4 Pro", "PACE Pro", "APEX 4"]) expect(mapAreasTested(w)).toBe(true);
    for (const w of ["VERTIX 2", "APEX 2 Pro", "NOMAD", "PACE 3"]) expect(mapAreasTested(w)).toBe(false);
  });

  it("offers map areas on the watches COROS's Map Manager serves", () => {
    for (const w of ["NOMAD", "COROS NOMAD", "VERTIX 4", "VERTIX 2", "VERTIX 2S", "APEX 2", "APEX 2 Pro", "APEX 4 46mm", "PACE 4", "PACE 4 Pro", "PACE Pro", "COROS watch", undefined]) expect(mapAreasRefusal(w)).toBeNull();
    for (const w of ["PACE", "PACE 2", "PACE 3", "COROS PACE 3", "APEX", "APEX 42mm", "APEX 46mm"]) expect(mapAreasRefusal(w)).toBe("noMaps");
    for (const w of ["APEX Pro", "VERTIX", "COROS VERTIX"]) expect(mapAreasRefusal(w)).toBe("corosMaps");
  });

  it("finds the zoom-7 square of a place and its quadkey", () => {
    const t = tileAt(47.6, -122.3);
    const b = tileBounds(t);
    expect(b.west).toBeLessThanOrEqual(-122.3);
    expect(b.east).toBeGreaterThan(-122.3);
    expect(b.south).toBeLessThanOrEqual(47.6);
    expect(b.north).toBeGreaterThan(47.6);
    expect(quadkey(t)).toMatch(/^[0-3]{7}$/);
    expect(quadkey({ x: 0, y: 0 })).toBe("0000000");
    expect(quadkey({ x: 127, y: 127 })).toBe("3333333");
  });
});

describe("trimming a drawn route", () => {
  const at = (i: number): [number, number, number] => [47 + i * 0.001, -122, 10 + i];
  const legs = [0, 10, 20].map((from) => ({ points: Array.from({ length: 11 }, (_, i) => at(from + i)), distanceM: 1112, ascentM: 10, descentM: 0 }));

  it("keeps the points still on it, each stretch a leg between its own two", () => {
    const out = trimLegs(legs, { from: 0.1, to: 0.9 })!;
    expect(out.points).toHaveLength(4);
    expect(out.points[1]).toEqual([47.01, -122]);
    expect(out.legs).toHaveLength(out.points.length - 1);
    const line = trimRoute(joinLegs(legs)!, { from: 0.1, to: 0.9 })!;
    const kept = joinLegs(out.legs)!;
    expect(Math.abs(kept.distanceM - line.distanceM)).toBeLessThanOrEqual(2);
    expect(kept.points).toHaveLength(line.points.length);
  });

  it("makes a cut's bridge a leg of its own, and has none for a cut at the very start", () => {
    const out = trimLegs(legs, { from: 0, to: 1, cut: { from: 0.4, to: 0.6 } })!;
    expect(out.legs.map((l) => l.points.length)).toEqual([11, 3, 2, 3, 11]);
    expect(out.points).toHaveLength(6);
    const headless = { from: 0, to: 1, cut: { from: 0, to: 0.5 } };
    expect(trimLegs(legs, headless)!.points[0][0]).toBeCloseTo(47.015, 5);
    expect(trimRoute(joinLegs(legs)!, headless)!.points[0][0]).toBeCloseTo(47.015, 5);
    expect(trimLegs([], { from: 0, to: 1 })).toBeNull();
  });
});

describe("editing a drawn route after trimming it", () => {
  it("keeps every trimmed leg but the moved point's own, so only those go to the router", () => {
    const corners: [number, number][] = [[45, 0], [45, 0.01], [45, 0.02], [45, 0.03], [45, 0.04]];
    const legs = corners.slice(1).map((p, i) => straightLeg(corners[i], p));
    const cut = trimLegs(legs, { from: 0.1, to: 0.9, cut: { from: 0.4, to: 0.6 } })!;
    expect(cut.points).toHaveLength(cut.legs.length + 1);
    const same = keptLegs(cut.points, cut.legs, cut.points);
    expect(same).toEqual(cut.legs);
    const moved = cut.points.map((p, i): [number, number] => (i === 1 ? [45.001, p[1]] : p));
    const kept = keptLegs(cut.points, cut.legs, moved);
    expect(missingRuns(kept)).toEqual([[0, 1], [1, 2]]);
    expect(kept.slice(2)).toEqual(cut.legs.slice(2));
  });

  it("in Draw, works on the drawn line: never another mode's route, nor a saved drawing once it was undone", () => {
    const saved = [straightLeg([47, -122], [47.01, -122])], undone: typeof saved = [];
    const drawing = { savedId: "a", legs: saved }, loop: { savedId: string; legs?: typeof saved } = { savedId: "b" };
    expect(routeOnShow(true, drawing, saved)).toBe(drawing);
    expect(routeOnShow(true, drawing, undone)).toBeNull();
    expect(routeOnShow(true, loop, saved)).toBeNull();
    expect(routeOnShow(false, loop, saved)).toBe(loop);
    // A late answer for a leg that's gone leaves the saved drawing as it is.
    expect(withAnswers(saved, [[straightLeg([1, 1], [2, 2]), straightLeg([1, 1], [2, 2])]])).toBe(saved);
  });
});
