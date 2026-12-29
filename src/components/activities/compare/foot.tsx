"use client";
// Compare on foot (runs, walks, hikes): ahead or behind, racing the earlier one round the route, splits, the charts,
// the zones and running form. The charts and zones are shared with rides.
import { timeAtDistance } from "@/lib/recordingClock";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Card } from "@/components/ui";
import type { ActivityDetail, RoutePoint, Streams, ZoneTime } from "@/data/activities";
import { extent } from "@/lib/chart";
import { EFFORT_LEVELS, hrZoneRange, lapsAreAutomatic, rowsFromLaps, splitsFromTrack, totalRow, valueAt, ZONE_HUES, type SplitRow } from "@/lib/activityDetail";
import { aheadBehind, change, lastValue, pairSplits, raceAt, within, withoutStops, type Better, type Course } from "@/lib/compare";
import { clock } from "@/lib/format";
import { t, tx } from "@/lib/i18n";
import { bodyHeightIn, bodyHeightUnit, distanceIn, distanceStep, distanceUnit, heightIn, heightUnit, imperial, paceIn, paceUnitLabel, speedIn, speedUnit } from "@/lib/units";
import { activityOf, courseOf, dayOf, secondsText, type CourseTrack, type Pair } from "./model";
import { ChangeChip, MiddleBar, OverlayCharts, Section, Swatch, ZonePairsCard, type OverlayRow, type ZonePair } from "./parts";

/** Distance as the axes and readouts show it: 5.2 km. */
export const placeText = (m: number, digits = 1) => `${distanceIn(m).toFixed(digits)} ${distanceUnit()}`;

/** Both activities' courses, when both covered a distance. */
export function useCourses(p: Pair) {
  return useMemo(() => ({ a: courseOf(p.a.detail), b: courseOf(p.b.detail) }), [p.a.detail, p.b.detail]);
}

/* ───────────── Ahead or behind ───────────── */

export function AheadCard({ p, a, b, style }: { p: Pair; a: Course; b: Course; style?: React.CSSProperties }) {
  const r = useMemo(() => aheadBehind(a, b), [a, b]);
  if (!r) return null;
  const W = 600, H = 150, end = lastValue(r.at), gapEnd = lastValue(r.gap);
  const most = Math.max(5, ...r.gap.map(Math.abs)) * 1.15;
  const y = (g: number) => H / 2 - (g / most) * (H / 2);
  const line = r.gap.map((g, i) => `${i ? "L" : "M"}${((i / (r.gap.length - 1)) * W).toFixed(1)} ${y(g).toFixed(1)}`).join(" ");
  const ahead = gapEnd >= 0;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => distanceIn(end * f));
  return (
    <Section title={t("Ahead or behind")} aside={t("Over the {distance} you both covered", { distance: placeText(end, 2) })} style={style}>
      <div className="cmp-ahead">
        <span className="num cmp-huge">{secondsText(gapEnd)}</span>
        <span>{Math.abs(gapEnd) < 0.5 ? t("level with {day} at {distance}", { day: dayOf(p.b), distance: placeText(end) }) : ahead ? t("ahead of {day} at {distance}", { day: dayOf(p.b), distance: placeText(end) }) : t("behind {day} at {distance}", { day: dayOf(p.b), distance: placeText(end) })}</span>
      </div>
      <svg role="img" aria-label={t("Ahead or behind")} width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="cmp-ahead-chart">
        <path d={`${line} L${W} ${H / 2} L0 ${H / 2} Z`} style={{ fill: "var(--cmp-this)", opacity: 0.14 }} />
        <path d={`M0 ${H / 2}H${W}`} style={{ stroke: "var(--dim)", strokeDasharray: "4 4", vectorEffect: "non-scaling-stroke" }} />
        <path d={line} fill="none" style={{ stroke: "var(--cmp-this)", strokeWidth: 2.2, vectorEffect: "non-scaling-stroke" }} />
      </svg>
      <div className="ad-axis">{ticks.map((v, k) => <span key={k}>{k === 4 ? `${v.toFixed(1)} ${distanceUnit()}` : v.toFixed(k ? 1 : 0)}</span>)}</div>
      <p className="ad-text">{t("Above the line you were ahead of {day} at the same point.", { day: dayOf(p.b) })}</p>
    </Section>
  );
}

/* ───────────── Race the earlier one ───────────── */

/** Where on the drawn route a distance falls. */
function pointAt(route: readonly RoutePoint[], d: number): [number, number] {
  const n = route.length;
  if (d <= route[0].d) return [route[0].x, route[0].y];
  for (let i = 1; i < n; i++) {
    if (route[i].d >= d) {
      const span = route[i].d - route[i - 1].d || 1, f = (d - route[i - 1].d) / span;
      return [route[i - 1].x + (route[i].x - route[i - 1].x) * f, route[i - 1].y + (route[i].y - route[i - 1].y) * f];
    }
  }
  return [route[n - 1].x, route[n - 1].y];
}

const PLAY = "M7 4l14 8-14 8z", PAUSE = "M6 4h4v16H6zM14 4h4v16h-4z";

/** Both on the route at the same moment of moving time: this one solid, the other a dashed ring, and the gap between. */
export function RaceCard({ p, a, b, route, style }: { p: Pair; a: Course; b: Course; route: readonly RoutePoint[]; style?: React.CSSProperties }) {
  const endA = lastValue(a.time), endB = lastValue(b.time), total = Math.max(endA, endB);
  const [v, setV] = useState(620);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setV((x) => {
      if (x >= 1000) { setPlaying(false); return 1000; }
      return Math.min(1000, x + 8);
    }), 90);
    return () => clearInterval(timer);
  }, [playing]);
  const at = (v / 1000) * total;
  const r = raceAt(a, b, at);
  // The route is drawn for this one's distance; the other's place is read off it at the other's distance, scaled.
  const scale = route[route.length - 1].d / lastValue(a.dist);
  const pa = pointAt(route, r.now * scale), pb = pointAt(route, r.was * scale);
  const done = route.filter((q) => q.d <= r.now * scale).map((q) => [q.x, q.y]).concat([pa]);
  const path = (pts: number[][]) => pts.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join(" ");
  const finished = at >= endA;
  const gap = finished
    ? (endA <= endB ? t("Finished {time} sooner", { time: secondsText(endB - endA) }) : t("Finished {time} later", { time: secondsText(endA - endB) }))
    : Math.abs(r.lead) < 3 ? t("Level") : r.lead > 0 ? t("{metres} m ahead", { metres: Math.round(r.lead) }) : t("{metres} m behind", { metres: Math.round(-r.lead) });
  return (
    <Card aria-label={t("Race the earlier one")} className="cmp-race" style={style}>
      <svg role="img" aria-label={`${t("Race the earlier one")}: ${clock(Math.round(at))}, ${gap}`} viewBox="0 0 760 420" preserveAspectRatio="xMidYMid meet" className="cmp-race-map">
        <path d={path(route.map((q) => [q.x, q.y]))} fill="none" style={{ stroke: "rgba(var(--fg-rgb), 0.14)", strokeWidth: 9, strokeLinecap: "round", strokeLinejoin: "round" }} />
        <path d={path(done)} fill="none" style={{ stroke: "var(--cmp-this)", strokeWidth: 5, strokeLinecap: "round", strokeLinejoin: "round" }} />
        <circle cx={route[0].x} cy={route[0].y} r={7} style={{ fill: "var(--page)", stroke: "var(--fg)", strokeWidth: 2.5 }} />
        <circle cx={pb[0]} cy={pb[1]} r={9} style={{ fill: "var(--page)", stroke: "var(--dim)", strokeWidth: 2.5, strokeDasharray: "4 3" }} />
        <circle cx={pa[0]} cy={pa[1]} r={9} style={{ fill: "var(--fg)", stroke: "var(--page)", strokeWidth: 3 }} />
      </svg>
      <div className="cmp-race-top">
        <div className="cmp-race-legend">
          <b>{t("Race the earlier one")}</b>
          <span><Swatch side="this" />{t("{day}, you", { day: dayOf(p.a) })}</span>
          <span><Swatch side="other" />{t("{day}, same moment", { day: dayOf(p.b) })}</span>
        </div>
        <div className="cmp-race-gap" role="status"><small>{t("Gap")}</small><b className="num">{gap}</b></div>
      </div>
      <div className="cmp-race-foot">
        <button type="button" className="cmp-play" aria-label={playing ? t("Pause") : t("Play both")} onClick={() => { if (!playing && v >= 1000) setV(0); setPlaying(!playing); }}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width={14} height={14} style={{ fill: "currentColor" }}><path d={playing ? PAUSE : PLAY} /></svg>
        </button>
        <input type="range" min={0} max={1000} value={v} aria-label={t("Time")} aria-valuetext={clock(Math.round(at))} onChange={(e) => { setPlaying(false); setV(Number(e.target.value)); }} />
        <span className="cmp-race-read"><small>{t("Time")}</small><b className="num">{clock(Math.round(at))}</b></span>
        <span className="cmp-race-read"><small><Swatch side="this" />{dayOf(p.a)}</small><b className="num">{placeText(r.now, 2)}</b></span>
        <span className="cmp-race-read"><small><Swatch side="other" />{dayOf(p.b)}</small><span className="num">{placeText(r.was, 2)}</span></span>
      </div>
    </Card>
  );
}

/* ───────────── Splits ───────────── */

/**
 * The splits as the activity's own page shows them: the watch's automatic laps when they are in the shown unit, else
 * cut from the recording on its moving clock. Either way they add up to the activity's own time.
 */
function splitsOf(detail: ActivityDetail, course: CourseTrack | null): SplitRow[] {
  const { streams, activity, laps } = detail;
  const step = distanceStep();
  const auto = laps.length > 0 && lapsAreAutomatic(laps)
    && (!imperial() || !course || Math.abs((laps[0].distanceM ?? 0) - step) <= 30 || laps.length === 1);
  if (auto) return rowsFromLaps(laps, course, streams, activity.sport, step);
  return streams && course ? splitsFromTrack(course, streams, activity.sport, step) : [];
}

/**
 * A note when a card covers only the start of the longer one: "Over the first 7.58 km, the distance both covered".
 * `shownM` is how far the card's own axis reaches; without it, the shorter one's whole distance.
 */
function sharedOnly(p: Pair, shownM?: number): string | null {
  const a = activityOf(p.a).distanceM, b = activityOf(p.b).distanceM;
  if (!a || !b || within(a, b, 0.03)) return null;
  const upTo = shownM ?? Math.min(a, b);
  return upTo > 0 ? t("Over the first {distance}, the distance both covered", { distance: placeText(upTo, 2) }) : null;
}

export function SplitsCard({ p, a, b, style }: { p: Pair; a: CourseTrack; b: CourseTrack; style?: React.CSSProperties }) {
  const { rows, total } = useMemo(() => pairSplits(splitsOf(p.a.detail, a), splitsOf(p.b.detail, b)), [p.a.detail, p.b.detail, a, b]);
  if (!total) return null;
  const most = Math.max(...rows.map((r) => Math.abs(r.diff)), 0.5);
  const faster = rows.filter((r) => r.diff < -0.25).length;
  const slower = rows.filter((r) => r.diff > 0.25).length;
  const tally = faster === rows.length ? t("Faster on every split") : slower === rows.length ? t("Slower on every split") : t("Faster on {n} of {total}", { n: faster, total: rows.length });
  const part = sharedOnly(p);
  const aside = part ? `${part} · ${tally}` : tally;
  const grid = { gridTemplateColumns: "44px minmax(64px, 1fr) minmax(64px, 1fr) minmax(90px, 1.5fr) minmax(112px, 1fr)" };
  return (
    <Card aria-label={t("Splits")} className="ad-table" style={style}>
      <div className="ad-head"><h2 className="h2">{t("Splits")}</h2><span className="ad-sub">{aside}</span></div>
      <div role="table" aria-label={t("Splits")} style={{ minWidth: 420 }}>
        <div className="ad-th" role="row" style={grid}>
          <span role="columnheader">{distanceUnit()}</span><span role="columnheader" className="ad-r">{dayOf(p.a)}</span><span role="columnheader" className="ad-r">{dayOf(p.b)}</span>
          <span role="columnheader" className="cmp-mid-head">{t("Slower · faster")}</span><span role="columnheader" className="ad-r">{tx("difference", "Change")}</span>
        </div>
        {rows.map((r) => {
          const c = change(r.now, r.was, "lower", 0.25);
          return (
            <div key={r.label} className="ad-tr" role="row" style={grid}>
              <span role="cell" className="ad-dimcell">{r.label}</span>
              <span role="cell" className="ad-r ad-b num">{clock(Math.round(r.now))}</span>
              <span role="cell" className="ad-r num cmp-dim">{clock(Math.round(r.was))}</span>
              <span role="cell"><MiddleBar diff={r.diff} most={most} /></span>
              <span role="cell" className="ad-r"><ChangeChip change={c} words={c.winner === "same" ? t("Same") : r.diff < 0 ? t("{amount} faster", { amount: secondsText(r.diff) }) : t("{amount} slower", { amount: secondsText(r.diff) })} /></span>
            </div>
          );
        })}
        <div className="ad-total" role="row" style={grid}>
          <span role="cell">{placeText(rows.length * distanceStep(), 0)}</span>
          <span role="cell" className="ad-r num">{clock(Math.round(total.now))}</span>
          <span role="cell" className="ad-r num">{clock(Math.round(total.was))}</span>
          <span role="cell" />
          <span role="cell" className="ad-r">{Math.abs(total.diff) < 0.5 ? t("Same") : total.diff < 0 ? t("{amount} faster", { amount: secondsText(total.diff) }) : t("{amount} slower", { amount: secondsText(total.diff) })}</span>
        </div>
      </div>
    </Card>
  );
}

/* ───────────── Charts ───────────── */

const K = 200;
const along = (axis: readonly number[], values: readonly number[], at: readonly number[]) => at.map((x) => valueAt(axis, values, x));

/** The samples both charts share: distance both covered, else the time both lasted. */
export function sharedAxis(a: ActivityDetail, b: ActivityDetail, ca: Course | null, cb: Course | null): { by: "distance" | "time"; at: number[]; axisA: readonly number[]; axisB: readonly number[] } | null {
  if (ca && cb) {
    const end = Math.min(lastValue(ca.dist), lastValue(cb.dist));
    if (end > 0) return { by: "distance", at: Array.from({ length: K }, (_, k) => (end * k) / (K - 1)), axisA: ca.dist, axisB: cb.dist };
  }
  const ta = a.streams && a.streams.axis === "time" ? a.streams.x : ca?.time, tb = b.streams && b.streams.axis === "time" ? b.streams.x : cb?.time;
  if (!ta || !tb || ta.length < 2 || tb.length < 2) return null;
  const end = Math.min(lastValue(ta), lastValue(tb));
  return end > 0 ? { by: "time", at: Array.from({ length: K }, (_, k) => (end * k) / (K - 1)), axisA: ta, axisB: tb } : null;
}

type Pick = (s: Streams) => readonly number[] | null | undefined;
const enough = (v: readonly number[] | null | undefined): v is readonly number[] => !!v && v.length >= 8;

/** One overlay row from a stream both recorded, or null. */
function row(a: ActivityDetail, b: ActivityDetail, axis: NonNullable<ReturnType<typeof sharedAxis>>, pick: Pick, make: (now: number[], was: number[]) => Omit<OverlayRow, "now" | "was" | "low" | "high"> & { flip?: boolean }): OverlayRow | null {
  const va = a.streams ? pick(a.streams) : null, vb = b.streams ? pick(b.streams) : null;
  if (!enough(va) || !enough(vb)) return null;
  const now = along(axis.axisA, va, axis.at), was = along(axis.axisB, vb, axis.at);
  const spec = make(now, was);
  const [lo, hi] = extent([...now, ...was], (Math.max(...now, ...was) - Math.min(...now, ...was)) * 0.1 || 1);
  return { ...spec, now, was, low: spec.flip ? hi : lo, high: spec.flip ? lo : hi };
}

/** Pace (or speed), heart rate and power for both, over the shared axis, each in its measure's colour. */
export function overlayRows(p: Pair, axis: NonNullable<ReturnType<typeof sharedAxis>>, options: { elevation?: boolean } = {}): OverlayRow[] {
  const a = p.a.detail, b = p.b.detail;
  const ride = p.a.family === "ride";
  const avg = (v: readonly number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const rows: (OverlayRow | null)[] = [];
  const e = a.streams?.elevation;
  const elevation = options.elevation && enough(e) ? along(axis.axisA, e, axis.at) : null;
  const elevationUnder = (w: number, h: number) => {
    if (!elevation) return null;
    const vals = elevation;
    const [lo, hi] = extent(vals, (Math.max(...vals) - Math.min(...vals)) * 0.05 || 1);
    const pts = vals.map((v, i) => `${i ? "L" : "M"}${((i / (vals.length - 1)) * w).toFixed(1)} ${(h - ((v - lo) / (hi - lo)) * h * 0.85).toFixed(1)}`).join(" ");
    return <path d={`${pts} L${w} ${h} L0 ${h} Z`} style={{ fill: "rgba(var(--fg-rgb), 0.08)" }} />;
  };
  // Stops (a light, a gate) are taken out of the pace or speed line, so they don't draw spikes to the floor.
  rows.push(row(a, b, axis, (s) => (s.pace ? withoutStops(s.pace, !ride) : s.pace), (now, was) => ride
    ? { key: "speed", label: t("Speed"), sub: elevation ? t("over the elevation") : t("Avg {value}", { value: `${speedIn(avg(now)).toFixed(1)} ${speedUnit()} · ${t("was {value}", { value: speedIn(avg(was)).toFixed(1) })}` }), unit: speedUnit(), color: "var(--fg)", text: (v) => speedIn(v).toFixed(1), height: elevation ? 130 : 110, under: elevation ? elevationUnder : undefined }
    : { key: "pace", label: t("Pace"), sub: t("higher is faster"), unit: paceUnitLabel(), color: "var(--fg)", text: (v) => clock(Math.round(paceIn(v))), height: 110, flip: true }));
  rows.push(row(a, b, axis, (s) => s.hr, (now, was) => ({ key: "hr", label: t("Heart rate"), sub: t("Avg {value}", { value: `${Math.round(avg(now))} bpm · ${t("was {value}", { value: Math.round(avg(was)) })}` }), unit: "bpm", color: "var(--h-rose)", text: (v) => String(Math.round(v)), height: 100 })));
  rows.push(row(a, b, axis, (s) => s.power, (now, was) => ({ key: "power", label: t("Power"), sub: t("Avg {value}", { value: `${Math.round(avg(now))} W · ${t("was {value}", { value: Math.round(avg(was)) })}` }), unit: "W", color: "var(--h-amber)", text: (v) => String(Math.round(v)), height: 96 })));
  return rows.filter((r): r is OverlayRow => r != null);
}

/** The charts card: both lines on each, and at the marker where each was and how far apart they were. */
export function ChartsCard({ p, ca, cb, title, elevation, style }: { p: Pair; ca: Course | null; cb: Course | null; title: string; elevation?: boolean; style?: React.CSSProperties }) {
  const axis = useMemo(() => sharedAxis(p.a.detail, p.b.detail, ca, cb), [p.a.detail, p.b.detail, ca, cb]);
  const rows = useMemo(() => (axis ? overlayRows(p, axis, { elevation }) : []), [p, axis, elevation]);
  const [index, setIndex] = useState(Math.round(K * 0.65));
  if (!axis || rows.length === 0) return null;
  const x = axis.at[index] ?? 0;
  const gap = axis.by === "distance" && ca && cb ? timeAtDistance(cb.dist, cb.time, x) - timeAtDistance(ca.dist, ca.time, x) : null;
  const where = axis.by === "distance" ? placeText(x) : clock(Math.round(x));
  const end = lastValue(axis.at);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => (axis.by === "distance" ? distanceIn(end * f).toFixed(f === 0 ? 0 : 1) : clock(Math.round(end * f))));
  let gapText: ReactNode = null;
  if (gap != null) gapText = Math.abs(gap) < 0.5 ? t("level with {day}", { day: dayOf(p.b) }) : gap > 0 ? t("{time} ahead of {day}", { time: secondsText(gap), day: dayOf(p.b) }) : t("{time} behind {day}", { time: secondsText(gap), day: dayOf(p.b) });
  return (
    <Card aria-label={title} className="ad-charts" style={style}>
      <div className="ad-between">
        <h2 className="h2">{title}</h2>
        <span className="ad-note">{t("At {where}", { where })}{gapText ? <> · {gapText}</> : null}</span>
      </div>
      <div className="cmp-legend">
        <span><Swatch side="this" color="var(--fg)" />{dayOf(p.a)}</span><span><Swatch side="other" />{dayOf(p.b)}</span>
        {axis.by === "distance" && sharedOnly(p, end) ? <span className="cmp-legend-note">{sharedOnly(p, end)}</span> : null}
      </div>
      <OverlayCharts rows={rows} index={Math.min(index, K - 1)} onIndex={setIndex} where={where} labels={{ now: dayOf(p.a), was: dayOf(p.b) }} />
      <div className="ad-axis">{ticks.map((v, k) => <span key={k}>{k === 4 && axis.by === "distance" ? `${v} ${distanceUnit()}` : v}</span>)}</div>
    </Card>
  );
}

/* ───────────── Zones and form ───────────── */

const zoneColor = (i: number) => `var(--h-${ZONE_HUES[i] ?? "violet"})`;

/** Heart-rate zones for both, when both have the five. */
export function hrZonePairs(a: readonly ZoneTime[], b: readonly ZoneTime[]): ZonePair[] | null {
  if (a.length !== EFFORT_LEVELS.length || b.length !== a.length || !a.some((z) => z.seconds > 0) || !b.some((z) => z.seconds > 0)) return null;
  return a.map((z, i) => ({ name: `Z${i + 1} ${t(EFFORT_LEVELS[i].title)}`, range: hrZoneRange(z), color: zoneColor(i), now: z.seconds, was: b[i].seconds }));
}

/** Minutes in each zone compare only when the two lasted about as long; else each one's share of its own time does. */
export function HrZonesCard({ p, shares, style }: { p: Pair; shares?: boolean; style?: React.CSSProperties }) {
  const zones = hrZonePairs(p.a.detail.zones, p.b.detail.zones);
  if (!zones) return null;
  const byShare = shares ?? !within(activityOf(p.a).durationS, activityOf(p.b).durationS, 0.2);
  const named = p.twoSports;
  return (
    <ZonePairsCard
      title={byShare ? t("Share of time in each heart-rate zone") : t("Time in heart-rate zones")} aside={byShare ? t("Shares, since the times differ") : undefined}
      zones={zones} labels={{ now: named ? activityOf(p.a).name : dayOf(p.a), was: named ? activityOf(p.b).name : dayOf(p.b) }} shares={byShare} style={style}
    />
  );
}

interface FormLine { label: string; now: number | null; was: number | null; text: (v: number) => string; unit: string; better: Better; same: number; words: (d: number) => string }

/** Running form: the averages of the whole of each run, this one's change marked only where better has a way. */
export function FormCard({ p, a, b, style }: { p: Pair; a: CourseTrack; b: CourseTrack; style?: React.CSSProperties }) {
  const whole = (detail: ActivityDetail, c: CourseTrack): SplitRow | null => {
    const rows = splitsOf(detail, c);
    return rows.length ? totalRow(rows, "") : null;
  };
  const wa = useMemo(() => whole(p.a.detail, a), [p.a.detail, a]);
  const wb = useMemo(() => whole(p.b.detail, b), [p.b.detail, b]);
  if (!wa || !wb) return null;
  const A = p.a.detail.activity, B = p.b.detail.activity;
  const lines: FormLine[] = [
    { label: t("Cadence"), now: A.cadence ?? wa.cadence, was: B.cadence ?? wb.cadence, text: (v) => String(Math.round(v)), unit: "spm", better: "none", same: 0.5, words: (d) => (d > 0 ? t("{amount} more", { amount: `${Math.round(Math.abs(d))} spm` }) : t("{amount} less", { amount: `${Math.round(Math.abs(d))} spm` })) },
    // A longer stride isn't better in itself: it comes with speed, and overstriding is a fault.
    { label: t("Stride length"), now: wa.strideM, was: wb.strideM, text: (v) => heightIn(v).toFixed(2), unit: heightUnit(), better: "none", same: 0.005, words: (d) => { const amount = `${Math.round(bodyHeightIn(Math.abs(d) * 100))} ${bodyHeightUnit()}`; return d > 0 ? t("{amount} longer", { amount }) : t("{amount} shorter", { amount }); } },
    { label: t("Ground contact"), now: wa.groundContactMs, was: wb.groundContactMs, text: (v) => String(Math.round(v)), unit: "ms", better: "lower", same: 0.5, words: (d) => (d > 0 ? t("{amount} longer", { amount: `${Math.round(Math.abs(d))} ms` }) : t("{amount} shorter", { amount: `${Math.round(Math.abs(d))} ms` })) },
    { label: t("Vertical oscillation"), now: wa.verticalOscCm, was: wb.verticalOscCm, text: (v) => bodyHeightIn(v).toFixed(1), unit: bodyHeightUnit(), better: "lower", same: 0.05, words: (d) => (d > 0 ? t("{amount} more", { amount: `${bodyHeightIn(Math.abs(d)).toFixed(1)} ${bodyHeightUnit()}` }) : t("{amount} less", { amount: `${bodyHeightIn(Math.abs(d)).toFixed(1)} ${bodyHeightUnit()}` })) },
    { label: t("Power"), now: A.avgPowerW ?? wa.powerW, was: B.avgPowerW ?? wb.powerW, text: (v) => String(Math.round(v)), unit: "W", better: "none", same: 0.5, words: (d) => (d > 0 ? t("{amount} more", { amount: `${Math.round(Math.abs(d))} W` }) : t("{amount} less", { amount: `${Math.round(Math.abs(d))} W` })) },
  ];
  const shown = lines.filter((l) => l.now != null && l.was != null);
  if (shown.length < 2) return null;
  return (
    <Section title={t("Running form")} aside={t("Averages")} style={style}>
      <div className="cmp-form">
        {shown.map((l) => {
          const c = change(l.now as number, l.was as number, l.better, l.same);
          return (
            <div key={l.label}>
              <span><b>{l.label}</b><small>{t("was {value}", { value: `${l.text(l.was as number)} ${l.unit}` })}</small></span>
              <span className="num cmp-form-v">{l.text(l.now as number)} <small>{l.unit}</small></span>
              <ChangeChip change={c} words={c.winner === "same" && Math.abs(c.diff) < l.same ? t("Same") : l.words(c.diff)} />
            </div>
          );
        })}
      </div>
    </Section>
  );
}
