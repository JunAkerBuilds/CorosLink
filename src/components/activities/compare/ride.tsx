"use client";
// Compare two rides: the best-power curve, the climbs head to head, time in power zones. The speed and heart-rate
// charts over the elevation are the shared ChartsCard.
import { useMemo } from "react";
import { Card } from "@/components/ui";
import { findClimbs, POWER_ZONE_NAMES, powerZoneOf, powerZoneRange, stretch, timeInZones } from "@/lib/activityDetail";
import { bestPower, change, POWER_DURATIONS, spanSeconds } from "@/lib/compare";
import { clock } from "@/lib/format";
import { t, tx } from "@/lib/i18n";
import { distanceIn, distanceUnit, heightIn, heightUnit } from "@/lib/units";
import { dayOf, secondsText, type CourseTrack, type Pair } from "./model";
import { ChangeChip, MiddleBar, Swatch, ZonePairsCard } from "./parts";

const durationText = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? t("{n} min", { n: s / 60 }) : `${s / 3600} h`);

/** Each side's track and power, when it has both. */
const powered = (c: CourseTrack | null, power: readonly number[] | null | undefined) => (c && power && power.length >= 8 ? { time: c.powerTime, power } : null);

export function BestPowerCard({ p, a, b, style }: { p: Pair; a: CourseTrack | null; b: CourseTrack | null; style?: React.CSSProperties }) {
  const pa = powered(a, p.a.detail.streams?.power), pb = powered(b, p.b.detail.streams?.power);
  const curve = useMemo(() => (pa && pb ? { now: bestPower(pa.time, pa.power), was: bestPower(pb.time, pb.power) } : null), [pa, pb]);
  if (!curve) return null;
  const cols = POWER_DURATIONS.map((d, i) => ({ d, now: curve.now[i], was: curve.was[i] })).filter((c): c is { d: number; now: number; was: number } => c.now != null && c.was != null);
  if (cols.length < 2) return null;
  const W = 600, H = 160, top = Math.max(...cols.flatMap((c) => [c.now, c.was])) * 1.08, low = Math.min(...cols.flatMap((c) => [c.now, c.was])) * 0.85;
  const x = (k: number) => (k / (cols.length - 1)) * W, y = (v: number) => H - ((v - low) / (top - low || 1)) * H;
  const line = (pick: (c: { now: number; was: number }) => number) => cols.map((c, k) => `${k ? "L" : "M"}${x(k).toFixed(1)} ${y(pick(c)).toFixed(1)}`).join(" ");
  const nss = { vectorEffect: "non-scaling-stroke" } as const;
  return (
    <Card aria-label={t("Best power")} className="ad-pad" style={style}>
      <div className="ad-between"><h2 className="h2">{t("Best power")}</h2><span className="cmp-legend"><span><Swatch side="this" color="var(--h-amber)" />{dayOf(p.a)}</span><span><Swatch side="other" />{dayOf(p.b)}</span></span></div>
      <svg role="img" aria-label={t("Best power")} width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <path d={`${line((c) => c.now)} L${W} ${H} L0 ${H} Z`} style={{ fill: "var(--h-amber)", opacity: 0.12 }} />
        <path d={line((c) => c.was)} fill="none" style={{ stroke: "var(--dim)", strokeWidth: 1.6, strokeDasharray: "5 4", ...nss }} />
        <path d={line((c) => c.now)} fill="none" style={{ stroke: "var(--h-amber)", strokeWidth: 2.2, ...nss }} />
      </svg>
      <div className="cmp-power-cols" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((c) => {
          const ch = change(c.now, c.was, "higher", 0.5);
          return (
            <div key={c.d}>
              <small>{durationText(c.d)}</small>
              <b className="num">{Math.round(c.now)}</b>
              <small>{t("was {value}", { value: Math.round(c.was) })}</small>
              <span className="cmp-signed" data-winner={ch.winner}>{`${c.now >= c.was ? "+" : "−"}${Math.round(Math.abs(c.now - c.was))} W`}</span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** The climbs of this ride, each timed on the other over the same stretch of road. Only on the same route. */
export function ClimbsCard({ p, a, b, style }: { p: Pair; a: CourseTrack; b: CourseTrack; style?: React.CSSProperties }) {
  const rows = useMemo(() => {
    const sa = p.a.detail.streams, sb = p.b.detail.streams;
    if (!sa || !sb) return [];
    // The other ride's distance runs a little long or short of this one's: its places are scaled to match.
    const k = b.dist[b.dist.length - 1] / a.dist[a.dist.length - 1];
    return findClimbs(a, sa).map((c) => {
      const from = c.fromM * k, to = c.toM * k;
      const other = stretch(b, sb, "Ride", from, to, "", 1);
      return { c, was: spanSeconds(b, from, to), wasW: other?.powerW ?? null };
    });
  }, [p.a.detail, p.b.detail, a, b]);
  if (rows.length === 0) return null;
  const most = Math.max(...rows.map((r) => Math.abs(r.c.seconds - r.was)), 1);
  const faster = rows.filter((r) => r.c.seconds < r.was - 0.5).length;
  const sumNow = rows.reduce((s, r) => s + r.c.seconds, 0), sumWas = rows.reduce((s, r) => s + r.was, 0);
  const grid = { gridTemplateColumns: "28px minmax(140px, 2fr) minmax(70px, 1fr) minmax(70px, 1fr) minmax(80px, 1.2fr) minmax(90px, 1fr)" };
  const words = (d: number) => (Math.abs(d) < 0.5 ? t("Same") : d < 0 ? t("{amount} faster", { amount: secondsText(d) }) : t("{amount} slower", { amount: secondsText(d) }));
  return (
    <Card aria-label={t("Climbs, head to head")} className="ad-table" style={style}>
      <div className="ad-head"><h2 className="h2">{t("Climbs, head to head")}</h2><span className="ad-sub">{faster === rows.length ? t("Every climb quicker") : t("{n} of {total} quicker", { n: faster, total: rows.length })}</span></div>
      <div role="table" aria-label={t("Climbs, head to head")} style={{ minWidth: 560 }}>
        <div className="ad-th" role="row" style={grid}>
          <span role="columnheader" /><span role="columnheader">{t("Climb")}</span><span role="columnheader" className="ad-r">{dayOf(p.a)}</span><span role="columnheader" className="ad-r">{dayOf(p.b)}</span>
          <span role="columnheader" className="cmp-mid-head">{t("Slower · faster")}</span><span role="columnheader" className="ad-r">{tx("difference", "Change")}</span>
        </div>
        {rows.map(({ c, was, wasW }, i) => {
          const ch = change(c.seconds, was, "lower", 0.5);
          return (
            <div key={i} className="ad-tr" role="row" style={{ ...grid, minHeight: 52 }}>
              <span role="cell" className="cmp-n">{i + 1}</span>
              <span role="cell" className="cmp-cell2"><b>{t("Climb {n}", { n: i + 1 })}</b><small>{t("{distance} at {grade}%", { distance: `${distanceIn(c.toM - c.fromM).toFixed(1)} ${distanceUnit()}`, grade: (c.grade * 100).toFixed(1) })} · {t("{height} up", { height: `${Math.round(heightIn(c.gainM))} ${heightUnit()}` })}</small></span>
              <span role="cell" className="ad-r cmp-cell2"><b className="num">{clock(Math.round(c.seconds))}</b><small>{c.powerW != null ? `${Math.round(c.powerW)} W` : ""}</small></span>
              <span role="cell" className="ad-r cmp-cell2 cmp-dim"><span className="num">{clock(Math.round(was))}</span><small>{wasW != null ? `${Math.round(wasW)} W` : ""}</small></span>
              <span role="cell"><MiddleBar diff={c.seconds - was} most={most} /></span>
              <span role="cell" className="ad-r"><ChangeChip change={ch} words={words(c.seconds - was)} /></span>
            </div>
          );
        })}
        <div className="ad-total" role="row" style={grid}>
          <span role="cell" /><span role="cell">{t("All climbs")}</span>
          <span role="cell" className="ad-r num">{clock(Math.round(sumNow))}</span><span role="cell" className="ad-r num">{clock(Math.round(sumWas))}</span>
          <span role="cell" /><span role="cell" className="ad-r">{words(sumNow - sumWas)}</span>
        </div>
      </div>
    </Card>
  );
}

/** Time in each power zone for both, against the athlete's FTP. */
export function PowerZonesCard({ p, a, b, style }: { p: Pair; a: CourseTrack | null; b: CourseTrack | null; style?: React.CSSProperties }) {
  const ftp = p.a.detail.thresholds?.ftp;
  const pa = p.a.detail.streams?.power, pb = p.b.detail.streams?.power;
  const zones = useMemo(() => {
    if (!ftp || !a || !b || !pa || !pb || pa.length < 8 || pb.length < 8) return null;
    const now = timeInZones(pa, a.dt, (v) => powerZoneOf(v, ftp), POWER_ZONE_NAMES.length);
    const was = timeInZones(pb, b.dt, (v) => powerZoneOf(v, ftp), POWER_ZONE_NAMES.length);
    return POWER_ZONE_NAMES.map((name, i) => ({ name: `Z${i + 1} ${t(name)}`, range: powerZoneRange(i, ftp), color: `var(--pz-${i + 1})`, now: now[i], was: was[i] }));
  }, [ftp, a, b, pa, pb]);
  if (!zones || !ftp) return null;
  return <ZonePairsCard title={t("Power zones")} aside={`FTP ${Math.round(ftp)} W`} zones={zones} labels={{ now: dayOf(p.a), was: dayOf(p.b) }} style={style} />;
}
