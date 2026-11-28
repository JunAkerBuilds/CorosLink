"use client";
// One gym workout on its own page: the phone's, or one read from Hevy. Opened from the Strength table.
import Link from "next/link";
import { useParams } from "next/navigation";
import { CountUp } from "@/components/ui";
import { useLoaded } from "@/data/core";
import { useHevy } from "@/data/hevy";
import { loadGymWorkout, type GymExerciseDetail, type GymSetDetail, type GymWorkoutDetail } from "@/data/strength";
import type { NativeGymSetKind } from "@/data/sync/native";
import { liftNumber, liftWeight } from "@/data/sync/strength";
import { clock, thousands } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { weightIn, weightTotal, weightUnit } from "@/lib/units";
import "../strength.css";

const SET_KIND: Partial<Record<NativeGymSetKind, string>> = {
  warmUp: msg("Warm-up"), drop: msg("Drop set"), failure: msg("To failure"), restPause: msg("Rest-pause"), cluster: msg("Cluster"),
};
/** The letter on a set's number: W for a warm-up, D for a drop set, F to failure. */
const SET_MARK: Partial<Record<NativeGymSetKind, string>> = { warmUp: "W", drop: "D", failure: "F" };

export default function GymWorkoutPage() {
  const { id } = useParams<{ id: string }>();
  const key = decodeURIComponent(id);
  // A Hevy sync that lands while the page is open (an edit, a warm-up switch) is shown.
  const hevy = useHevy();
  const loaded = useLoaded(() => loadGymWorkout(key), `${key}:${hevy.revision}`);
  if (loaded.status === "loading") return <main className="page st-page"><div className="skeleton" style={{ minHeight: 420 }} /></main>;
  if (loaded.status === "error") return <main className="page st-page"><p className="notice" role="alert">{loaded.error.message}</p></main>;
  if (!loaded.data) {
    return (
      <main className="page st-page">
        <Link href="/strength" className="st-back">← {t("Strength")}</Link>
        <p className="notice" role="status">{t("This workout isn't here any more.")}</p>
      </main>
    );
  }
  return <WorkoutScreen workout={loaded.data} />;
}

function WorkoutScreen({ workout: w }: { workout: GymWorkoutDetail }) {
  const unit = weightUnit();
  const lifted = weightIn(w.liftedKg);
  return (
    <main className="page st-page st-wo">
      <section aria-label={w.name} className="st-wo-hero">
        {/* eslint-disable @next/next/no-img-element */}
        <img aria-hidden="true" alt="" src="/img/figure-push-light.webp" className="st-hero-fig" data-look="light" data-glow />
        <img aria-hidden="true" alt="" src="/img/figure-push-dark.webp" className="st-hero-fig" data-look="dark" data-glow />
        <img aria-hidden="true" alt="" src="/img/figure-push-light.webp" className="st-hero-fig" data-look="light" />
        <img aria-hidden="true" alt="" src="/img/figure-push-dark.webp" className="st-hero-fig" data-look="dark" />
        {/* eslint-enable @next/next/no-img-element */}
        <div className="st-wo-top">
          <Link href="/strength" className="st-back">← {t("Strength")}</Link>
          <span className="st-wo-when">
            {w.date} · {w.startTime}
            {w.source === "hevy" ? <span className="st-src">Hevy</span> : null}
          </span>
          <h1>{w.name}</h1>
          {w.records ? <span className="st-wo-records">{w.records === 1 ? t("1 new best") : t("{n} new bests", { n: w.records })}</span> : null}
        </div>
        <div className="st-wo-figures">
          <div className="st-wo-lifted">
            <span className="num"><CountUp text={thousands(Math.round(lifted))} /> <small>{unit}</small></span>
            <span>{t("Weight lifted")}</span>
          </div>
          <div className="st-wo-stats">
            <div className="st-stat"><b className="num">{clock(w.seconds)}</b><span>{t("Time")}</span></div>
            <span aria-hidden="true" className="st-hair" />
            <div className="st-stat"><b className="num">{thousands(w.sets)}</b><span>{t("Sets")}</span></div>
            <span aria-hidden="true" className="st-hair" />
            <div className="st-stat"><b className="num">{thousands(w.reps)}</b><span>{t("Reps")}</span></div>
            <span aria-hidden="true" className="st-hair" />
            <div className="st-stat"><b className="num">{thousands(w.exercises.length)}</b><span>{t("Exercises")}</span></div>
          </div>
        </div>
      </section>

      {w.liftedKg > 0 ? <VolumeSplit workout={w} /> : null}

      <h2 className="st-h2">{t("Exercises")}</h2>
      <div className="st-wo-list">
        {w.exercises.map((x, i) => <ExerciseCard key={i} n={i + 1} exercise={x} />)}
      </div>
    </main>
  );
}

/** Where the weight went: each exercise's share of the workout's volume, heaviest first. */
function VolumeSplit({ workout: w }: { workout: GymWorkoutDetail }) {
  const rows = w.exercises.filter((x) => x.volumeKg > 0).sort((a, b) => b.volumeKg - a.volumeKg);
  const top = rows[0]?.volumeKg ?? 1;
  return (
    <section aria-label={t("Where the weight went")} className="st-card st-wo-split">
      <h2>{t("Where the weight went")}</h2>
      <ul>
        {rows.map((x, i) => (
          <li key={i}>
            <span className="st-clip" title={x.name}>{x.name}</span>
            <span className="st-wo-bar" aria-hidden="true"><i style={{ width: `${(x.volumeKg / top) * 100}%` }} data-first={i === 0 ? "" : undefined} /></span>
            <span className="num">{weightTotal(Math.round(x.volumeKg))}</span>
            <span className="num muted">{Math.round((x.volumeKg / w.liftedKg) * 100)}%</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ExerciseCard({ n, exercise: x }: { n: number; exercise: GymExerciseDetail }) {
  const change = x.best && x.previous ? x.best.weightKg - x.previous.weightKg : null;
  const moreReps = x.best?.reps != null && x.previous?.reps != null ? x.best.reps - x.previous.reps : 0;
  const rpe = x.sets.some((s) => s.rpe != null);
  return (
    <section aria-label={x.name} className="st-card st-ex">
      <header>
        <span className="st-ex-n num" aria-hidden="true">{n}</span>
        <div className="st-ex-title">
          <h3>{x.name}</h3>
          <span>
            {x.best ? <>{t("Best")} <b className="num">{bestText(x.best)}</b></> : null}
            {x.superset != null ? <span className="st-ex-tag">{t("Superset")}</span> : null}
            {x.record ? <span className="st-ex-tag" data-record="">{t("New best")}</span> : null}
          </span>
        </div>
        {x.volumeKg > 0 ? <span className="st-ex-vol num">{weightTotal(Math.round(x.volumeKg))}</span> : null}
      </header>

      <div role="table" aria-label={t("Sets in {name}", { name: x.name })} className="st-sets" data-rpe={rpe ? "" : undefined}>
        <div role="row" className="st-set st-set-head">
          <span role="columnheader">{t("Set")}</span>
          <span role="columnheader">{t("Weight")}</span>
          <span role="columnheader">{t("Reps")}</span>
          <span role="columnheader" className="st-right">{t("Volume")}</span>
          {rpe ? <span role="columnheader" className="st-right">{t("RPE")}</span> : null}
        </div>
        {numbered(x.sets).map(({ set, label }, k) => (
          <div role="row" key={k} className="st-set" data-kind={set.kind} data-best={set.best ? "" : undefined}>
            <span role="cell" className="num" title={SET_KIND[set.kind] ? t(SET_KIND[set.kind]!) : undefined}>
              <span className="st-set-n">{label}</span>
              {SET_KIND[set.kind] ? <span className="sr-only"> {t(SET_KIND[set.kind]!)}</span> : null}
            </span>
            <span role="cell" className="num">{(set.weightKg ?? 0) > 0 ? <>{liftNumber(set.weightKg!)} <small>{weightUnit()}</small></> : set.seconds ? clock(set.seconds) : "—"}</span>
            <span role="cell" className="num">{set.reps ?? "—"}</span>
            <span role="cell" className="num st-right soft">{set.volumeKg > 0 ? weightTotal(Math.round(set.volumeKg)) : ""}</span>
            {rpe ? <span role="cell" className="num st-right soft">{set.rpe ?? ""}</span> : null}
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
