"use client";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Button, LinkButton, OriginBadge, Segmented, CountUp } from "@/components/ui";
import { TurntableFigure } from "@/components/viz/TurntableFigure";
import { BARS_H, BARS_W, liftCurve, pillBars } from "@/components/strength/charts";
import { useNotWired } from "@/components/shell/useNotWired";
import { useLoaded, type Origin } from "@/data/core";
import { openHevy, useHevy } from "@/data/hevy";
import Link from "next/link";
import { STRENGTH_COLLECTIONS, loadStrength, strengthAction, type GymWorkout, type MuscleState, type RangeKey, type Strength, type StrengthAction } from "@/data/strength";
import { clock, thousands } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { weightIn, weightTotal, weightUnit } from "@/lib/units";
import { liftNumber } from "@/data/sync/strength";
import { readinessPaint, suggestionPaint } from "@/lib/muscleFigure";
import { muscleTitle } from "@/data/sync/activities";
import "./strength.css";

const MuscleFigure3D = lazy(() => import("@/components/viz/MuscleFigure3D"));

const STATE_INK: Record<MuscleState, string> = {
  ready: "var(--h-mint-bright-ink)",
  recovering: "var(--h-iris-soft-ink)",
  overdue: "var(--h-honey-soft-ink)",
};
const STATE_NAME: Record<MuscleState, string> = { ready: msg("Ready"), recovering: msg("Recovering"), overdue: msg("Overdue") };
const STATES: MuscleState[] = ["ready", "recovering", "overdue"];

export default function StrengthPage() {
  // Hevy workouts this browser has read are part of the gym log: the screen reads again when they change.
  const hevy = useHevy();
  useEffect(() => { void openHevy(); }, []);
  const loaded = useLoaded(loadStrength, String(hevy.revision), STRENGTH_COLLECTIONS);
  if (loaded.status === "loading") return <main className="page sg-page"><div className="skeleton" style={{ minHeight: 520 }} /></main>;
  if (loaded.status === "error") return <main className="page sg-page"><p className="notice" role="alert">{loaded.error.message}</p></main>;
  return <StrengthScreen data={loaded.data} origin={loaded.origin} />;
}

function StrengthScreen({ data, origin }: { data: Strength; origin: Origin }) {
  const [rangeKey, setRangeKey] = useState<RangeKey>("12w");
  const hevy = useHevy();
  const { notes, run } = useNotWired();
  const act = (place: string, action: StrengthAction) => () => run(place, () => strengthAction(action));

  const count = (s: MuscleState) => data.muscles.filter((m) => m.state === s).length;
  const most = data.muscles.length ? data.muscles.reduce((a, b) => (b.fatigue > a.fatigue ? b : a)) : null;
  const range = data.ranges.find((r) => r.key === rangeKey) ?? data.ranges[0];
  // Totals are thousands of kg; shown in thousands of the shown unit.
  const unit = weightUnit();
  const totals = range.totals.map(weightIn);
  const total = totals.reduce((a, b) => a + b, 0);
  const bars = pillBars(range.totals);
  const first = totals[0], last = totals[totals.length - 1];
  const barsVars = { n: totals.length, first: first.toFixed(1), last: last.toFixed(1), unit };
  const barsLabel = range.per === "month"
    ? (last > first ? t("Weight lifted each month for {n} months, rising from {first} to {last} thousand {unit}", barsVars) : t("Weight lifted each month for {n} months, from {first} to {last} thousand {unit}", barsVars))
    : (last > first ? t("Weight lifted each week for {n} weeks, rising from {first} to {last} thousand {unit}", barsVars) : t("Weight lifted each week for {n} weeks, from {first} to {last} thousand {unit}", barsVars));

  /* eslint-disable @next/next/no-img-element */
  const drawnTorso = (
    <>
      <img aria-hidden="true" alt="" src="/img/figure-push-light.webp" className="sg-hero-fig" data-look="light" data-glow />
      <img aria-hidden="true" alt="" src="/img/figure-push-dark.webp" className="sg-hero-fig" data-look="dark" data-glow />
      <img alt={data.suggestion.figureAlt} src="/img/figure-push-light.webp" className="sg-hero-fig" data-look="light" />
      <img alt={data.suggestion.figureAlt} src="/img/figure-push-dark.webp" className="sg-hero-fig" data-look="dark" />
    </>
  );
  /* eslint-enable @next/next/no-img-element */

  return (
    <main className="page sg-page">
      <div className="sg-pair">
        <section aria-label={t("Suggested workout")} className="sg-hero">
          {/* The suggested exercises' own muscles on the 3D figure; the drawn torso when they aren't known. */}
          {data.suggestion.muscles.length ? (
            <div className="sg-hero-3d">
              <Suspense fallback={null}>
                <MuscleFigure3D
                  paint={suggestionPaint(data.suggestion.muscles)}
                  label={t("The muscle figure coloured by how hard each muscle worked: {muscles}.", {
                    muscles: data.suggestion.muscles.slice(0, 4).map((m) => muscleTitle(m.key).toLowerCase()).join(", "),
                  })}
                  fallback={drawnTorso}
                />
              </Suspense>
            </div>
          ) : drawnTorso}
          <OriginBadge origin={origin} className="sg-origin" />
          <div className="sg-hero-text">
            <span>{t("Suggested next")}</span>
            <h1>{data.suggestion.title}</h1>
            <p>{data.suggestion.text}</p>
          </div>
          <div className="sg-hero-actions">
            <Button variant="ink" className="sg-big" onClick={act("hero", "calendar")}>{t("Add to calendar")}</Button>
            <Button className="sg-big-glass" onClick={act("hero", "edit")}>{t("Edit exercises")}</Button>
            <Button className="sg-big-glass" onClick={act("hero", "hevy")}>{t("Send to Hevy")}</Button>
          </div>
          {notes.hero ? <p className="notice sg-hero-note" role="status">{notes.hero}</p> : null}
          <div className="sg-counts">
            {STATES.map((s, i) => (
              <span key={s} style={{ display: "contents" }}>
                {i ? <span aria-hidden="true" className="sg-hair" /> : null}
                <span className="sg-stat"><b className="num" style={{ color: STATE_INK[s] }}><CountUp text={String(count(s))} /></b><span>{t(STATE_NAME[s])}</span></span>
              </span>
            ))}
          </div>
        </section>

        <section aria-label={t("Muscles right now")} className="sg-card sg-muscles">
          <div className="sg-turn">
            {/* Each muscle's own state on the 3D figure; the drawn one if the computer can't show it. */}
            <div className="sg-fig3d">
              <Suspense fallback={null}>
                <MuscleFigure3D
                  paint={readinessPaint(data.muscles, true)}
                  lightPaint={readinessPaint(data.muscles, false)}
                  label={t("The muscle figure coloured by state: mint ready, violet recovering, amber overdue.")}
                  fallback={(
                    <TurntableFigure
                      light="/img/figure-turn-light.webp"
                      dark="/img/figure-turn-dark.webp"
                      label={t("The muscle figure coloured by state: mint ready, violet recovering, amber overdue.")}
                    />
                  )}
                />
              </Suspense>
            </div>
            <span>{t("Move across to turn")}</span>
          </div>
          <div className="sg-list">
            <div className="sg-list-head">
              <span>{t("Right now")}</span>
              <h2>{t("{n} of {total} ready", { n: count("ready"), total: data.muscles.length })}</h2>
              {most ? <span>{t("Most fatigue: {muscle}", { muscle: most.name })}</span> : null}
            </div>
            <ul className="sg-muscle-rows">
              {data.muscles.map((m) => (
                <li key={m.name} className="sg-muscle" title={m.note}>
                  <span>{m.name}</span>
                  <span className="sg-track" data-state={m.state} aria-hidden="true"><i style={{ width: `${Math.max(m.fatigue, 2)}%` }} /></span>
                  <span className="num">{m.fatigue}%<span className="sr-only"> {t("fatigue, {note}", { note: m.note })}</span></span>
                </li>
              ))}
            </ul>
            <div className="sg-legend">
              {STATES.map((s) => <span key={s}><i aria-hidden="true" data-state={s} />{t(STATE_NAME[s])}</span>)}
            </div>
          </div>
        </section>
      </div>

      <h2 className="sg-h2">{t("Progress")}</h2>

      <div className="sg-pair">
        <section aria-label={t("Weight lifted")} className="sg-card sg-lifted">
          <div className="sg-lifted-head">
            <span>{t("Weight lifted")}</span>
            <Segmented
              label={t("Range")} className="sg-seg" value={rangeKey} onChange={setRangeKey}
              options={data.ranges.map((r) => ({ value: r.key, label: t(r.label) }))}
            />
          </div>
          <div className="sg-total">
            <span className="num"><CountUp text={`${total.toFixed(1)}k`} /> <small>{unit}</small></span>
            <span>{range.change}</span>
          </div>
          <svg role="img" aria-label={barsLabel} className="sg-bars" width="100%" height={BARS_H} viewBox={`0 0 ${BARS_W} ${BARS_H}`} preserveAspectRatio="none">
            {bars.map((d, k) => (
              <path key={k} d={d} data-last={k === bars.length - 1 ? "" : undefined}>
                <title>{`${totals[k].toFixed(1)}k ${unit}`}</title>
              </path>
            ))}
          </svg>
          <div className="sg-three">
            <div className="sg-stat"><b className="num"><CountUp text={thousands(range.workouts)} /></b><span>{t("Workouts")}</span></div>
            <div className="sg-stat"><b className="num"><CountUp text={thousands(range.sets)} /></b><span>{t("Sets")}</span></div>
            <div className="sg-stat"><b className="num"><CountUp text={range.hours.toFixed(1)} /></b><span>{t("Hours")}</span></div>
          </div>
        </section>

        <section aria-label={t("Your main lifts")} className="sg-lifts">
          {data.lifts.map((l) => {
            const c = liftCurve(l.history);
            return (
              <article key={l.name} className="sg-card sg-lift">
                <h3>{l.name}</h3>
                <span className="num sg-lift-best"><CountUp text={liftNumber(l.bestKg)} /> <small>{unit}</small></span>
                <span className="sg-lift-note">{l.note}</span>
                <svg aria-hidden="true" height="84" viewBox="0 0 250 84" preserveAspectRatio="none">
                  <path d={c.area} style={{ fill: "rgba(239, 145, 80, 0.2)" }} />
                  <path d={c.line} fill="none" style={{ stroke: "var(--h-ember)", strokeWidth: 2.5, strokeLinejoin: "round", vectorEffect: "non-scaling-stroke" }} />
                </svg>
              </article>
            );
          })}
        </section>
      </div>

      <section aria-label={t("Workouts")} className="sg-card scroll-x">
        <div className="sg-table">
          <div className="sg-table-head">
            <h2>{t("Workouts")}</h2>
            <div className="actions">
              <Button onClick={act("table", "routines")}>{t("Routines")}</Button>
              <Button onClick={act("table", "log")}>{t("Log a past workout")}</Button>
            </div>
          </div>
          {notes.table ? <p className="notice sg-table-note" role="status">{notes.table}</p> : null}
          {hevy.syncProblem ? (
            <p className="notice sg-table-note" role="alert">
              <span>{t("Hevy couldn't be read.")} {hevy.syncProblem}</span>
              <span className="actions"><LinkButton href="/connect">{t("Connections")}</LinkButton></span>
            </p>
          ) : hevy.syncing && hevy.workouts === null ? <p className="notice sg-table-note" role="status">{t("Reading your Hevy workouts…")}</p> : null}
          <WorkoutTable workouts={data.workouts} />
          {data.workouts.length ? null : <p className="notice sg-table-note">{t("Nothing from your phone yet")}</p>}
        </div>
      </section>

      <p className="sg-credit">
        {t("Muscle figure adapted from Z-Anatomy and BodyParts3D, CC BY-SA 4.0.")} <a href="/img/MuscleFigure-LICENSE.txt">{t("Credit and licence")}</a>
      </p>
    </main>
  );
}

const WORKOUTS_PER_PAGE = 40;

function WorkoutTable({ workouts }: { workouts: readonly GymWorkout[] }) {
  const [selected, setSelected] = useState(0);
  const table = useRef<HTMLDivElement>(null);
  const pages = Math.max(1, Math.ceil(workouts.length / WORKOUTS_PER_PAGE));
  const page = Math.min(selected, pages - 1);
  const first = page * WORKOUTS_PER_PAGE;
  const shown = workouts.slice(first, first + WORKOUTS_PER_PAGE);
  const go = (next: number) => {
    setSelected(next);
    table.current?.focus({ preventScroll: true });
    table.current?.scrollIntoView({ block: "start" });
  };
  return (
    <>
      <div ref={table} role="table" tabIndex={-1} aria-label={t("Gym workouts")} aria-rowcount={workouts.length + 1}>
        <div role="row" className="sg-cols sg-thead" aria-rowindex={1}>
          <span role="columnheader">{t("Date")}</span><span role="columnheader">{t("Workout")}</span><span role="columnheader">{t("Top sets")}</span>
          <span role="columnheader" className="sg-right">{t("Sets")}</span><span role="columnheader" className="sg-right">{t("Weight lifted")}</span><span role="columnheader" className="sg-right">{t("Time")}</span>
        </div>
        {shown.map((w, i) => <WorkoutRow key={`${w.source ?? "phone"}:${w.id ?? w.date + w.name}`} workout={w} index={first + i + 2} />)}
      </div>
      {pages > 1 ? (
        <div className="sg-table-head">
          <span role="status">{t("{from} to {to} of {total}", { from: first + 1, to: first + shown.length, total: workouts.length })}</span>
          <div className="actions">
            <Button disabled={!page} onClick={() => go(page - 1)}>{t("Previous")}</Button>
            <Button disabled={page + 1 === pages} onClick={() => go(page + 1)}>{t("Next")}</Button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** A row of the workouts table. One with sets (from Hevy or the phone) opens the workout's own page; one the watch alone logged opens its activity. */
function WorkoutRow({ workout: w, index }: { workout: GymWorkout; index: number }) {
  const href = !w.id ? null : w.source === "watch" ? `/activities/${encodeURIComponent(w.id)}`
    : w.activityId ? `/activities/${encodeURIComponent(w.activityId)}` : w.exercises?.length ? `/strength/${encodeURIComponent(w.id)}` : null;
  const name = <><b>{w.name}</b>{w.source === "hevy" ? <span className="sg-src">Hevy</span> : w.source === "watch" ? <span className="sg-src">{t("Watch")}</span> : null}</>;
  return (
    <div role="row" aria-rowindex={index} className="sg-cols sg-row" data-opens={href ? "" : undefined}>
      <span role="cell" className="muted">{w.date}</span>
      <span role="cell" className="sg-name">{href ? <Link href={href} className="sg-open">{name}</Link> : name}</span>
      <span role="cell" className="soft sg-clip" title={w.top}>{w.top}</span>
      <span role="cell" className="sg-right">{w.sets}</span>
      <span role="cell" className="sg-right" style={{ fontWeight: 700 }}>{weightTotal(w.liftedKg)}</span>
      <span role="cell" className="sg-right soft">{clock(w.seconds)}</span>
    </div>
  );
}
