"use client";
// Two on foot on different routes: the clock doesn't compare, so effort does. Each route on its own map, the thirds, the
// two laid out start to finish, pace in each heart-rate zone and the best efforts. The maths is in lib/compare.
import { useMemo, useState, type CSSProperties } from "react";
import { Card } from "@/components/ui";
import type { RoutePoint } from "@/data/activities";
import type { CompareSide } from "@/data/compare";
import { formatDistance } from "@/lib/activities";
import { EFFORT_LEVELS, hrZoneRange, valueAt, ZONE_HUES } from "@/lib/activityDetail";
import { extent } from "@/lib/chart";
import { bestEfforts, change, EFFORT_DISTANCES, lastValue, meanByPart, paceByPart, paceInZones } from "@/lib/compare";
import { clock } from "@/lib/format";
import { t, tx } from "@/lib/i18n";
import { heightIn, heightUnit, paceIn, paceUnitLabel } from "@/lib/units";
import { activityOf, dayOf, secondsText, type CourseTrack, type Effort, type Pair } from "./model";
import { ChangeChip, OverlayCharts, Section, Swatch, type OverlayRow } from "./parts";

/** Seconds a metre as a pace: "7:21". */
const paceText = (sPerM: number) => clock(Math.round(paceIn(sPerM * 1000)));

/** A pace change in words, faster being better: "50 s slower". */
function paceChange(now: number | null, was: number | null) {
  if (now == null || was == null) return null;
  const c = change(now * 1000, was * 1000, "lower", 0.5);
  const words = c.winner === "same" ? t("Same") : c.diff < 0 ? t("{amount} faster", { amount: secondsText(paceIn(c.diff)) }) : t("{amount} slower", { amount: secondsText(paceIn(c.diff)) });
  return <ChangeChip change={c} words={words} />;
}

/** The one line that says why this page reads effort. */
export function RoutesNote() {
  return (
    <p className="notice cmp-routes-note" role="note">
      <b>{t("Different routes, so this compares effort, not the clock.")}</b>{" "}
      {t("Pace is adjusted for hills and read at the same heart rate, and each run is laid out from start to finish so the two line up. Race the earlier one and Ahead or behind come back when both are on the same route.")}
    </p>
  );
}

/* ───────────── The two routes ───────────── */

function RouteMap({ route, side, label }: { route: readonly RoutePoint[] | null; side: "this" | "other"; label: string }) {
  if (!route || route.length < 2) return <div className="cmp-route-map cmp-route-none">{t("No route recorded")}</div>;
  const d = route.map((q, i) => `${i ? "L" : "M"}${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join(" ");
  return (
    <div className="cmp-route-map">
      <svg role="img" aria-label={label} viewBox="0 0 760 420" preserveAspectRatio="xMidYMid meet">
        <path d={d} className="cmp-route-line" data-side={side} />
        <circle cx={route[0].x} cy={route[0].y} r={9} className="cmp-route-start" />
      </svg>
    </div>
  );
}

function Profile({ course, elevation, side }: { course: CourseTrack | null; elevation: readonly number[] | null | undefined; side: "this" | "other" }) {
  if (!course || !elevation || elevation.length !== course.dist.length) return null;
  const end = lastValue(course.dist), n = 120;
  const vals = Array.from({ length: n }, (_, k) => valueAt(course.dist, elevation, (end * k) / (n - 1)));
  const [lo, hi] = extent(vals, (Math.max(...vals) - Math.min(...vals)) * 0.1 || 1);
  const pts = vals.map((v, k) => `${k ? "L" : "M"}${((k / (n - 1)) * 600).toFixed(1)} ${(46 - ((v - lo) / (hi - lo)) * 40).toFixed(1)}`).join(" ");
  return (
    <svg aria-hidden="true" className="cmp-route-profile" viewBox="0 0 600 48" preserveAspectRatio="none">
      <path d={`${pts} L600 48 L0 48 Z`} className="cmp-route-ground" />
      <path d={pts} className="cmp-route-line" data-side={side} />
    </svg>
  );
}

function RouteSide({ s, course, side }: { s: CompareSide; course: CourseTrack | null; side: "this" | "other" }) {
  const a = activityOf(s), weather = s.detail.extras?.weather;
  const gain = a.elevationGainM, km = a.distanceM ? a.distanceM / 1000 : null;
  const start = a.start.split("T")[1]?.slice(0, 5) ?? "";
  const stats: [string, string][] = [
    [t("Distance"), formatDistance(a)],
    [t("Ascent"), gain != null ? `+${Math.round(heightIn(gain))} ${heightUnit()}` : "—"],
    [t("Climb a km"), gain != null && km ? `${Math.round(heightIn(gain / km))} ${heightUnit()}` : "—"],
    [t("Start"), weather ? `${start} · ${Math.round(weather.tempC)}°` : start],
  ];
  return (
    <div className="cmp-route">
      <div className="cmp-route-head"><b><Swatch side={side} />{dayOf(s)}</b></div>
      <RouteMap route={s.detail.route} side={side} label={t("{day}'s route", { day: dayOf(s) })} />
      <Profile course={course} elevation={s.detail.streams?.elevation} side={side} />
      <dl className="cmp-route-stats">{stats.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="num">{v}</dd></div>)}</dl>
    </div>
  );
}

export function TwoRoutesCard({ p, ca, cb, style }: { p: Pair; ca: CourseTrack | null; cb: CourseTrack | null; style?: CSSProperties }) {
  return (
    <Section title={t("The two routes")} aside={t("Each on its own map")} style={style}>
      <div className="cmp-routes"><RouteSide s={p.a} course={ca} side="this" /><RouteSide s={p.b} course={cb} side="other" /></div>
    </Section>
  );
}

/* ───────────── By thirds ───────────── */

export function ThirdsCard({ p, effort, style }: { p: Pair; effort: Effort; style?: CSSProperties }) {
  const [ta, tb] = effort.thirds;
  if (ta.every((v) => v == null) || tb.every((v) => v == null)) return null;
  const grid = { gridTemplateColumns: "minmax(0, 1.3fr) minmax(64px, 1fr) minmax(64px, 1fr) minmax(104px, auto)" };
  const names = [t("First third"), t("Middle third"), t("Last third")];
  const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
  const rise = (h: (number | null)[]) => (h[0] != null && h[1] != null ? h[1] - h[0] : null);
  const ra = rise(effort.halvesHr[0]), rb = rise(effort.halvesHr[1]);
  return (
    <Card aria-label={t("By thirds")} className="ad-table" style={style}>
      <div className="ad-head"><h2 className="h2">{t("By thirds")}</h2><span className="ad-sub">{t("Adjusted for hills")}</span></div>
      <div role="table" aria-label={t("By thirds")}>
        <div className="ad-th" role="row" style={grid}>
          <span role="columnheader" />
          <span role="columnheader" className="ad-r"><Swatch side="this" />{dayOf(p.a)}</span>
          <span role="columnheader" className="ad-r"><Swatch side="other" />{dayOf(p.b)}</span>
          <span role="columnheader" className="ad-r">{tx("difference", "Change")}</span>
        </div>
        {names.map((name, k) => (
          <div key={name} className="ad-tr" role="row" style={grid}>
            <span role="cell">{name}</span>
            <span role="cell" className="ad-r ad-b num">{ta[k] != null ? `${paceText(ta[k] as number)} ${paceUnitLabel()}` : "—"}</span>
            <span role="cell" className="ad-r num cmp-dim">{tb[k] != null ? paceText(tb[k] as number) : "—"}</span>
            <span role="cell" className="ad-r">{paceChange(ta[k], tb[k])}</span>
          </div>
        ))}
        <div className="ad-tr" role="row" style={grid}>
          <span role="cell">{t("Second half slower by")}</span>
          <span role="cell" className="ad-r ad-b num">{pct(effort.fade[0])}</span>
          <span role="cell" className="ad-r num cmp-dim">{pct(effort.fade[1])}</span>
          <span role="cell" />
        </div>
        {ra != null && rb != null ? (
          <div className="ad-tr" role="row" style={grid}>
            <span role="cell">{t("Heart rate, first half to second")}</span>
            <span role="cell" className="ad-r ad-b num">{`${ra >= 0 ? "+" : "−"}${Math.round(Math.abs(ra))} bpm`}</span>
            <span role="cell" className="ad-r num cmp-dim">{`${rb >= 0 ? "+" : "−"}${Math.round(Math.abs(rb))}`}</span>
            <span role="cell" />
          </div>
        ) : null}
      </div>
    </Card>
  );
}

/* ───────────── Start to finish ───────────── */

const PARTS = 60;

/** Nulls (a part with no time) take the nearest part's value, so the line has no holes. */
function filled(v: readonly (number | null)[]): number[] {
  const first = v.find((x) => x != null) ?? 0;
  let last = first;
  return v.map((x) => (x == null ? last : (last = x)));
}

export function StartFinishCard({ p, ca, cb, style }: { p: Pair; ca: CourseTrack | null; cb: CourseTrack | null; style?: CSSProperties }) {
  const rows = useMemo(() => {
    if (!ca || !cb) return [];
    const sa = p.a.detail.streams, sb = p.b.detail.streams;
    const out: OverlayRow[] = [];
    const bounds = (now: number[], was: number[], flip: boolean) => {
      const [lo, hi] = extent([...now, ...was], (Math.max(...now, ...was) - Math.min(...now, ...was)) * 0.1 || 1);
      return { low: flip ? hi : lo, high: flip ? lo : hi };
    };
    const pa = filled(paceByPart(ca, sa?.elevation, PARTS)).map((v) => v * 1000), pb = filled(paceByPart(cb, sb?.elevation, PARTS)).map((v) => v * 1000);
    out.push({ key: "pace", label: t("Pace"), sub: t("adjusted for hills, higher is faster"), unit: paceUnitLabel(), color: "var(--fg)", text: (v) => clock(Math.round(paceIn(v))), height: 120, now: pa, was: pb, ...bounds(pa, pb, true) });
    if (sa?.hr && sb?.hr) {
      const ha = filled(meanByPart(ca, sa.hr, PARTS)), hb = filled(meanByPart(cb, sb.hr, PARTS));
      const avg = (v: number | null | undefined) => (v == null ? "—" : String(Math.round(v)));
      out.push({ key: "hr", label: t("Heart rate"), sub: t("Avg {value}", { value: `${avg(activityOf(p.a).avgHr)} bpm · ${t("was {value}", { value: avg(activityOf(p.b).avgHr) })}` }), unit: "bpm", color: "var(--h-rose)", text: (v) => String(Math.round(v)), height: 100, now: ha, was: hb, ...bounds(ha, hb, false) });
    }
    return out;
  }, [p, ca, cb]);
  const [index, setIndex] = useState(Math.round(PARTS * 0.75));
  if (rows.length === 0) return null;
  const where = `${Math.round((index / (PARTS - 1)) * 100)}%`;
  return (
    <Card aria-label={t("From start to finish")} className="ad-charts" style={style}>
      <div className="ad-between"><h2 className="h2">{t("From start to finish")}</h2><span className="ad-note">{t("Each run laid out start to finish, so the two line up")}</span></div>
      <div className="cmp-legend"><span><Swatch side="this" color="var(--fg)" />{dayOf(p.a)}</span><span><Swatch side="other" />{dayOf(p.b)}</span></div>
      <OverlayCharts rows={rows} index={Math.min(index, PARTS - 1)} onIndex={setIndex} where={where} labels={{ now: dayOf(p.a), was: dayOf(p.b) }} />
      <div className="ad-axis"><span>{t("Start")}</span><span>{t("A quarter")}</span><span>{t("Halfway")}</span><span>{t("Three quarters")}</span><span>{t("Finish")}</span></div>
    </Card>
  );
}

/* ───────────── Pace in each heart-rate zone ───────────── */

export function ZonePaceCard({ p, ca, cb, style }: { p: Pair; ca: CourseTrack | null; cb: CourseTrack | null; style?: CSSProperties }) {
  const zones = p.a.detail.zones;
  const paces = useMemo(() => {
    const sa = p.a.detail.streams, sb = p.b.detail.streams;
    if (!ca || !cb || !sa?.hr || !sb?.hr || zones.length !== EFFORT_LEVELS.length) return null;
    return { a: paceInZones(ca, sa.hr, sa.elevation, zones), b: paceInZones(cb, sb.hr, sb.elevation, zones) };
  }, [p, ca, cb, zones]);
  if (!paces || !zones.some((_, i) => paces.a[i] != null && paces.b[i] != null)) return null;
  return (
    <Section title={t("Pace in each heart-rate zone")} aside={t("Adjusted for hills")} style={style}>
      <div className="cmp-zone-pace">
        {[...zones.keys()].reverse().map((i) => {
          const a = paces.a[i], b = paces.b[i];
          return (
            <div key={i} className="cmp-zone-pace-row">
              <i aria-hidden="true" style={{ background: `var(--h-${ZONE_HUES[i] ?? "violet"})` }} />
              <span><b>{`Z${i + 1} ${t(EFFORT_LEVELS[i].title)}`}</b><small>{hrZoneRange(zones[i])}</small></span>
              <span className="ad-r"><b className="num">{a != null ? `${paceText(a)} ${paceUnitLabel()}` : "—"}</b><small>{t("was {value}", { value: b != null ? paceText(b) : "—" })}</small></span>
              <span className="ad-r">{paceChange(a, b)}</span>
            </div>
          );
        })}
      </div>
      <p className="ad-text">{t("The same effort, compared: your pace, as if flat, while your heart rate was in each zone.")}</p>
    </Section>
  );
}

/* ───────────── Best efforts ───────────── */

export function BestEffortsCard({ p, ca, cb, style }: { p: Pair; ca: CourseTrack | null; cb: CourseTrack | null; style?: CSSProperties }) {
  const best = useMemo(() => (ca && cb ? { a: bestEfforts(ca), b: bestEfforts(cb) } : null), [ca, cb]);
  if (!best) return null;
  const names = ["1 km", "5 km", "10 km", t("Half marathon"), t("Marathon")];
  const rows = EFFORT_DISTANCES.map((_, i) => ({ name: names[i], a: best.a[i], b: best.b[i] })).filter((r) => r.a != null || r.b != null);
  if (rows.length === 0) return null;
  const grid = { gridTemplateColumns: "minmax(0, 1.3fr) minmax(70px, 1fr) minmax(70px, 1fr) minmax(112px, auto)" };
  return (
    <Card aria-label={t("Best efforts")} className="ad-table" style={style}>
      <div className="ad-head"><h2 className="h2">{t("Best efforts")}</h2><span className="ad-sub">{t("The fastest stretch anywhere in each run")}</span></div>
      <div role="table" aria-label={t("Best efforts")}>
        <div className="ad-th" role="row" style={grid}>
          <span role="columnheader" />
          <span role="columnheader" className="ad-r"><Swatch side="this" />{dayOf(p.a)}</span>
          <span role="columnheader" className="ad-r"><Swatch side="other" />{dayOf(p.b)}</span>
          <span role="columnheader" className="ad-r">{tx("difference", "Change")}</span>
        </div>
        {rows.map((r) => {
          const c = r.a != null && r.b != null ? change(r.a, r.b, "lower", 0.5) : null;
          const words = c ? (c.winner === "same" ? t("Same") : c.diff < 0 ? t("{amount} faster", { amount: secondsText(c.diff) }) : t("{amount} slower", { amount: secondsText(c.diff) }))
            : r.a != null ? t("Only this one") : t("Only the other");
          return (
            <div key={r.name} className="ad-tr" role="row" style={grid}>
              <span role="cell">{r.name}</span>
              <span role="cell" className="ad-r ad-b num">{r.a != null ? clock(Math.round(r.a)) : "—"}</span>
              <span role="cell" className="ad-r num cmp-dim">{r.b != null ? clock(Math.round(r.b)) : "—"}</span>
              <span role="cell" className="ad-r"><ChangeChip change={c ?? { diff: 0, winner: "same" }} words={words} /></span>
            </div>
          );
        })}
      </div>
      <p className="ad-text">{t("Each is the fastest stretch of that distance anywhere in the run, so they compare across routes.")}</p>
    </Card>
  );
}
