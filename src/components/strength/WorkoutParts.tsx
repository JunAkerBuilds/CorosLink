"use client";
// A strength workout's page, whichever screen opens it: the hero with what was lifted, and a card per exercise with
// its sets, its best and how it went last time. An activity's page adds each set's heart rate and rest when the watch
// recorded them. Styles in strength.css, under .sg-page.
import Link from "next/link";
import type { ReactNode } from "react";
import { CountUp } from "@/components/ui";
import type { GymExerciseDetail, GymSetDetail } from "@/data/strength";
import type { NativeGymSetKind } from "@/data/sync/native";
import { liftNumber, liftWeight } from "@/data/sync/strength";
import { supersetBlocks } from "@/lib/activityDetail";
import { clock } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { weightTotal, weightUnit } from "@/lib/units";
import "@/app/(app)/strength/strength.css";

const SET_KIND: Partial<Record<NativeGymSetKind, string>> = {
  warmUp: msg("Warm-up"), drop: msg("Drop set"), failure: msg("To failure"), restPause: msg("Rest-pause"), cluster: msg("Cluster"),
};
/** The letter on a set's number: W for a warm-up, D for a drop set, F to failure. */
const SET_MARK: Partial<Record<NativeGymSetKind, string>> = { warmUp: "W", drop: "D", failure: "F" };

export interface HeroStat { label: string; value: string }
/** A muscle the workout worked most, with how hard ("Hard"); `hot` for the hardest level shown. */
export interface HeroMuscle { name: string; level: string; hot?: boolean }

/**
 * The top of the page: when, the name with its new bests, the weight lifted beside the other figures, and the muscles
 * worked most. On the right, the session's own turning figure (`figure`) cut by the card's bottom edge, with its scale;
 * without one, the decorative figure. `actions` sit at the top right.
 */
export function WorkoutHero({ back, when, tag, name, records, big, stats, muscles, figure, actions }: {
  back: { href: string; label: string }; when: string; tag?: string; name: string; records?: number;
  big: { value: string; unit?: string; label: string }; stats: HeroStat[]; muscles?: HeroMuscle[]; figure?: ReactNode; actions?: ReactNode;
}) {
  return (
    <section aria-label={name} className="sg-wo-hero">
      <div className="sg-wo-main">
        <div className="sg-wo-top">
          <Link href={back.href} className="sg-back">← {back.label}</Link>
          <span className="sg-wo-when">{when}{tag ? <span className="sg-src">{tag}</span> : null}</span>
          <h1>
            {name}
            {records ? <span className="sg-wo-records">{records === 1 ? t("1 new best") : t("{n} new bests", { n: records })}</span> : null}
          </h1>
        </div>
        <div className="sg-wo-figures">
          <div className="sg-wo-lifted">
            <span className="num"><CountUp text={big.value} />{big.unit ? <> <small>{big.unit}</small></> : null}</span>
            <span>{big.label}</span>
          </div>
          {stats.length ? <span aria-hidden="true" className="sg-wo-rule" /> : null}
          <div className="sg-wo-stats">
            {stats.map((s) => <div key={s.label} className="sg-stat"><b className="num">{s.value}</b><span>{s.label}</span></div>)}
          </div>
        </div>
        {muscles?.length ? (
          <div className="sg-wo-worked">
            <span>{t("Worked most")}</span>
            <ul>
              {muscles.map((m) => <li key={m.name}><i aria-hidden="true" data-hot={m.hot ? "" : undefined} />{m.name}<small>{m.level}</small></li>)}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="sg-wo-side">
        {figure ? (
          <>
            <div className="sg-wo-turn">{figure}</div>
            <div aria-hidden="true" className="sg-wo-key"><span>{t("HAMMERED")}</span><i /><span>{t("LIGHT")}</span></div>
          </>
        ) : (
          // The full figure's front view, head to thighs.
          <div aria-hidden="true" className="sg-wo-turn sg-wo-still"><i data-look="light" /><i data-look="dark" /></div>
        )}
        {actions ? <div className="sg-wo-actions">{actions}</div> : null}
      </div>
    </section>
  );
}

/** Each set's peak heart rate and the rest after it, in the exercise's set order; null where the watch can't tell. */
export interface SetTiming { hr: (number | null)[]; rest: (number | null)[] }

/**
 * The exercises, numbered, a superset's together in one block with its rounds. `timing` and `color` (the exercise's
 * colour on the page's charts) come with an activity.
 */
export function ExerciseList({ exercises, timing, color }: {
  exercises: readonly GymExerciseDetail[]; timing?: readonly SetTiming[]; color?: (k: number) => string;
}) {
  const card = (k: number) => <ExerciseCard key={k} n={k + 1} exercise={exercises[k]} timing={timing?.[k]} color={color?.(k)} />;
  return (
    <div className="sg-wo-list">
      {supersetBlocks(exercises, (x) => x.sets.filter((s) => s.kind !== "warmUp").length).map((block) => (block.superset == null ? card(block.at) : (
        <section key={`s${block.at}`} className="sg-superset" aria-label={t("Superset")}>
          <span className="sg-superset-head">{t("Superset")} · {block.rounds === 1 ? t("1 round") : t("{n} rounds", { n: block.rounds })}</span>
          <div className="sg-wo-list">{block.members.map(card)}</div>
        </section>
      )))}
    </div>
  );
}

/** A column of the sets table, shown when some set has a value for it. */
interface Column { head: string; width: string; right?: boolean; cell: (set: GymSetDetail, k: number) => ReactNode }

export function ExerciseCard({ n, exercise: x, timing, color }: { n: number; exercise: GymExerciseDetail; timing?: SetTiming; color?: string }) {
  const change = x.best && x.previous ? x.best.weightKg - x.previous.weightKg : null;
  const moreReps = x.best?.reps != null && x.previous?.reps != null ? x.best.reps - x.previous.reps : 0;
  const all: (Column | false)[] = [
    x.sets.some((s) => (s.weightKg ?? 0) > 0) && {
      head: t("Weight"), width: "minmax(0, 1.2fr)",
      cell: (s) => ((s.weightKg ?? 0) > 0 ? <>{liftNumber(s.weightKg!)} <small>{weightUnit()}</small></> : "—"),
    },
    x.sets.some((s) => s.reps != null) && { head: t("Reps"), width: "minmax(0, 0.8fr)", cell: (s) => s.reps ?? "—" },
    // A timed hold, or how long the watch saw each set last.
    x.sets.some((s) => (s.seconds ?? 0) > 0) && { head: t("Time"), width: "minmax(0, 0.9fr)", cell: (s) => (s.seconds ? clock(Math.round(s.seconds)) : "—") },
    x.sets.some((s) => s.volumeKg > 0) && {
      head: t("Volume"), width: "minmax(0, 1fr)", right: true, cell: (s) => (s.volumeKg > 0 ? weightTotal(Math.round(s.volumeKg)) : ""),
    },
    !!timing?.hr.some((v) => v != null) && { head: t("HR"), width: "48px", right: true, cell: (_, k) => (timing!.hr[k] != null ? Math.round(timing!.hr[k]!) : "—") },
    !!timing?.rest.some((v) => v != null && v > 0) && {
      head: t("Rest"), width: "56px", right: true, cell: (_, k) => (timing!.rest[k] != null && timing!.rest[k]! > 0 ? clock(Math.round(timing!.rest[k]!)) : ""),
    },
    x.sets.some((s) => s.rpe != null) && { head: t("RPE"), width: "40px", right: true, cell: (s) => s.rpe ?? "" },
  ];
  const columns = all.filter((c): c is Column => c !== false);
  const grid = { gridTemplateColumns: ["40px", ...columns.map((c) => c.width)].join(" ") };
  return (
    <section aria-label={x.name} className="sg-card sg-ex">
      <header>
        <span className="sg-ex-n num" aria-hidden="true" style={color ? { color, boxShadow: `inset 0 0 0 1.5px ${color}` } : undefined}>{n}</span>
        <div className="sg-ex-title">
          <h3>{x.name}</h3>
          <span>
            {x.best ? <>{t("Best")} <b className="num">{bestText(x.best)}</b></> : null}
            {x.record ? <span className="sg-ex-tag" data-record="">{t("New best")}</span> : null}
          </span>
        </div>
        {x.volumeKg > 0 ? <span className="sg-ex-vol num">{weightTotal(Math.round(x.volumeKg))}</span> : null}
      </header>

      <div role="table" aria-label={t("Sets in {name}", { name: x.name })} className="sg-sets">
        <div role="row" className="sg-set sg-set-head" style={grid}>
          <span role="columnheader">{t("Set")}</span>
          {columns.map((c) => <span key={c.head} role="columnheader" className={c.right ? "sg-right" : undefined}>{c.head}</span>)}
        </div>
        {numbered(x.sets).map(({ set, label }, k) => (
          <div role="row" key={k} className="sg-set" style={grid} data-kind={set.kind} data-best={set.best ? "" : undefined}>
            <span role="cell" className="num" title={SET_KIND[set.kind] ? t(SET_KIND[set.kind]!) : undefined}>
              <span className="sg-set-n">{label}</span>
              {SET_KIND[set.kind] ? <span className="sr-only"> {t(SET_KIND[set.kind]!)}</span> : null}
            </span>
            {columns.map((c) => <span key={c.head} role="cell" className={`num${c.right ? " sg-right soft" : ""}`}>{c.cell(set, k)}</span>)}
          </div>
        ))}
      </div>

      {x.previous ? (
        <footer>
          <span>{t("Last time, {date}", { date: x.previous.date })}</span>
          <b className="num">{bestText(x.previous)}</b>
          {change ? <span className="num" data-up={change > 0 ? "" : undefined} data-down={change < 0 ? "" : undefined}>{signedWeight(change)}</span>
            : moreReps ? <span className="num" data-up={moreReps > 0 ? "" : undefined} data-down={moreReps < 0 ? "" : undefined}>{moreReps > 0 ? t("+{n} reps", { n: moreReps }) : t("−{n} reps", { n: -moreReps })}</span>
            : <span className="muted">{t("Same as last time")}</span>}
        </footer>
      ) : null}
    </section>
  );
}

/** Working sets are numbered 1, 2, 3…; a warm-up, drop set or set to failure shows its letter instead. */
function numbered(sets: GymSetDetail[]): { set: GymSetDetail; label: string }[] {
  let n = 0;
  return sets.map((set) => ({ set, label: SET_MARK[set.kind] ?? String(++n) }));
}

/** "80 kg × 3" or "80 kg". */
const bestText = (b: { weightKg: number; reps?: number }): string => (b.reps != null ? `${liftWeight(b.weightKg)} × ${b.reps}` : liftWeight(b.weightKg));

/** "+2.5 kg", "−5 kg". */
const signedWeight = (kg: number): string => `${kg > 0 ? "+" : "−"}${liftWeight(Math.abs(kg))}`;
