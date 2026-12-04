"use client";
import { Card } from "@/components/ui";
import type { StrengthSession, WeekShare } from "@/data/activities";
import { MUSCLE_LEVELS, muscleLevel, restDrop, timedSets, valueAt, type Track } from "@/lib/activityDetail";
import { linePath } from "@/lib/chart";
import { clock } from "@/lib/format";
import { t, tx } from "@/lib/i18n";
import { StatGrid, type Stat } from "./parts";

const EX_HUES = ["ember", "blue", "mint", "violet", "rose", "cyan"];
export const exerciseColor = (k: number) => `var(--h-${EX_HUES[k % EX_HUES.length]})`;

/**
 * Which muscles the session worked, in effective sets. (The session's own turning figure, when one was drawn for it,
 * is in the hero.)
 */
export function MusclesCard({ session, style }: { session: StrengthSession; style?: React.CSSProperties }) {
  if (!session.muscles?.length) return null;
  const top = Math.max(MUSCLE_LEVELS[0].from, ...session.muscles.map((m) => m.sets));
  return (
    <Card aria-label={t("Muscles worked")} className="ad-figure ad-muscles-card" style={{ alignItems: "stretch", maxWidth: "none", ...style }}>
      <div className="ad-between"><h2 className="h2">{t("Muscles worked")}</h2><span className="ad-sub">{t("Effective sets")}</span></div>
      <div className="ad-muscles">
        {session.muscles.map((m) => (
          <div key={m.name} className="ad-muscle">
            <span><b>{m.name}</b><small>{muscleLevel(m.sets) != null ? tx("intensity", muscleLevel(m.sets) as string) : null}</small></span>
            <svg aria-hidden="true" width="100%" height="6" viewBox="0 0 100 6" preserveAspectRatio="none">
              <rect width="100" height="6" rx="3" style={{ fill: "rgba(var(--fg-rgb), 0.08)" }} />
              <rect width={Math.max(2, (m.sets / top) * 100)} height="6" rx="3" style={{ fill: "var(--h-ember)" }} />
            </svg>
            <span className="ad-r ad-b">{Number(m.sets.toFixed(1))}</span>
          </div>
        ))}
      </div>
      <span className="ad-note-line">{t("A set counts 1 for the muscles that move it and less for the ones that help.")}</span>
    </Card>
  );
}

const W = 800;

/** Heart rate across the session with each set as a band in its exercise's colour. */
export function TimelineCard({ session, track, hr, range, durationS, label, legend, style }: {
  session: StrengthSession | null; track: Track; hr: readonly number[]; range: [number, number]; durationS: number; label: string;
  /** The exercises by name, numbered as their cards are, in their colours. */
  legend?: readonly string[];
  style?: React.CSSProperties;
}) {
  const H = 150;
  const end = track.time[track.n - 1] || durationS || 1;
  // The line is drawn sample by sample, so a set sits where its seconds fall among the samples.
  const order = track.time.map((_, i) => i);
  const x = (s: number) => (track.n > 1 ? (valueAt(track.time, order, s) / (track.n - 1)) * W : 0);
  const sets = session ? timedSets(session.exercises).filter((s) => s.endS != null) : [];
  const bands = (session?.exercises ?? []).map((_, e) => sets.filter((s) => s.exercise === e).map((s) => {
    const to = x(s.endS as number), from = Math.min(to - 2, x(s.startS ?? (s.endS as number)));
    return `M${from.toFixed(1)} 0H${to.toFixed(1)}V${H}H${from.toFixed(1)}Z`;
  }).join(""));
  const line = linePath(hr, W, H, range[0], range[1]);
  return (
    <Card aria-label={t("Timeline")} className="ad-pad" style={{ gap: 10, minWidth: 0, ...style }}>
      <div className="ad-between"><h2 className="h2">{t("Timeline")}</h2><span className="ad-sub">{sets.length ? t("Heart rate, with each set as a band") : t("Heart rate")}</span></div>
      <svg role="img" aria-label={label} width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {bands.map((d, e) => (d ? <path key={e} d={d} style={{ fill: exerciseColor(e), opacity: 0.32 }} /> : null))}
        <path d={line} fill="none" style={{ stroke: "var(--h-rose)", strokeWidth: 2, strokeLinejoin: "round", vectorEffect: "non-scaling-stroke" }} />
      </svg>
      <div className="ad-axis">{[0, 0.25, 0.5, 0.75, 1].map((f) => <span key={f}>{clock(Math.round(end * f))}</span>)}</div>
      {legend?.length ? (
        <ul className="ad-legend" aria-label={t("Exercises")}>
          {legend.map((name, e) => (
            <li key={e}><span aria-hidden="true" style={{ color: exerciseColor(e), boxShadow: `inset 0 0 0 1.5px ${exerciseColor(e)}` }}>{e + 1}</span>{name}</li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

/** Rests are shown only when most of them are known: a couple out of a dozen would read as the whole session's. */
const restsKnown = (sets: readonly { restS: number | null }[]) => sets.length > 1 && sets.filter((s) => s.restS != null).length >= (sets.length - 1) / 2;

/** Average rest between sets and how far heart rate fell in it; null when the rests aren't known well enough. */
export function restStats(session: StrengthSession, time: readonly number[] | null, hr: readonly number[] | null): Stat[] | null {
  const sets = timedSets(session.exercises);
  const rests = sets.filter((s) => s.restS != null && s.restS > 0 && s.endS != null);
  if (rests.length === 0 || !restsKnown(sets)) return null;
  const avg = rests.reduce((s, r) => s + (r.restS as number), 0) / rests.length;
  const drops = time && hr ? rests.map((r) => restDrop(time, hr, r.endS as number, (r.endS as number) + (r.restS as number))).filter((v): v is number => v != null) : [];
  const items: Stat[] = [{ label: t("Avg"), value: clock(Math.round(avg)), note: t("Between sets") }];
  if (drops.length) items.push({ label: t("HR drop"), value: `${Math.round(drops.reduce((s, v) => s + v, 0) / drops.length)} bpm`, note: t("Peak to the lowest in each rest") });
  return items;
}

/**
 * How hard the session was, in one card: Relative Effort with the load, the rests, and its share of the week. Null when
 * none of them is known.
 */
export function SessionEffortCard({ effort, load, rest, week, style }: {
  effort?: { score: number; harderThanPct: number | null; basis?: string } | null; load: number | null; rest: Stat[] | null; week?: WeekShare | null; style?: React.CSSProperties;
}) {
  const pct = (v: number | null) => (v == null ? null : `${Math.round(v * 100)}%`);
  const weekItems: Stat[] = week ? [
    { label: t("Workout"), value: t("{n} of {total}", { n: week.index, total: week.count }) },
    ...(pct(week.time) ? [{ label: t("Of the week's time"), value: pct(week.time)! }] : []),
    ...(pct(week.load) ? [{ label: t("Of the week's load"), value: pct(week.load)! }] : []),
  ] : [];
  if (!effort && load == null && !rest && !weekItems.length) return null;
  return (
    <Card aria-label={effort ? t("Relative Effort") : t("Training load")} clip className="ad-effort" style={style}>
      <div className="ad-head">
        <h2 className="h2">{effort ? t("Relative Effort") : t("Training load")}</h2>
        {effort && load != null ? <span className="ad-load">{t("Load {n}", { n: load })}</span> : null}
      </div>
      {effort ? (
        <div className="ad-effort-score">
          <span className="num">{effort.score}</span>
          {effort.basis && effort.harderThanPct == null ? <span className="ad-sub">{effort.basis}</span> : null}
          {effort.harderThanPct != null ? <span className="ad-text">{t("Harder than {pct}% of your similar workouts in the 3 months before.", { pct: effort.harderThanPct })}</span> : null}
          {effort.harderThanPct != null ? <div aria-hidden="true" className="ad-scale"><span style={{ left: `${Math.max(3, Math.min(97, effort.harderThanPct))}%` }} /></div> : null}
        </div>
      ) : load != null ? <div className="ad-effort-score"><span className="num">{load}</span></div> : null}
      {rest ? <StatGrid items={rest} keep /> : null}
      {weekItems.length ? (
        <div className="ad-effort-week">
          <h3>{t("In the week")}</h3>
          <StatGrid items={weekItems} cols={weekItems.length} keep />
        </div>
      ) : null}
    </Card>
  );
}
