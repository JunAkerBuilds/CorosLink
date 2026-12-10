"use client";
// Three or four at once, usually the same route over weeks: each one's card, the time over the sessions, every
// measure side by side with the best marked and a trend, and the pace kilometre by kilometre.
import { useMemo, type CSSProperties } from "react";
import { Card } from "@/components/ui";
import type { CompareSide } from "@/data/compare";
import type { Origin } from "@/data/core";
import { formatDay, paceOver } from "@/lib/activities";
import { exact, splitsFromTrack } from "@/lib/activityDetail";
import { bestIndex, betterEachTime, daysBetween, metresPerBeat, type Better } from "@/lib/compare";
import { clock } from "@/lib/format";
import { t } from "@/lib/i18n";
import { distanceStep, distanceUnit, paceIn, paceUnitLabel, speedIn, speedUnit, swimPaceIn, swimPaceUnitLabel } from "@/lib/units";
import { activityOf, courseOf, FOOT, secondsText, type FindingFigure } from "./model";
import { CoachTake, Section } from "./parts";

interface Col { side: CompareSide; this: boolean; day: string; shade: string; dash?: string }
interface Row { label: string; unit?: string; values: (number | null)[]; text: (v: number) => string; better: Better }

/** Older ones lighter: the newest of the others is darkest. The one opened is solid ink. */
const SHADES = ["0.4", "0.55", "0.72"];

export function ManyView({ sides, ids, origin, askHref, style }: { sides: readonly CompareSide[]; ids: readonly string[]; origin: Origin; askHref: string; style?: CSSProperties }) {
  const family = sides[0].family;
  const foot = FOOT.includes(family);
  const cols: Col[] = useMemo(() => {
    const ordered = [...sides].sort((x, y) => (x.detail.activity.start < y.detail.activity.start ? -1 : 1));
    let k = 0;
    return ordered.map((side) => {
      const isThis = side === sides[0];
      return { side, this: isThis, day: formatDay(side.detail.activity.start), shade: isThis ? "1" : SHADES[Math.min(SHADES.length - 1, k++ + (SHADES.length - (ordered.length - 1)))], dash: isThis ? undefined : "5 4" };
    });
  }, [sides]);
  const acts = cols.map((c) => c.side.detail.activity);
  const sport = acts[0].sport;
  const pace = (i: number) => paceOver(sport, acts[i].distanceM, acts[i].durationS);
  const paceText = (v: number) => (sport === "Ride" ? speedIn(v).toFixed(1) : sport === "Swim" ? clock(Math.round(swimPaceIn(v))) : clock(Math.round(paceIn(v))));
  const paceUnit = sport === "Ride" ? speedUnit() : sport === "Swim" ? swimPaceUnitLabel() : paceUnitLabel();
  const all: Row[] = [
    { label: t("Time"), values: acts.map((a) => a.durationS), text: exact, better: "lower" },
    { label: sport === "Ride" ? t("Avg speed") : t("Avg pace"), unit: paceUnit, values: acts.map((_, i) => pace(i)), text: paceText, better: sport === "Ride" ? "higher" : "lower" },
    { label: t("Avg heart rate"), unit: "bpm", values: acts.map((a) => a.avgHr), text: (v) => String(Math.round(v)), better: "none" },
    ...(foot ? [{ label: t("Metres a heartbeat"), values: acts.map((a) => metresPerBeat(a.distanceM, a.durationS, a.avgHr)), text: (v: number) => v.toFixed(3), better: "higher" } satisfies Row] : []),
    { label: t("Avg power"), unit: "W", values: acts.map((a) => a.avgPowerW ?? null), text: (v) => String(Math.round(v)), better: sport === "Ride" ? "higher" : "none" },
    { label: t("Cadence"), unit: sport === "Ride" ? "rpm" : "spm", values: acts.map((a) => a.cadence), text: (v) => String(Math.round(v)), better: "none" },
    { label: t("Load"), values: acts.map((a) => a.load), text: (v) => String(Math.round(v)), better: "none" },
    { label: t("Weather"), values: cols.map((c) => c.side.detail.extras?.weather?.tempC ?? null), text: (v) => `${Math.round(v)}°`, better: "none" },
  ];
  const rows = all.filter((r) => r.values.filter((v) => v != null).length >= 2);
  const hasDistance = acts.every((a) => a.distanceM != null);
  const timeRow = rows[0];
  const first = acts[0], lastAct = acts[acts.length - 1];
  const gain = first.durationS - lastAct.durationS;
  const weeks = Math.max(1, Math.round(daysBetween(first.start, lastAct.start) / 7));
  const hrSame = first.avgHr != null && lastAct.avgHr != null && Math.abs(first.avgHr - lastAct.avgHr) <= 2;
  const each = betterEachTime(timeRow.values, "lower");
  const figures: FindingFigure[] = [];
  const pb = acts.map((a) => metresPerBeat(a.distanceM, a.durationS, a.avgHr));
  if (foot && pb[0] != null && pb[pb.length - 1] != null) figures.push({ label: t("Metres a heartbeat"), value: `${pb[pb.length - 1]!.toFixed(3)}`, note: t("was {value} on {day}", { value: pb[0]!.toFixed(3), day: cols[0].day }), winner: pb[pb.length - 1]! > pb[0]! ? "this" : pb[pb.length - 1]! < pb[0]! ? "other" : "same" });
  const p0 = pace(0), pn = pace(acts.length - 1);
  if (p0 != null && pn != null) figures.push({ label: rows[1].label, value: `${paceText(pn)} ${paceUnit}`, note: t("was {value} on {day}", { value: paceText(p0), day: cols[0].day }), winner: (sport === "Ride" ? pn > p0 : pn < p0) ? "this" : "other" });
  figures.push({ label: t("Time"), value: exact(lastAct.durationS), note: t("was {value} on {day}", { value: exact(first.durationS), day: cols[0].day }), winner: gain > 0.5 ? "this" : gain < -0.5 ? "other" : "same" });

  return (
    <>
      <div className="cmp-many-cards" style={style}>
        {cols.map((c) => (
          <Card key={c.side.detail.activity.id} className="cmp-many-card" data-this={c.this || undefined} aria-label={activityOf(c.side).name}>
            <div className="ad-between">
              <span className="cmp-eyebrow"><i aria-hidden="true" className="cmp-swatch" data-side={c.this ? "this" : "other"} style={{ opacity: c.shade, ["--cmp-line" as string]: "var(--fg)" }} /><b>{c.day}</b></span>
              {c.this ? <span className="cmp-this-pill">{t("This one")}</span> : null}
            </div>
            <small>{activityOf(c.side).name}</small>
            <div className="cmp-many-figs">
              <span><small>{t("Time")}</small><b className="num">{exact(c.side.detail.activity.durationS)}</b></span>
              {c.side.detail.activity.distanceM ? <span><small>{rows[1].label}</small><b className="num">{paceText(pace(cols.indexOf(c)) ?? 0)}<small> {paceUnit}</small></b></span> : null}
            </div>
          </Card>
        ))}
      </div>

      <div className="ad-cols">
        <Section title={t("Time")} aside={each ? t("Faster every time") : undefined} style={{ flex: "1.3 1 440px" }}>
          <div className="cmp-ahead">
            <span className="num cmp-huge">{secondsText(gain)}</span>
            <span>{gain >= 0 ? t("faster in {n} weeks", { n: weeks }) : t("slower in {n} weeks", { n: weeks })}{hrSame ? `, ${t("at the same heart rate")}` : ""}</span>
          </div>
          <TimeLine cols={cols} />
        </Section>
        <CoachTake ids={ids} origin={origin} figures={figures} footnote={t("Written from all {n} activities' numbers", { n: acts.length })} askHref={askHref} style={{ flex: "1 1 420px" }} />
      </div>

      <Card aria-label={t("Side by side")} className="ad-table">
        <div className="ad-head"><h2 className="h2">{t("Side by side")}</h2><span className="ad-sub">{t("In the trend lines, up is better where better has a way")}</span></div>
        <div role="table" aria-label={t("Side by side")} style={{ minWidth: 640 }}>
          <div className="ad-th" role="row" style={{ gridTemplateColumns: `minmax(150px, 1.6fr) repeat(${cols.length}, minmax(80px, 1fr)) 90px` }}>
            <span role="columnheader">{t("Measure")}</span>
            {cols.map((c) => <span key={c.day + c.side.detail.activity.id} role="columnheader" className="ad-r"><i aria-hidden="true" className="cmp-swatch" data-side={c.this ? "this" : "other"} style={{ opacity: c.shade, ["--cmp-line" as string]: "var(--fg)" }} />{c.day}</span>)}
            <span role="columnheader" className="ad-r">{t("Trend")}</span>
          </div>
          {rows.map((r) => {
            const best = bestIndex(r.values, r.better);
            return (
              <div key={r.label} className="ad-tr" role="row" style={{ gridTemplateColumns: `minmax(150px, 1.6fr) repeat(${cols.length}, minmax(80px, 1fr)) 90px`, minHeight: 42 }}>
                <span role="cell"><b>{r.label}</b>{r.unit ? <small className="cmp-dim"> {r.unit}</small> : null}</span>
                {r.values.map((v, i) => (
                  <span key={i} role="cell" className={`ad-r num${cols[i].this ? " ad-b" : " cmp-dim"}`}>
                    {i === best ? <span className="cmp-best-tag">{t("Best")}</span> : null}{v == null ? "—" : r.text(v)}
                  </span>
                ))}
                <span role="cell" className="ad-r"><Trend values={r.values} better={r.better} /></span>
              </div>
            );
          })}
        </div>
      </Card>

      {hasDistance && foot ? <PaceByKm cols={cols} /> : null}
    </>
  );
}

/** A small line of the values oldest to newest, drawn so that up is better where better has a way. */
function Trend({ values, better }: { values: readonly (number | null)[]; better: Better }) {
  const have = values.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v != null);
  if (have.length < 2) return null;
  const lo = Math.min(...have.map((x) => x.v)), hi = Math.max(...have.map((x) => x.v)), span = hi - lo || 1;
  const up = better === "lower" ? -1 : 1;
  const pt = (x: { v: number; i: number }) => [6 + (x.i / (values.length - 1)) * 68, up > 0 ? 18 - ((x.v - lo) / span) * 14 : 4 + ((x.v - lo) / span) * 14];
  const d = have.map((x, k) => `${k ? "L" : "M"}${pt(x).map((n) => n.toFixed(1)).join(" ")}`).join(" ");
  return (
    <svg aria-hidden="true" width="80" height="22" viewBox="0 0 80 22">
      <path d={d} fill="none" style={{ stroke: "var(--dim)", strokeWidth: 1.5 }} />
      {have.map((x, k) => <circle key={k} cx={pt(x)[0]} cy={pt(x)[1]} r={k === have.length - 1 ? 3 : 2.2} style={{ fill: k === have.length - 1 ? "var(--fg)" : "var(--dim)" }} />)}
    </svg>
  );
}

/** Each one's time, oldest to newest: quicker is higher. */
function TimeLine({ cols }: { cols: readonly Col[] }) {
  const v = cols.map((c) => c.side.detail.activity.durationS);
  const lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const W = 600, H = 150, x = (i: number) => ((i + 0.5) / v.length) * W, y = (s: number) => 18 + ((s - lo) / span) * (H - 36);
  return (
    <>
      <svg role="img" aria-label={t("Time")} width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <path d={v.map((s, i) => `${i ? "L" : "M"}${x(i)} ${y(s)}`).join(" ")} fill="none" style={{ stroke: "var(--dim)", strokeWidth: 1.6, vectorEffect: "non-scaling-stroke" }} />
        {v.map((s, i) => <circle key={i} cx={x(i)} cy={y(s)} r={cols[i].this ? 6 : 4.5} style={{ fill: cols[i].this ? "var(--fg)" : "var(--page)", stroke: cols[i].this ? "var(--page)" : "var(--dim)", strokeWidth: 2, vectorEffect: "non-scaling-stroke" }} />)}
      </svg>
      <div className="cmp-timeline-labels" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((c, i) => <span key={i} data-this={c.this || undefined}><b className="num">{clock(Math.round(v[i]))}</b><small>{c.day}</small></span>)}
      </div>
    </>
  );
}

/** Each one's pace for each whole kilometre (or mile), as steps: faster is higher. */
function PaceByKm({ cols }: { cols: readonly Col[] }) {
  const splits = useMemo(() => cols.map((c) => {
    const course = courseOf(c.side.detail);
    const s = c.side.detail.streams;
    return course && s ? splitsFromTrack(course, s, c.side.detail.activity.sport, distanceStep()).filter((r) => !r.partial).map((r) => (r.durationS / r.distanceM) * 1000) : [];
  }), [cols]);
  const n = Math.max(0, ...splits.map((s) => s.length));
  if (n < 2 || splits.filter((s) => s.length >= 2).length < 2) return null;
  const all = splits.flat(), lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const W = 800, H = 160, step = W / n, y = (p: number) => 12 + ((p - lo) / span) * (H - 24);
  return (
    <Section title={t("Pace by {unit}", { unit: distanceUnit() })} aside={<span className="cmp-legend">{cols.map((c) => <span key={c.side.detail.activity.id}><i aria-hidden="true" className="cmp-swatch" data-side={c.this ? "this" : "other"} style={{ opacity: c.shade, ["--cmp-line" as string]: "var(--fg)" }} />{c.day}</span>)}</span>}>
      <svg role="img" aria-label={t("Pace by {unit}", { unit: distanceUnit() })} width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {Array.from({ length: n - 1 }, (_, k) => <path key={k} d={`M${(k + 1) * step} 0V${H}`} style={{ stroke: "var(--line)", vectorEffect: "non-scaling-stroke" }} />)}
        {splits.map((s, i) => (s.length ? (
          <path key={i} d={s.map((p, k) => `${k ? "L" : "M"}${(k * step).toFixed(1)} ${y(p).toFixed(1)}H${((k + 1) * step).toFixed(1)}`).join(" ")} fill="none"
            style={{ stroke: cols[i].this ? "var(--fg)" : "var(--dim)", opacity: cols[i].shade, strokeWidth: cols[i].this ? 2.6 : 1.6, strokeDasharray: cols[i].dash, vectorEffect: "non-scaling-stroke" }} />
        ) : null))}
      </svg>
      <div className="ad-axis" style={{ display: "grid", gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))`, textAlign: "center" }}>
        {Array.from({ length: n }, (_, k) => <span key={k}>{k === 0 ? `${distanceUnit()} 1` : k + 1}</span>)}
      </div>
      <p className="ad-text">{t("Higher is faster.")}</p>
    </Section>
  );
}

