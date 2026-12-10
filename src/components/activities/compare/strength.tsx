"use client";
// Compare two strength workouts: exercise by exercise (top set, estimated one-rep max, volume), the muscles worked,
// and each session set by set along its time.
import { useMemo } from "react";
import { Card } from "@/components/ui";
import type { MuscleWork, StrengthExercise, StrengthSet } from "@/data/activities";
import { change, liftKey, matchLifts, type LiftPair } from "@/lib/compare";
import { clock, thousands } from "@/lib/format";
import { t } from "@/lib/i18n";
import { weightIn, weightUnit } from "@/lib/units";
import { exerciseColor } from "../StrengthSections";
import { dayOf, type Pair } from "./model";
import { ChangeChip, Section, ZonePairsCard } from "./parts";

const kg = (v: number) => `${Number(weightIn(v).toFixed(1))}`;
const setText = (s: StrengthSet | null, bodyweight: boolean) => {
  if (!s) return "—";
  const w = s.weightKg != null && s.weightKg > 0 ? `${bodyweight ? "+" : ""}${kg(s.weightKg)} ${weightUnit()}` : bodyweight ? t("Bodyweight") : "";
  return [w, s.reps != null ? `× ${s.reps}` : s.seconds != null ? clock(Math.round(s.seconds)) : ""].filter(Boolean).join(" ");
};

/** Each exercise of either workout: the top set both days, the estimated one-rep max and the volume, now and then. */
export function ExercisesCard({ p, a, b, style }: { p: Pair; a: StrengthExercise[]; b: StrengthExercise[]; style?: React.CSSProperties }) {
  const pairs = useMemo(() => matchLifts(a, b), [a, b]);
  const bests = new Set((p.a.detail.extras?.workout?.exercises ?? []).filter((x) => x.record).map((x) => liftKey(x.name)));
  const top = Math.max(1, ...pairs.flatMap((x) => [x.now?.volumeKg ?? 0, x.was?.volumeKg ?? 0]));
  const color = (k: number) => exerciseColor(k);
  const grid = { gridTemplateColumns: "minmax(160px, 2fr) minmax(90px, 1.1fr) minmax(80px, 1fr) minmax(90px, 1fr) minmax(150px, 1.8fr)" };
  return (
    <Card aria-label={t("Exercise by exercise")} className="ad-table" style={style}>
      <div className="ad-head"><h2 className="h2">{t("Exercise by exercise")}</h2><span className="ad-sub">{t("Top set of each, and every set's weight added up")}</span></div>
      <div role="table" aria-label={t("Exercise by exercise")} style={{ minWidth: 660 }}>
        <div className="ad-th" role="row" style={grid}>
          <span role="columnheader">{t("Exercise")}</span><span role="columnheader">{t("Top set, {day}", { day: dayOf(p.a) })}</span><span role="columnheader">{dayOf(p.b)}</span>
          <span role="columnheader">{t("Est. 1RM")}</span><span role="columnheader">{t("Volume, now and then")}</span>
        </div>
        {pairs.map((x: LiftPair, k) => {
          const rm = x.now?.oneRepMax != null && x.was?.oneRepMax != null ? change(x.now.oneRepMax, x.was.oneRepMax, "higher", 0.25) : null;
          const best = bests.has(liftKey(x.name));
          return (
            <div key={x.name} className="ad-tr" role="row" style={{ ...grid, minHeight: 56 }}>
              <span role="cell" className="cmp-cell2">
                <b><i className="cmp-dot" style={{ background: color(k) }} />{x.name}</b>
                {best ? <span className="cmp-best">★ {t("New best")}</span> : !x.was ? <small>{t("New")}</small> : !x.now ? <small>{t("Not this time")}</small> : null}
              </span>
              <span role="cell" className="ad-b num">{setText(x.now?.top ?? null, x.bodyweight)}</span>
              <span role="cell" className="num cmp-dim">{setText(x.was?.top ?? null, x.bodyweight)}</span>
              <span role="cell" className="cmp-cell2">
                <span className="num">{x.now?.oneRepMax != null ? `${x.bodyweight ? "+" : ""}${kg(x.now.oneRepMax)} ${weightUnit()}` : "—"}</span>
                {rm ? <ChangeChip change={rm} words={Math.abs(rm.diff) < 0.25 ? t("Held") : `${rm.diff > 0 ? "+" : "−"}${kg(Math.abs(rm.diff))} ${weightUnit()}`} /> : null}
              </span>
              <span role="cell" className="cmp-vol">
                <span><i style={{ width: `${((x.now?.volumeKg ?? 0) / top) * 100}%`, background: color(k) }} /><b className="num">{x.now?.volumeKg ? `${thousands(Math.round(weightIn(x.now.volumeKg)))} ${weightUnit()}` : "—"}</b></span>
                <span data-side="other"><i style={{ width: `${((x.was?.volumeKg ?? 0) / top) * 100}%`, background: color(k) }} /><small className="num">{x.was?.volumeKg ? `${thousands(Math.round(weightIn(x.was.volumeKg)))} ${weightUnit()}` : "—"}</small></span>
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** Effective sets for each muscle, both workouts, when both know their muscles. */
export function MuscleSetsCard({ p, a, b, style }: { p: Pair; a: readonly MuscleWork[]; b: readonly MuscleWork[]; style?: React.CSSProperties }) {
  const names = [...new Set([...a.map((m) => m.name), ...b.map((m) => m.name)])].slice(0, 6);
  const sets = (list: readonly MuscleWork[], name: string) => list.find((m) => m.name === name)?.sets ?? 0;
  const hues = ["var(--sport-strength)", "var(--h-blue)", "var(--h-mint)", "var(--h-violet)", "var(--h-gold)", "var(--h-coral)"];
  // Easiest first, as the zone cards take them; the card lists the most worked at the top.
  const zones = names.map((name, i) => ({ name, color: hues[i % hues.length], now: sets(a, name), was: sets(b, name) })).reverse();
  return (
    <ZonePairsCard title={t("Sets by muscle")} aside={t("Effective sets")} zones={zones} labels={{ now: dayOf(p.a), was: dayOf(p.b) }} style={style} sets />
  );
}

/** Each set as a block along the session's time, coloured by exercise, both workouts on one scale. */
export function TimelineCard({ p, a, b, style }: { p: Pair; a: StrengthExercise[]; b: StrengthExercise[]; style?: React.CSSProperties }) {
  const order = useMemo(() => {
    const keys: string[] = [];
    for (const x of [...a, ...b]) if (!keys.includes(liftKey(x.name))) keys.push(liftKey(x.name));
    return keys;
  }, [a, b]);
  const blocks = (list: StrengthExercise[]) => list.flatMap((x) => x.sets.filter((s) => s.endS != null).map((s) => ({ k: order.indexOf(liftKey(x.name)), from: (s.endS as number) - (s.seconds ?? 30), to: s.endS as number })));
  const ba = blocks(a), bb = blocks(b);
  if (ba.length < 2 || bb.length < 2) return null;
  const A = p.a.detail.activity, B = p.b.detail.activity;
  const end = Math.max(A.durationS, B.durationS, ...ba.map((x) => x.to), ...bb.map((x) => x.to));
  const minutes = Math.ceil(end / 600) * 10;
  const lane = (list: typeof ba, other: boolean) => (
    <span className="cmp-lane" data-side={other ? "other" : undefined}>
      {list.map((x, i) => <i key={i} style={{ left: `${(Math.max(0, x.from) / (minutes * 60)) * 100}%`, width: `${Math.max(0.6, ((x.to - Math.max(0, x.from)) / (minutes * 60)) * 100)}%`, background: exerciseColor(x.k) }} />)}
    </span>
  );
  const rest = (list: StrengthExercise[]) => {
    const ends = list.flatMap((x) => x.sets.map((s) => ({ end: s.endS, len: s.seconds ?? 30 }))).filter((x) => x.end != null).sort((x, y) => (x.end as number) - (y.end as number));
    const gaps = ends.slice(1).map((x, i) => (x.end as number) - x.len - (ends[i].end as number)).filter((g) => g > 0 && g < 900);
    return gaps.length ? gaps.reduce((s, g) => s + g, 0) / gaps.length : null;
  };
  const ra = rest(a), rb = rest(b);
  const names = order.map((k) => [...a, ...b].find((x) => liftKey(x.name) === k)?.name ?? k);
  return (
    <Section title={t("Session, set by set")} aside={t("Each block is one set, coloured by exercise")} style={style}>
      <div className="cmp-timeline">
        <span className="cmp-cell2"><b>{dayOf(p.a)}</b><small>{clock(Math.round(A.durationS))}{ra != null ? ` · ${t("rest {time}", { time: clock(Math.round(ra)) })}` : ""}</small></span>{lane(ba, false)}
        <span className="cmp-cell2"><b>{dayOf(p.b)}</b><small>{clock(Math.round(B.durationS))}{rb != null ? ` · ${t("rest {time}", { time: clock(Math.round(rb)) })}` : ""}</small></span>{lane(bb, true)}
        <span />
        <span className="ad-axis">{Array.from({ length: minutes / 10 + 1 }, (_, i) => <span key={i}>{t("{n} min", { n: i * 10 })}</span>)}</span>
      </div>
      <div className="cmp-mix-keys">{names.map((n, k) => <span key={n}><i style={{ background: exerciseColor(k) }} />{n}</span>)}</div>
    </Section>
  );
}

