"use client";
import Link from "next/link";
import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { Button, Card, CountUp, LinkButton, OriginBadge } from "@/components/ui";
import { ActivityChartStack, type ChartRow } from "@/components/viz/ActivityChartStack";
import { ActivityRoutePlayback } from "@/components/viz/ActivityRoutePlayback";
import { compareActivity, exportActivityFit, getActivity, type ActivityDetail, type Lap, type Sport, type Streams, type ZoneTime } from "@/data/activities";
import { useLoaded, type Origin } from "@/data/core";
import { axisTicks, formatDayTime, formatDistance, formatPaceValue, nearestSample, paceOver, paceUnit, parseStart } from "@/lib/activities";
import {
  decoupling, decouplingTitle, EFFORT_LEVELS, effortIndex, exact, findClimbs, hrZoneOf, hrZoneRange, hrZonesFromThreshold, intensityLabel,
  lapsAreAutomatic, pacingFinding, pacingSplit, paceZoneOf, paceZoneRange, PACE_ZONE_RATIOS, powerNumbers, powerZoneOf, POWER_ZONE_NAMES, powerZoneRange,
  muscleLevel, rowsFromLaps, setTimings, splitsFromTrack, swimNumbers, thresholdPaceSentence, thresholdPercent, timeInZones, totalRow, trackOf,
  variabilityLabel, workoutKind, ZONE_HUES, zoneShares, type Climb, type Finding, type SplitRow, type Track,
} from "@/lib/activityDetail";
import { extent } from "@/lib/chart";
import { clock, thousands } from "@/lib/format";
import { workoutPaint } from "@/lib/muscleFigure";
import { t, tx } from "@/lib/i18n";
import { platformSlots } from "@/lib/platform";
import { tr } from "@/lib/i18n/react";
import {
  bodyHeightIn, bodyHeightUnit, distanceIn, distanceStep, distanceUnit, height, heightIn, heightUnit, imperial, paceGap, paceIn, paceUnitLabel, speedIn, speedText, speedUnit,
  swimIn, swimPaceIn, swimPaceUnitLabel, swimUnit, weightIn, weightUnit,
} from "@/lib/units";
import {
  EffortCard, FindingsCard, GearCard, JournalCard, MissingCard, RecordsCard, RelativeEffortCard, StatGrid, SummaryCard, ThresholdMeter, TimeCard, WeatherCard, WeekCard,
  sportWord, ZoneBar, ZoneCard, ZoneRows, type Stat, type ZoneLine,
} from "./parts";
import { SplitsCard, type SplitChoice } from "./SplitsCard";
import { ExerciseList, WorkoutHero, type HeroMuscle, type HeroStat } from "@/components/strength/WorkoutParts";
import { TurntableFigure } from "@/components/viz/TurntableFigure";
import { exerciseColor, MusclesCard, restStats, SessionEffortCard, TimelineCard } from "./StrengthSections";
import { LengthChart, LengthsTable, SwimCard, SwimSetsCard } from "./SwimSections";

const SetEditor = lazy(() => import("./SetEditor"));
const MuscleFigure3D = lazy(() => import("@/components/viz/MuscleFigure3D"));
import "@/app/(app)/activities/activities.css";
import "@/app/(app)/activities/activity.css";

const SPORT_STYLE: Record<Sport, { hue: string; tint: string }> = {
  Run: { hue: "mint", tint: "rgba(83,203,161,0.16)" },
  Ride: { hue: "blue", tint: "rgba(106,165,255,0.16)" },
  Strength: { hue: "orange", tint: "rgba(255,169,77,0.16)" },
  Swim: { hue: "cyan", tint: "rgba(92,207,230,0.16)" },
  Other: { hue: "violet", tint: "rgba(165,148,255,0.16)" },
};
const EFFORT_TINT = ["rgba(92,207,230,0.16)", "rgba(83,203,161,0.16)", "rgba(216,155,34,0.16)", "rgba(255,122,89,0.16)", "rgba(255,107,129,0.16)"];
const zoneColor = (i: number) => `var(--h-${ZONE_HUES[i] ?? "violet"})`;
/** A chart is drawn only with enough readings to mean something. */
const enough = (v: readonly number[] | null | undefined): v is number[] => !!v && v.length >= 8;
const round = (v: number) => String(Math.round(v));

export function ActivityScreen({ id }: { id: string }) {
  const state = useLoaded(() => getActivity(id), id);
  const frame = (children: ReactNode) => <main className="page" style={{ paddingTop: 24, gap: 20 }}>{children}</main>;

  if (state.status === "loading") return frame(<div className="skeleton" style={{ minHeight: 520 }} aria-busy="true" aria-label={t("Loading activity")} />);
  if (state.status === "error") {
    return frame(
      <div className="notice" role="alert">
        <span style={{ flex: 1, minWidth: 0 }}>{state.error.message}</span>
        <Button onClick={state.reload}>{t("Try again")}</Button>
      </div>,
    );
  }
  if (!state.data) {
    return frame(
      <>
        <nav aria-label={t("Breadcrumb")} className="act-crumb"><Link href="/activities">{t("Activities")}</Link></nav>
        <h1 className="ad-title">{t("Activity not found")}</h1>
        <div><LinkButton href="/activities">{t("Back to activities")}</LinkButton></div>
      </>,
    );
  }
  return frame(<Detail key={id} detail={state.data} origin={state.origin} />);
}

/** Everything the layouts share, worked out once from the detail. */
interface Model {
  detail: ActivityDetail;
  origin: Origin;
  track: Track | null;
  index: number;
  setIndex: (i: number) => void;
  /** Metres and seconds at the marker. */
  atM: number | null;
  atS: number | null;
  percent: number | null;
  level: number;
  hrZones: ZoneTime[];
  hue: string;
  chosen: SplitChoice;
  choose: (c: SplitChoice) => void;
  /**
   * A card for a section the phone has sent nothing for, at the section's usual size. Null for the sample
   * athlete (whose cards are simply not drawn) and for sports with no layout of their own.
   */
  miss: (title: string, flex?: string, minHeight?: number) => ReactNode;
}

function Detail({ detail, origin }: { detail: ActivityDetail; origin: Origin }) {
  const { activity: a, streams } = detail;
  const n = streams?.x.length ?? 0;
  const [picked, setIndex] = useState(() => Math.round(Math.max(0, n - 1) * 0.5625));
  // A recording re-read by the phone can come back shorter.
  const index = Math.min(picked, Math.max(0, n - 1));
  const [chosen, setChosen] = useState<SplitChoice>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const track = useMemo(() => (streams ? trackOf(streams, a.sport, a.durationS) : null), [streams, a.sport, a.durationS]);
  const thresholdHr = detail.thresholds?.hr;
  const hrZones = useMemo(() => {
    if (detail.zones.some((z) => z.seconds > 0)) return detail.zones;
    if (!thresholdHr || !streams?.hr || !track) return [];
    const zones = hrZonesFromThreshold(thresholdHr);
    const seconds = timeInZones(streams.hr, track.dt, (v) => hrZoneOf(zones, v), zones.length, (v) => v <= 30);
    return zones.map((z, i) => ({ ...z, seconds: seconds[i] }));
  }, [detail.zones, thresholdHr, streams, track]);

  const percent = thresholdPercent(a.avgHr, thresholdHr);
  const level = percent == null ? 0 : effortIndex(percent);
  const style = SPORT_STYLE[a.sport];
  const expects = origin === "synced" && a.sport !== "Other";
  const model: Model = {
    miss: (title, flex, minHeight) => (expects ? <MissingCard key={title} title={title} style={{ flex, minHeight }} /> : null),
    detail, origin, track, index, setIndex, percent, level, hrZones, hue: style.hue, chosen,
    atM: track?.dist ? track.dist[index] ?? null : null,
    atS: track ? track.time[index] ?? null : null,
    choose: (c) => {
      setChosen(c);
      if (c && track?.dist) setIndex(nearestSample(track.dist, (c.fromM + c.toM) / 2));
    },
  };

  const refuse = (e: unknown) => setNotice(e instanceof Error ? e.message : String(e));
  const HostExport = platformSlots.activityExport;
  const share = async () => {
    const url = window.location.href;
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: a.name, url });
      else {
        await navigator.clipboard.writeText(url);
        setNotice(t("Link copied."));
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setNotice(t("This browser would not share or copy the link."));
    }
  };

  const notices = notice ? (
    <div className="notice" role="status">
      <span style={{ flex: 1, minWidth: 0 }}>{notice}</span>
      <Button variant="plain" onClick={() => setNotice(null)}>{t("Dismiss")}</Button>
    </div>
  ) : null;
  // A strength workout is the Strength screen's page: its hero carries the actions.
  if (a.sport === "Strength") {
    const actions = (
      <>
        <OriginBadge origin={origin} />
        {HostExport && origin === "synced" ? <HostExport id={a.id} /> : null}
        <Button variant="primary" onClick={share}>{t("Share")}</Button>
      </>
    );
    return <StrengthLayout m={model} actions={actions} notice={notices} />;
  }

  return (
    <>
      <div className="act-head">
        <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <nav aria-label={t("Breadcrumb")} className="act-crumb">
            <Link href="/activities">{t("Activities")}</Link><span aria-hidden="true">/</span>
            <span>{formatDayTime(a.start)}{detail.extras?.device ? ` · ${detail.extras.device}` : ""}</span>
          </nav>
          <h1 className="ad-title">
            {a.name}
            <span className="ad-chip" style={{ background: style.tint, color: `var(--h-${style.hue}-ink)` }}>{a.sportName ?? sportWord(a.sport)}</span>
            {percent != null ? (
              <span className="ad-chip" style={{ background: EFFORT_TINT[level], color: `var(--h-${EFFORT_LEVELS[level].hue}-ink)` }}>{t("{level} effort", { level: t(EFFORT_LEVELS[level].title) })}</span>
            ) : null}
          </h1>
        </div>
        <div className="actions">
          <OriginBadge origin={origin} />
          <Button onClick={() => compareActivity(a.id).catch(refuse)}>{t("Compare")}</Button>
          {HostExport && origin === "synced" ? <HostExport id={a.id} /> : <Button onClick={() => exportActivityFit(a.id).catch(refuse)}>{t("Export FIT")}</Button>}
          <Button variant="primary" onClick={share}>{t("Share")}</Button>
        </div>
      </div>

      {notices}

      {a.sport === "Swim" ? <SwimLayout m={model} /> : <PaceLayout m={model} />}
    </>
  );
}

// ------------------------------------------------------------ shared pieces

function Headline({ m, items, narrow }: { m: Model; items: { label: string; value: ReactNode; text?: string }[]; narrow?: boolean }) {
  const { activity: a } = m.detail;
  return (
    <Card aria-label={t("Headline")} className="ad-headline" data-narrow={narrow || undefined}>
      {items.map((s) => (
        <div key={s.label}><span>{s.label}</span>{s.text ? <CountUp className="num" text={s.text} /> : <span className="num">{s.value}</span>}</div>
      ))}
      {m.percent != null ? (
        <div className="ad-meter">
          <div><span>{t("{pct}% of threshold heart rate", { pct: Math.round(m.percent) })}</span>{a.load != null ? <span className="ad-load">{t("Load {n}", { n: a.load })}</span> : null}</div>
          <ThresholdMeter percent={m.percent} label={t("Average heart rate at {pct} percent of threshold: {level} effort", { pct: Math.round(m.percent), level: t(EFFORT_LEVELS[m.level].title).toLowerCase() })} />
        </div>
      ) : a.load != null ? (
        <div><span>{t("Training load")}</span><CountUp className="num" style={{ color: "var(--h-pink-ink)" }} text={String(a.load)} /></div>
      ) : null}
    </Card>
  );
}

function paceItems(m: Model): { label: string; value: ReactNode; text?: string }[] {
  const { activity: a } = m.detail;
  const unit = paceUnit(a.sport);
  const items: { label: string; value: ReactNode; text?: string }[] = [];
  if (a.distanceM != null) items.push({ label: t("Distance"), value: null, text: formatDistance(a) });
  if (a.durationS > 0) items.push({ label: t("Time"), value: null, text: exact(a.durationS) });
  const pace = paceOver(a.sport, a.distanceM, a.durationS);
  if (unit && pace != null) {
    items.push(unit === "min/100m"
      ? { label: t("Avg pace"), value: <>{clock(Math.round(swimPaceIn(pace)))} <small>{swimPaceUnitLabel()}</small></> }
      : { label: unit === "km/h" ? t("Avg speed") : t("Avg pace"), value: null, text: formatPaceValue(a.sport, pace) });
  }
  if (a.calories != null) items.push({ label: t("Calories"), value: null, text: `${thousands(a.calories)} kcal` });
  else if (a.avgHr != null && m.percent == null) items.push({ label: t("Avg heart rate"), value: null, text: `${a.avgHr} bpm` });
  return items;
}

function hrZoneLines(zones: readonly ZoneTime[]): ZoneLine[] {
  const named = zones.length === EFFORT_LEVELS.length;
  return zoneShares(zones).rows.map((z, i) => ({
    name: named ? `Z${i + 1} ${t(EFFORT_LEVELS[i].title)}` : t("Zone {n}", { n: z.zone }), range: hrZoneRange(z), seconds: z.seconds, share: z.share, color: zoneColor(i),
  }));
}

function mostly(lines: readonly ZoneLine[], titles: readonly string[], meanings?: readonly string[]): string | undefined {
  if (!lines.some((l) => l.seconds > 0)) return undefined;
  let main = 0;
  lines.forEach((l, i) => { if (l.seconds > lines[main].seconds) main = i; });
  const sentence = t("Mostly {zone}: {pct}% of the time.", { zone: t(titles[main]), pct: Math.round(lines[main].share * 100) });
  return meanings?.[main] ? `${sentence} ${t(meanings[main])}` : sentence;
}

function HrZones({ m, style, missing }: { m: Model; style?: React.CSSProperties; missing?: boolean }) {
  if (!m.hrZones.some((z) => z.seconds > 0)) return missing ? m.miss(t("Heart rate zones"), undefined, 220) : null;
  const lines = hrZoneLines(m.hrZones);
  const five = lines.length === EFFORT_LEVELS.length;
  const thr = m.detail.thresholds?.hr;
  return (
    <ZoneCard
      title={t("Heart rate zones")} aside={thr ? t("Threshold {hr} bpm", { hr: Math.round(thr) }) : undefined} zones={lines} style={style}
      sentence={five ? mostly(lines, EFFORT_LEVELS.map((l) => l.title), EFFORT_LEVELS.map((l) => l.meaning)) : undefined}
    />
  );
}

/** The watch's own laps: workout steps when the activity followed a workout, else laps that are not just the automatic splits. */
function watchLaps(detail: ActivityDetail): Lap[] | null {
  if (detail.steps?.length) return detail.steps;
  if (detail.laps.length >= 2 && !lapsAreAutomatic(detail.laps)) return detail.laps;
  return null;
}

function lapMarks(laps: readonly Lap[] | null, streams: Streams): number[] {
  if (!laps) return [];
  const byDistance = streams.axis === "distance";
  const total = streams.x[streams.x.length - 1] || 1;
  let at = 0;
  return laps.slice(0, -1).map((l) => { at += byDistance ? l.distanceM ?? 0 : l.durationS; return at / total; });
}

/** Metres along the activity as shown: 4.52 km, 750 m (or mi and yd). */
const placeText = (sport: Sport, metres: number) => (sport === "Swim" ? `${thousands(swimIn(metres))} ${swimUnit()}` : `${distanceIn(metres).toFixed(2)} ${distanceUnit()}`);

function positionText(m: Model): string {
  const { activity: a } = m.detail;
  const parts: string[] = [];
  if (m.atM != null) parts.push(placeText(a.sport, m.atM));
  if (m.atS != null) parts.push(clock(Math.round(m.atS)));
  return parts.join(" · ");
}

function chartRows(m: Model): ChartRow[] {
  const { activity: a, streams, scales, labels, thresholds } = m.detail;
  if (!streams || !scales) return [];
  const rows: ChartRow[] = [];
  const unit = paceUnit(a.sport);
  const ends = (label: string, v: readonly number[], text: (x: number) => string, u: string) => t("{what} from {low} to {high} {unit}", { what: label, low: text(Math.min(...v)), high: text(Math.max(...v)), unit: u });
  if (enough(streams.pace) && scales.pace && unit) {
    const avg = paceOver(a.sport, a.distanceM, a.durationS);
    // The drawn values stay metric (the scale is linear either way); the text turns them into the shown unit.
    if (unit === "km/h") {
      const text = (v: number) => speedIn(v).toFixed(1);
      rows.push({
        key: "speed", label: t("Speed"), sub: `${avg != null ? `${t("Avg {value}", { value: speedText(avg) })} · ` : ""}${t("Max {value}", { value: speedText(Math.max(...streams.pace)) })}`, height: 110,
        values: streams.pace, low: scales.pace[0], high: scales.pace[1], text, unit: speedUnit(), describe: labels?.pace ?? ends(t("Speed"), streams.pace, text, speedUnit()),
        draw: { kind: "line", color: "var(--h-mint)", area: true },
      });
    } else {
      const u = unit === "min/km" ? paceUnitLabel() : swimPaceUnitLabel();
      const text = (v: number) => clock(Math.round(unit === "min/km" ? paceIn(v) : swimPaceIn(v)));
      const thr = a.sport === "Run" && unit === "min/km" ? thresholds?.paceSPerKm : undefined;
      rows.push({
        key: "pace", label: t("Pace"), sub: `${avg != null ? `${t("Avg {value}", { value: `${text(avg)} ${u}` })} · ` : ""}${t("Best {value}", { value: `${text(Math.min(...streams.pace))} ${u}` })}`, height: 120,
        // Faster is up: the slowest pace of the scale sits at the bottom.
        values: streams.pace, low: scales.pace[1], high: scales.pace[0], text, unit: u, describe: labels?.pace ?? ends(t("Pace"), streams.pace, text, u),
        draw: thr ? { kind: "zones", zoneOf: (v) => paceZoneOf(v, thr), colors: ZONE_HUES.map((_, i) => zoneColor(i)), avg: avg ?? undefined } : { kind: "line", color: `var(--h-${m.hue})` },
      });
    }
  }
  if (enough(streams.hr) && scales.hr) {
    const zones = m.hrZones;
    const banded = zones.length > 1 && zones.slice(1).every((z) => z.fromBpm != null);
    rows.push({
      key: "hr", label: t("Heart rate"), sub: [a.avgHr != null ? t("Avg {value}", { value: `${a.avgHr} bpm` }) : "", a.maxHr != null ? t("Max {value}", { value: `${a.maxHr} bpm` }) : ""].filter(Boolean).join(" · "), height: 120,
      values: streams.hr, low: scales.hr[0], high: scales.hr[1], text: round, unit: "bpm", describe: labels?.hr ?? ends(t("Heart rate"), streams.hr, round, "bpm"),
      draw: banded ? { kind: "zones", zoneOf: (v) => hrZoneOf(zones, v), colors: zones.map((_, i) => zoneColor(i)), avg: a.avgHr ?? undefined } : { kind: "line", color: "var(--h-rose)", area: true },
    });
  }
  const plain = (key: string, label: string, values: number[], u: string, color: string, avg: number | null | undefined) => {
    const [lo, hi] = extent(values, (Math.max(...values) - Math.min(...values)) * 0.12 || 1);
    rows.push({
      key, label, sub: `${avg != null ? `${t("Avg {value}", { value: `${Math.round(avg)} ${u}` })} · ` : ""}${t("Max {value}", { value: `${Math.round(Math.max(...values))} ${u}` })}`, height: 96,
      values, low: Math.max(0, lo), high: hi, text: round, unit: u, describe: ends(label, values, round, u), draw: { kind: "line", color, area: true },
    });
  };
  if (enough(streams.power)) plain("power", t("Power"), streams.power, "W", "var(--h-gold)", a.avgPowerW ?? (m.track ? powerNumbers(m.track, streams.power, null).avg : null));
  if (enough(streams.cadence)) plain("cadence", t("Cadence"), streams.cadence, a.sport === "Ride" ? "rpm" : "spm", "var(--h-blue)", a.cadence);
  if (enough(streams.elevation) && scales.elevation) {
    const whole = m.track?.dist ? totalClimb(m, streams) : null;
    const lo = heightIn(Math.min(...streams.elevation)), hi = heightIn(Math.max(...streams.elevation));
    const text = (v: number) => round(heightIn(v));
    rows.push({
      key: "elevation", label: t("Elevation"), sub: `${whole ? `↑${Math.round(heightIn(whole.up))} ↓${Math.round(heightIn(whole.down))} · ` : ""}${Math.round(lo)}–${Math.round(hi)} ${heightUnit()}`, height: 80,
      values: streams.elevation, low: scales.elevation[0], high: scales.elevation[1], text, unit: heightUnit(),
      describe: labels?.elevation ?? ends(t("Elevation"), streams.elevation, text, heightUnit()), draw: { kind: "area" },
    });
  }
  return rows;
}

/** Metres climbed and descended over the whole recording. The watch's own gain wins for the climb when it gave one. */
function totalClimb(m: Model, streams: Streams): { up: number; down: number } | null {
  if (!streams.elevation) return null;
  let up = 0, down = 0;
  for (let i = 1; i < streams.elevation.length; i++) {
    const d = streams.elevation[i] - streams.elevation[i - 1];
    if (d > 0) up += d; else down -= d;
  }
  const gain = m.detail.activity.elevationGainM;
  // The descent keeps its distance from the climb, so a loop still ends where it began.
  return gain != null ? { up: gain, down: Math.max(0, gain - (up - down)) } : { up, down };
}

function ChartsCard({ m, marks }: { m: Model; marks: number[] }) {
  const { activity: a, streams } = m.detail;
  const rows = chartRows(m);
  if (!streams || rows.length === 0) return null;
  const at = positionText(m);
  return (
    <Card aria-label={t("Charts")} className="ad-charts">
      <div className="ad-between">
        <h2 className="h2">{t("Charts")}</h2>
        <span className="ad-note">{tr("At {where}", { where: <strong style={{ color: "var(--fg)" }}>{at}</strong> })}{marks.length ? ` · ${t("dashed lines are your watch's laps")}` : ""}</span>
      </div>
      <ActivityChartStack rows={rows} n={streams.x.length} index={m.index} onIndex={m.setIndex} marks={marks} valueText={at} />
      <div className="ad-axis">{axisTicks(a.sport, streams).map((tick, k) => <span key={k}>{tick}</span>)}</div>
    </Card>
  );
}

function MapCard({ m }: { m: Model }) {
  const { activity: a, streams, route, labels } = m.detail;
  if (!route || !streams) return m.detail.streams || a.distanceM == null ? null : m.miss(t("Map"), "1.5 1 560px", 420);
  const hr = streams.hr?.[m.index];
  const readout: { label: string; value: ReactNode; color?: string }[] = [];
  if (m.atM != null) readout.push({ label: t("Distance"), value: placeText(a.sport, m.atM) });
  if (m.atS != null) readout.push({ label: t("Time"), value: clock(Math.round(m.atS)) });
  if (hr != null) readout.push({ label: t("Heart rate"), value: `${Math.round(hr)} bpm`, color: "var(--h-rose-ink)" });
  return (
    <ActivityRoutePlayback
      route={route} distanceM={a.distanceM ?? route[route.length - 1].d} startedAt={parseStart(a.start)} at={m.atM} span={m.chosen ? { from: m.chosen.fromM, to: m.chosen.toM } : null} hue={m.hue} sample={m.origin === "sample"}
      label={t("{route}, with the playback marker on it", { route: labels?.route ?? t("Route, {distance}", { distance: formatDistance(a) }) })} n={streams.x.length} index={m.index} onIndex={m.setIndex} readout={readout}
    />
  );
}

function timeRows(m: Model): Stat[] {
  const { activity: a, extras } = m.detail;
  const rows: Stat[] = [{ label: t("Moving time"), value: exact(a.durationS) }];
  if (extras?.elapsedS != null && extras.elapsedS - a.durationS >= 0.5) {
    rows.push({ label: t("Elapsed time"), value: clock(Math.round(extras.elapsedS)), note: t("{time} stopped", { time: clock(Math.round(extras.elapsedS - a.durationS)) }) });
  }
  if (extras?.watchTempC) {
    const [lo, hi] = extras.watchTempC;
    rows.push({ label: t("Temperature"), value: lo === hi ? `${lo}°` : `${lo}–${hi}°`, note: t("The watch's sensor, warmed by your wrist") });
  }
  return rows;
}

function Closing({ m, time, children }: { m: Model; time?: Stat[]; children?: ReactNode }) {
  const { activity: a, thresholds, week } = m.detail;
  const pace = a.sport === "Run" ? paceOver(a.sport, a.distanceM, a.durationS) : null;
  return (
    <div className="ad-cols">
      {children}
      <TimeCard rows={time ?? timeRows(m)} style={{ flex: "1 1 240px" }} />
      {m.percent != null ? <EffortCard percent={m.percent} level={m.level} sentence={thresholdPaceSentence(pace, thresholds?.paceSPerKm)} style={{ flex: "1 1 280px" }} /> : m.miss(t("Effort"), "1 1 280px", 150)}
      {week ? <WeekCard week={week} style={{ flex: "1 1 240px" }} /> : m.miss(t("In the week"), "1 1 240px", 150)}
    </div>
  );
}

function NotRead({ m }: { m: Model }) {
  const d = m.detail;
  if (m.origin === "synced" || d.streams || d.route || d.laps.length > 0 || d.zones.length > 0) return null;
  return <div className="notice" role="status">{t("Charts appear once your phone has read the recording.")}</div>;
}

// ------------------------------------------------------- run, ride and others

function PaceLayout({ m }: { m: Model }) {
  const { detail, track } = m;
  const { activity: a, streams, thresholds: thr, extras } = detail;
  const ride = a.sport === "Ride", run = a.sport === "Run";
  const laps = watchLaps(detail);

  const view = useMemo(() => {
    const step = distanceStep();
    // The watch's automatic laps stand in for splits when they are in the shown unit (or nothing else is recorded).
    const auto = detail.laps.length > 0 && lapsAreAutomatic(detail.laps)
      && (!imperial() || !track?.dist || Math.abs((detail.laps[0].distanceM ?? 0) - step) <= 30 || detail.laps.length === 1);
    const base: SplitRow[] = !paceUnit(a.sport) ? []
      : auto ? rowsFromLaps(detail.laps, track, streams, a.sport, step)
      : track?.dist && streams ? splitsFromTrack(track, streams, a.sport, step) : [];
    const lapRows = laps ? rowsFromLaps(laps, track, streams, a.sport, step) : null;
    const whole = base.length ? totalRow(base, "Total") : null;
    const climbs = ride && track && streams ? findClimbs(track, streams) : [];
    // FTP is a cycling mark: a run's power is charted, never scored against it.
    const power = track && enough(streams?.power) ? powerNumbers(track, streams.power, ride ? thr?.ftp : null) : null;
    return { base, lapRows, whole, climbs, power };
  }, [detail, track, streams, laps, a.sport, ride, thr?.ftp]);
  const { base, lapRows, whole, climbs, power } = view;

  const pace = paceOver(a.sport, a.distanceM, a.durationS);
  const gap = run && whole?.gapS != null && pace != null && Math.abs(whole.gapS - pace) >= 1 ? whole.gapS : null;
  const climb = streams && track ? totalClimb(m, streams) : null;

  const details: Stat[] = [];
  if (gap != null) details.push({ label: t("Avg grade-adjusted pace"), value: `${clock(Math.round(paceIn(gap)))} ${paceUnitLabel()}` });
  if (a.elevationGainM != null) details.push({ label: t("Elevation gain"), value: height(a.elevationGainM), note: climb ? t("Loss {height}", { height: height(climb.down) }) : "" });
  if (a.avgHr != null) details.push({ label: t("Avg heart rate"), value: `${a.avgHr} bpm`, note: thr?.maxHr ? t("{pct}% of the max", { pct: Math.floor((a.avgHr / thr.maxHr) * 100) }) : "" });
  if (a.maxHr != null) details.push({ label: t("Max heart rate"), value: `${a.maxHr} bpm` });
  if (ride && enough(streams?.pace)) details.push({ label: t("Max speed"), value: speedText(Math.max(...streams.pace)) });
  if (a.calories != null) details.push({ label: t("Calories"), value: `${thousands(a.calories)} kcal` });
  if (a.load != null) details.push({ label: t("Training load"), value: String(a.load), note: t("From time and heart rate") });
  if (a.cadence != null) details.push({ label: t("Avg cadence"), value: `${a.cadence} ${ride ? "rpm" : "spm"}`, note: enough(streams?.cadence) ? t("Max {value}", { value: Math.round(Math.max(...streams.cadence)) }) : "" });
  const avgPower = a.avgPowerW ?? power?.avg ?? null;
  if (avgPower != null) details.push({ label: t("Avg power"), value: `${Math.round(avgPower)} W`, note: power ? t("Max {value}", { value: Math.round(power.max) }) : "" });
  if (run && whole?.strideM != null) details.push({ label: t("Avg stride length"), value: `${heightIn(whole.strideM).toFixed(2)} ${heightUnit()}` });
  if (whole?.groundContactMs != null) details.push({ label: t("Avg ground contact"), value: `${Math.round(whole.groundContactMs)} ms` });

  // Analysis rows, in the phone's order.
  const findings: Finding[] = [];
  const kind = track ? workoutKind({ sport: a.sport, laps: laps ?? [], hr: streams?.hr ?? null, dt: track.dt, movingS: a.durationS, thresholdHr: thr?.hr, avgHr: a.avgHr }) : null;
  if (kind) findings.push({ title: t(kind), note: t("Workout type") });
  if (track && streams && kind !== "Intervals") {
    const drift = run && track.dist ? decoupling(track, track.speed, streams.hr) : ride && enough(streams.power) ? decoupling(track, streams.power, streams.hr) : null;
    if (drift != null) findings.push({ title: decouplingTitle(drift), note: ride ? t("Heart rate against power") : t("Heart rate against pace") });
    const split = run ? pacingSplit(track, streams.elevation) : null;
    if (split != null) findings.push(pacingFinding(split));
  }
  if (gap != null && pace != null && Math.abs(pace - gap) >= 3) {
    findings.push({ title: t("Grade-adjusted pace {pace}", { pace: `${clock(Math.round(paceIn(gap)))} ${paceUnitLabel()}` }), note: pace > gap ? t("{amount} of climbing", { amount: paceGap(pace - gap) }) : t("{amount} from the descents", { amount: paceGap(gap - pace) }) });
  }
  if (run && a.distanceM != null && a.distanceM >= 3000 && a.durationS >= 1200 && a.avgHr) {
    findings.push({ title: t("{distance} per heartbeat", { distance: `${heightIn(((a.distanceM / a.durationS) * 60) / a.avgHr).toFixed(2)} ${heightUnit()}` }), note: t("Efficiency") });
  }
  if (ride && power?.intensity != null) findings.push({ title: intensityLabel(power.intensity), note: t("Intensity factor {n}", { n: power.intensity.toFixed(2) }) });
  if (ride && power?.variability != null && a.durationS >= 1200) findings.push({ title: variabilityLabel(power.variability), note: t("Variability {n}", { n: power.variability.toFixed(2) }) });

  // Pace zones: runs with a threshold pace, counting only the samples that were moving.
  const paceLines: ZoneLine[] = [];
  const thrPace = run ? thr?.paceSPerKm : undefined;
  if (thrPace && track && enough(streams?.pace)) {
    const seconds = timeInZones(streams.pace, track.dt, (v) => paceZoneOf(v, thrPace), PACE_ZONE_RATIOS.length + 1, (v) => v > 1250);
    zoneShares(seconds.map((s) => ({ seconds: s }))).rows.forEach((z, i) => {
      paceLines.push({ name: `Z${i + 1} ${t(EFFORT_LEVELS[i].title)}`, range: paceZoneRange(i, thrPace), seconds: z.seconds, share: z.share, color: zoneColor(i) });
    });
  }
  const powerLines: ZoneLine[] = [];
  if (ride && thr?.ftp && track && enough(streams?.power)) {
    const ftp = thr.ftp;
    const seconds = timeInZones(streams.power, track.dt, (v) => powerZoneOf(v, ftp), POWER_ZONE_NAMES.length);
    zoneShares(seconds.map((s) => ({ seconds: s }))).rows.forEach((z, i) => {
      if (z.seconds >= 30) powerLines.push({ name: `Z${i + 1} ${t(POWER_ZONE_NAMES[i])}`, range: powerZoneRange(i, ftp), seconds: z.seconds, share: z.share, color: `var(--pz-${i + 1})` });
    });
  }

  const powerItems: Stat[] = [];
  if (ride && power) {
    if (power.np != null) powerItems.push({ label: t("Normalized power"), value: `${Math.round(power.np)} W` });
    powerItems.push({ label: t("Avg power"), value: `${Math.round(avgPower ?? power.avg)} W`, note: t("Max {value}", { value: `${Math.round(power.max)} W` }) });
    if (power.intensity != null) powerItems.push({ label: t("Intensity factor"), value: power.intensity.toFixed(2) });
    if (power.stress != null) powerItems.push({ label: t("Training stress"), value: power.stress.toFixed(1) });
    if (power.variability != null) powerItems.push({ label: t("Variability"), value: power.variability.toFixed(2) });
    if (a.cadence != null) powerItems.push({ label: t("Avg cadence"), value: `${a.cadence} rpm`, note: enough(streams?.cadence) ? t("Max {value}", { value: `${Math.round(Math.max(...streams.cadence))} rpm` }) : "" });
  }
  const climbTime = climbs.reduce((s, c) => s + c.seconds, 0);
  const climbPower = climbs.every((c) => c.powerW != null) && climbTime > 0 ? climbs.reduce((s, c) => s + (c.powerW as number) * c.seconds, 0) / climbTime : null;

  // A longer split (in km or mi) is offered once it gives at least two rows.
  const lengths = [1, 5, 10].filter((k) => k === 1 || base.length > k);
  const dynamics: ChartRow[] = [];
  if (run && streams) {
    const dyn = (key: string, label: string, values: number[] | null | undefined, unit: string, color: string, digits: number, shown: (v: number) => number = (v) => v) => {
      if (!enough(values)) return;
      const [lo, hi] = extent(values, (Math.max(...values) - Math.min(...values)) * 0.15 || 1);
      const avg = values.reduce((s, v) => s + v, 0) / values.length;
      const text = (v: number) => shown(v).toFixed(digits);
      dynamics.push({ key, label, sub: t("Avg {value}", { value: `${text(avg)} ${unit}` }), height: 80, values, low: lo, high: hi, text, unit, describe: t("{what} from {low} to {high} {unit}", { what: label, low: text(Math.min(...values)), high: text(Math.max(...values)), unit }), draw: { kind: "line", color } });
    };
    dyn("gct", t("Ground contact"), streams.groundContact, "ms", "var(--h-cyan)", 0);
    dyn("vo", t("Vertical oscillation"), streams.verticalOsc, bodyHeightUnit(), "var(--h-sky)", 1, bodyHeightIn);
    dyn("stride", t("Stride length"), streams.stride, heightUnit(), "var(--h-orange)", 2, heightIn);
  }

  const lapSpeeds = (laps ?? []).map((l) => (l.distanceM && l.durationS > 0 ? l.distanceM / l.durationS : 0));
  const quickest = lapSpeeds.filter((v) => v > 0).length >= 2 ? lapSpeeds.indexOf(Math.max(...lapSpeeds)) : -1;
  const records = extras?.records ?? [];
  const sideRecords = ride && records.length > 0;

  return (
    <>
      <Headline m={m} items={paceItems(m)} />
      <NotRead m={m} />

      {detail.route || details.length > 0 || m.origin === "synced" ? (
        <div className="ad-cols">
          <MapCard m={m} />
          {details.length > 0 ? (
            <Card aria-label={t("Details")} clip style={{ flex: "1 1 400px", display: "flex", flexDirection: "column" }}>
              <div className="ad-head"><h2 className="h2">{t("Details")}</h2></div>
              <div style={{ flex: detail.route ? 1 : undefined, display: "grid" }}><StatGrid items={details} cols={detail.route ? 2 : 4} /></div>
            </Card>
          ) : m.miss(t("Details"), "1 1 400px", 200)}
        </div>
      ) : null}

      {powerItems.length > 0 || powerLines.length > 0 || climbs.length > 1 || (ride && m.origin === "synced") ? (
        <div className="ad-cols">
          {powerItems.length > 0 ? (
            <Card aria-label={t("Power")} clip style={{ flex: "1.2 1 420px" }}>
              <div className="ad-head"><h2 className="h2">{t("Power")}</h2>{thr?.ftp ? <span className="ad-sub">FTP {Math.round(thr.ftp)}</span> : null}</div>
              <StatGrid items={powerItems} cols={3} />
              {climbs.length > 1 && climbPower != null ? (
                <p className="ad-foot">{t("Most of the work was on the {n} climbs: {time} of the ride, at an average of {power} W.", { n: climbs.length, time: clock(Math.round(climbTime)), power: Math.round(climbPower) })}</p>
              ) : null}
            </Card>
          ) : ride ? m.miss(t("Power"), "1.2 1 420px", 220) : null}
          {powerLines.length > 0 ? (
            <Card aria-label={t("Power zones")} className="ad-pad" style={{ flex: "1 1 360px", gap: 10 }}>
              <h2 className="h2">{t("Power zones")}</h2>
              <ZoneBar zones={powerLines} />
              <ZoneRows zones={powerLines} dot />
            </Card>
          ) : ride ? m.miss(t("Power zones"), "1 1 360px", 220) : null}
          {climbs.length > 1 ? <ClimbsCard climbs={climbs} gainM={a.elevationGainM} /> : ride && !enough(streams?.elevation) ? m.miss(t("Climbs"), "1 1 320px", 220) : null}
        </div>
      ) : null}

      {extras?.summary || findings.length > 0 || extras?.relativeEffort || m.origin === "synced" ? (
        <div className="ad-cols">
          {extras?.summary ? <SummaryCard text={extras.summary} style={{ flex: "1.3 1 380px" }} /> : m.miss(t("Summary"), "1.3 1 380px", 150)}
          {findings.length > 0 ? <FindingsCard findings={findings} style={{ flex: "1 1 300px" }} /> : m.miss(t("Analysis"), "1 1 300px", 150)}
          {extras?.relativeEffort ? <RelativeEffortCard effort={extras.relativeEffort} link style={{ flex: "1 1 300px" }} /> : m.miss(t("Relative Effort"), "1 1 300px", 150)}
        </div>
      ) : null}

      {base.length === 0 && !lapRows && paceUnit(a.sport) ? m.miss(t("Splits"), undefined, 200) : null}
      <SplitsCard
        key={a.id} sport={a.sport} base={base} lengths={lengths} startLength={ride && lengths.includes(5) ? 5 : 1} laps={lapRows} hue={m.hue}
        total={{
          durationS: a.durationS, distanceM: a.distanceM ?? whole?.distanceM ?? 0,
          ...(a.avgHr != null ? { avgHr: a.avgHr } : {}), ...(a.maxHr != null ? { maxHr: a.maxHr } : {}), ...(a.cadence != null ? { cadence: a.cadence } : {}),
          ...(avgPower != null ? { powerW: avgPower } : {}), ...(climb ? { ascentM: climb.up, descentM: climb.down } : {}),
        }}
        elapsedS={extras?.elapsedS} movingS={a.durationS} currentM={m.atM} chosen={m.chosen} onChoose={m.choose}
        zoneColor={thrPace ? (r) => zoneColor(paceZoneOf(r.distanceM > 0 ? (r.durationS / r.distanceM) * 1000 : thrPace, thrPace)) : undefined}
      />

      {streams ? (
        <div className="ad-cols" data-top>
          <ChartsCard m={m} marks={lapMarks(laps, streams)} />
          <div className="ad-stack" style={{ flex: "1 1 360px" }}>
            <HrZones m={m} missing />
            {paceLines.length > 0 ? (
              <ZoneCard
                title={t("Pace zones")} aside={t("Threshold {pace}", { pace: `${clock(Math.round(paceIn(thrPace as number)))} ${paceUnitLabel()}` })} zones={paceLines}
                sentence={mostly(paceLines, EFFORT_LEVELS.map((l) => l.title), EFFORT_LEVELS.map((l) => l.meaning))}
              />
            ) : run ? m.miss(t("Pace zones"), undefined, 220) : null}
            {sideRecords ? <RecordsCard title={t("Ride records")} rows={records} /> : ride ? m.miss(t("Ride records"), undefined, 150) : null}
          </div>
        </div>
      ) : (
        <div className="ad-cols" data-top>
          {m.miss(t("Charts"), "2 1 620px", 420)}
          <div className="ad-stack" style={{ flex: "1 1 360px" }}>
            <HrZones m={m} missing />
            {run ? m.miss(t("Pace zones"), undefined, 220) : null}
            {ride ? m.miss(t("Ride records"), undefined, 150) : null}
          </div>
        </div>
      )}

      {dynamics.length > 0 && streams ? (
        <Card aria-label={t("Running dynamics")} className="ad-pad" style={{ gap: 14 }}>
          <h2 className="h2">{t("Running dynamics")}</h2>
          <ActivityChartStack rows={dynamics} n={streams.x.length} index={m.index} onIndex={m.setIndex} grid small valueText={positionText(m)} />
        </Card>
      ) : run ? m.miss(t("Running dynamics"), undefined, 150) : null}

      <Closing m={m}>
        {laps ? (
          <Card aria-label={t("Laps from your watch")} className="ad-table" style={{ flex: "1.3 1 360px" }}>
            <div style={{ minWidth: 340 }}>
              <div className="ad-head"><h2 className="h2">{t("Laps")}</h2><span className="ad-sub">{t("{n} from your watch", { n: laps.length })}</span></div>
              <div className="ad-th" style={{ gridTemplateColumns: "30px repeat(4, minmax(0, 1fr))" }}>
                <span>#</span><span className="ad-r">{t("Dist")}</span><span className="ad-r">{t("Time")}</span><span className="ad-r">{ride ? t("Speed") : t("Pace")}</span><span className="ad-r">{t("HR")}</span>
              </div>
              {laps.map((l, k) => (
                <div key={k} className="ad-tr" title={l.name} style={{ gridTemplateColumns: "30px repeat(4, minmax(0, 1fr))", minHeight: 40, whiteSpace: "nowrap" }}>
                  <span className="ad-dimcell">{l.n}</span>
                  <span className="ad-r">{l.distanceM != null ? `${distanceIn(l.distanceM).toFixed(2)} ${distanceUnit()}` : "—"}</span>
                  <span className="ad-r ad-b">{exact(l.durationS)}</span>
                  <span className="ad-r" style={k === quickest ? { color: "var(--h-rose-ink)", fontWeight: 700 } : undefined}>{formatPaceValue(a.sport, paceOver(a.sport, l.distanceM, l.durationS))}</span>
                  <span className="ad-r">{l.avgHr ?? "—"}</span>
                </div>
              ))}
            </div>
          </Card>
        ) : null}
      </Closing>

      {(records.length > 0 && !sideRecords) || extras?.weather || extras?.journal || extras?.gear || m.origin === "synced" ? (
        <div className="ad-cols">
          {ride ? null : records.length > 0 ? <RecordsCard title={t("Best efforts")} rows={records} medal style={{ flex: "1.3 1 360px" }} /> : run ? m.miss(t("Best efforts"), "1.3 1 360px", 200) : null}
          {extras?.weather ? <WeatherCard weather={extras.weather} style={{ flex: "1 1 280px" }} /> : m.miss(t("Weather"), "1 1 280px", 200)}
          {extras?.journal || extras?.gear || m.origin === "synced" ? (
            <div className="ad-stack" style={{ flex: "1 1 300px" }}>
              {extras?.journal ? <JournalCard journal={extras.journal} /> : m.miss(t("How it went"), undefined, 110)}
              {extras?.gear ? <GearCard gear={extras.gear} /> : m.miss(t("Gear"), undefined, 80)}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function ClimbsCard({ climbs, gainM }: { climbs: readonly Climb[]; gainM: number | null }) {
  const total = climbs.reduce((s, c) => s + c.gainM, 0);
  return (
    <Card aria-label={t("Climbs")} clip style={{ flex: "1 1 320px" }}>
      <div className="ad-head"><h2 className="h2">{t("Climbs")}</h2><span className="ad-sub">{gainM != null ? t("{n} of {total}", { n: Math.round(heightIn(total)), total: height(gainM) }) : `${Math.round(heightIn(total))} ${heightUnit()}`}</span></div>
      {climbs.map((c, k) => (
        <div key={k} className="ad-item" data-n>
          <i>{k + 1}</i>
          <span>
            <b>{t("{distance} at {grade}%", { distance: `${distanceIn(c.toM - c.fromM).toFixed(2)} ${distanceUnit()}`, grade: (c.grade * 100).toFixed(1) })}</b>
            <span className="ad-sub">{[`+${Math.round(heightIn(c.gainM))} ${heightUnit()}`, c.powerW != null ? `${Math.round(c.powerW)} W` : "", c.hr != null ? `${Math.round(c.hr)} bpm` : ""].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="num">{clock(Math.round(c.seconds))}</span>
        </div>
      ))}
    </Card>
  );
}

// -------------------------------------------------------------------- swim

function SwimLayout({ m }: { m: Model }) {
  const { detail, track } = m;
  const { activity: a, streams, extras } = detail;
  const swim = extras?.swim && extras.swim.lengths.length > 0 ? extras.swim : null;
  const numbers = swim ? swimNumbers(swim) : null;
  const laps = detail.steps?.length ? detail.steps : detail.laps;
  const lapRows = !swim && laps.length > 0 ? rowsFromLaps(laps, track, streams, a.sport, 100) : null;
  const lines = hrZoneLines(m.hrZones).filter((z) => z.seconds > 0);
  const hrRow = chartRows(m).filter((r) => r.key === "hr").map((r) => ({ ...r, draw: { kind: "line" as const, color: "var(--h-rose)", area: true } }));
  const others = chartRows(m).filter((r) => r.key !== "hr");
  const time: Stat[] = numbers
    ? [{ label: t("Moving time"), value: exact(numbers.activeS) }, { label: t("Elapsed time"), value: exact(a.durationS), ...(numbers.restS > 0 ? { note: t("{time} resting at the wall", { time: clock(Math.round(numbers.restS)) }) } : {}) }]
    : timeRows(m);
  const pool = a.sportName !== "Open water" && !detail.route;

  const heart = streams && hrRow.length > 0 ? (
    <Card aria-label={t("Heart rate")} className="ad-pad">
      <ActivityChartStack rows={hrRow} n={streams.x.length} index={m.index} onIndex={m.setIndex} valueText={positionText(m)} />
      <div className="ad-axis">{axisTicks(a.sport, streams).map((tick, k) => <span key={k}>{tick}</span>)}</div>
      {lines.length > 0 ? <><ZoneBar zones={lines} /><ZoneRows zones={lines} dot /></> : null}
    </Card>
  ) : m.miss(t("Heart rate"), undefined, 240);
  const side = (
    <>
      {heart}
      {extras?.records?.length ? <RecordsCard title={t("Swim records")} rows={extras.records} /> : m.miss(t("Swim records"), undefined, 150)}
      {extras?.summary ? <SummaryCard text={extras.summary} /> : m.miss(t("Summary"), undefined, 150)}
    </>
  );

  return (
    <>
      <Headline m={m} items={paceItems(m)} />
      <NotRead m={m} />
      {!swim && pool ? (
        <>
          <div className="ad-cols">
            {m.miss(t("Swim"), "1.3 1 480px", 240)}
            {m.miss(t("Sets"), "1 1 380px", 240)}
          </div>
          {m.miss(t("Length by length"), undefined, 260)}
        </>
      ) : null}
      {swim ? (
        <>
          <div className="ad-cols">
            <SwimCard data={swim} style={{ flex: "1.3 1 480px" }} />
            <SwimSetsCard data={swim} style={{ flex: "1 1 380px" }} />
          </div>
          <LengthChart data={swim} />
          <div className="ad-cols" data-top>
            <LengthsTable data={swim} style={{ flex: "1.4 1 520px" }} />
            <div className="ad-stack" style={{ flex: "1 1 380px" }}>{side}</div>
          </div>
        </>
      ) : (
        <>
          {detail.route ? <div className="ad-cols"><MapCard m={m} /></div> : null}
          {lapRows ? (
            <SplitsCard
              key={a.id} sport={a.sport} base={[]} lengths={[1]} startLength={1} laps={lapRows} hue={m.hue} movingS={a.durationS} elapsedS={extras?.elapsedS}
              total={{ durationS: a.durationS, distanceM: a.distanceM ?? 0, ...(a.avgHr != null ? { avgHr: a.avgHr } : {}), ...(a.maxHr != null ? { maxHr: a.maxHr } : {}) }}
              currentM={m.atM} chosen={m.chosen} onChoose={m.choose}
            />
          ) : null}
          <div className="ad-cols" data-top>
            {streams && others.length > 0 ? (
              <Card aria-label={t("Charts")} className="ad-charts">
                <div className="ad-between"><h2 className="h2">{t("Charts")}</h2><span className="ad-note">{tr("At {where}", { where: <strong style={{ color: "var(--fg)" }}>{positionText(m)}</strong> })}</span></div>
                <ActivityChartStack rows={others} n={streams.x.length} index={m.index} onIndex={m.setIndex} valueText={positionText(m)} />
              </Card>
            ) : pool ? m.miss(t("Lengths"), "1.4 1 520px", 320) : null}
            <div className="ad-stack" style={{ flex: "1 1 380px" }}>{side}</div>
          </div>
        </>
      )}
      <Closing m={m} time={time}>{null}</Closing>
      {extras?.journal ? <JournalCard journal={extras.journal} /> : m.miss(t("How it went"), undefined, 110)}
    </>
  );
}

// ---------------------------------------------------------------- strength

function StrengthLayout({ m, actions, notice }: { m: Model; actions: ReactNode; notice: ReactNode }) {
  const { detail, track } = m;
  const [editing, setEditing] = useState(false);
  // The watch's sets are corrected on this computer's own data, never the sample athlete's.
  const editable = m.origin === "synced" && detail.editSets != null;
  const { activity: a, streams, scales, extras, labels } = detail;
  const session = extras?.strength ?? null;
  const workout = extras?.workout ?? null;
  const hr = enough(streams?.hr) ? streams.hr : null;
  const timing = useMemo(() => (workout ? setTimings(workout.exercises, track?.time ?? null, hr) : undefined), [workout, track, hr]);
  const lifted = workout?.liftedKg ?? 0;
  const stats: HeroStat[] = [];
  if (lifted > 0) stats.push({ label: t("Time"), value: clock(Math.round(a.durationS)) });
  if (workout) {
    stats.push({ label: t("Sets"), value: thousands(workout.sets) });
    if (workout.reps > 0) stats.push({ label: t("Reps"), value: thousands(workout.reps) });
    stats.push({ label: t("Exercises"), value: thousands(workout.exercises.length) });
  }
  if (a.avgHr != null) stats.push({ label: t("Avg HR"), value: `${a.avgHr}` });
  if (!workout && a.calories != null) stats.push({ label: t("Calories"), value: thousands(a.calories) });
  const sets = session ? session.exercises.reduce((s, ex) => s + ex.sets.filter((x) => !x.warmUp).length, 0) : 0;
  const timeline = track && hr && scales?.hr ? (
    <TimelineCard
      session={session} track={track} hr={hr} range={scales.hr} durationS={a.durationS} legend={workout?.exercises.map((x) => x.name)}
      label={labels?.hr ?? (sets ? t("Heart rate across the session with the {n} sets marked", { n: sets }) : t("Heart rate across the session"))}
      style={{ flex: "2 1 560px" }}
    />
  ) : null;
  // The muscles worked most, by name, beside the figure: the hardest level shown is the bright one.
  const worked = (session?.muscles ?? []).slice(0, 4);
  const muscles: HeroMuscle[] = worked.map((x) => {
    const level = muscleLevel(x.sets);
    return { name: x.name, level: level ? tx("intensity", level) : "", ...(level && level === muscleLevel(worked[0].sets) ? { hot: true } : {}) };
  });
  const drawn = session?.figure ? <TurntableFigure light={session.figure.light} dark={session.figure.dark} label={session.figure.label} width={370} height={420} /> : undefined;
  // The workout's own muscles on the 3D figure when they're known; the drawn figure if the computer can't show it.
  const figure = session?.muscles?.some((x) => x.key) ? (
    <Suspense fallback={null}>
      <MuscleFigure3D
        paint={workoutPaint(session.muscles)}
        label={t("The muscle figure coloured by how hard each muscle worked: {muscles}.", { muscles: worked.map((x) => x.name.toLowerCase()).join(", ") })}
        fallback={drawn}
      />
    </Suspense>
  ) : drawn;
  const effort = (
    <SessionEffortCard
      effort={extras?.relativeEffort} load={a.load} rest={session ? restStats(session, track?.time ?? null, hr) : null} week={detail.week}
      style={{ flex: "1 1 320px" }}
    />
  );

  return (
    <div className="sg-page sg-wo" style={{ display: "flex", flexDirection: "column", gap: 28 }}>
      <WorkoutHero
        back={{ href: "/strength", label: t("Strength") }}
        when={`${formatDayTime(a.start)}${extras?.device ? ` · ${extras.device}` : ""}`}
        name={workout?.name && workout.name !== t("Workout") ? workout.name : a.name} records={workout?.records}
        big={lifted > 0
          ? { value: thousands(Math.round(weightIn(lifted))), unit: weightUnit(), label: t("Weight lifted") }
          : { value: clock(Math.round(a.durationS)), label: t("Time") }}
        stats={stats} muscles={muscles} figure={figure} actions={actions}
      />
      {notice}
      <NotRead m={m} />
      {timeline || effort ? <div className="ad-cols">{timeline ?? m.miss(t("Timeline"), "2 1 560px", 220)}{effort}</div> : m.miss(t("Timeline"), undefined, 220)}
      {workout?.exercises.length ? (
        <>
          <div className="sg-ex-head">
            <h2 className="sg-h2">{t("Exercises")}</h2>
            <span>
              {detail.editSets?.corrected ? <span>{t("Corrected in C-LINK")}</span> : null}
              {editable ? <Button variant="plain" onClick={() => setEditing(true)}>{t("Edit sets")}</Button> : null}
            </span>
          </div>
          <ExerciseList exercises={workout.exercises} timing={timing} color={timeline ? exerciseColor : undefined} />
        </>
      ) : (
        <div className="notice" role="status">
          {m.origin === "sample" ? t("No sets were logged for this workout.") : t("No sets were logged for this workout. Sets, volume and muscles show when it was logged in C-LINK's gym log on your phone.")}
        </div>
      )}
      {editing ? <Suspense fallback={null}><SetEditor activityId={a.id} onClose={() => setEditing(false)} /></Suspense> : null}
      {session?.muscles?.length || extras?.records?.length ? (
        <div className="ad-cols">
          {session?.muscles?.length ? <MusclesCard session={session} style={{ flex: "2 1 560px" }} /> : null}
          {extras?.records?.length ? <RecordsCard title={t("Lift records")} rows={extras.records} link={{ href: "/strength", label: t("Strength progress") }} style={{ flex: "1 1 300px" }} /> : null}
        </div>
      ) : null}
    </div>
  );
}
