"use client";
// The lifts of a Coach gym workout, edited on the card (Restructure canvas CK3CreateEditDesk, CKD15SwimLift): a lift
// opens in the table as a form (exercise, what each set ends after, sets × reps or time, weight or bodyweight with the
// last logged sets beside it, the rest between sets) while the other rows keep their steppers; a remove button on
// hover; and Add an exercise from COROS's list when Training Hub is connected (a typed name otherwise: the workout
// then stays on this computer, as gym workouts without Training Hub do). The same form opens in the pencil's sheet.
import { useState } from "react";
import type { HubExercise, HubWorkoutStep } from "@/data/hub";
import { lastLift, type LiftHistory } from "@/lib/coach/strengthCard";
import { t } from "@/lib/i18n";
import { imperial, weightFromInput, weightIn, weightUnit } from "@/lib/units";
import { formatClock } from "@/lib/workout";
import { restBetweenSets } from "@/server/hub/rules";
import { Icon } from "./CardShell";
import { Picks, Seg, Stepper } from "./StepEditor";
import { liftSeconds, weightInput } from "./stepInput";
import { newLift } from "./WorkoutEditing";

export interface LiftEdit {
  /** The workout's lifts, one per row of the card's table. */
  steps: readonly HubWorkoutStep[];
  /** Coach's own lifts, to mark what the athlete changed. */
  coach?: readonly HubWorkoutStep[];
  /** COROS's exercise list, when Training Hub is connected. */
  catalog: readonly HubExercise[] | null;
  /** The athlete's last logged sets, for "Last time 82.5 kg × 6 · best 87.5 kg". */
  history?: LiftHistory | null;
  /** The lift open as a form; the others keep their steppers. */
  open: number;
  onOpen: (i: number | null) => void;
  onChange: (i: number, next: HubWorkoutStep) => void;
  onRemove: (i: number) => void;
  canAdd: boolean;
  onAdd: (step: HubWorkoutStep) => void;
}

const RESTS = [0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300];
const REST_PICKS = [0, 90, 120, 150, 180];
const X = "M18 6 6 18M6 6l12 12", PLUS = "M12 5v14M5 12h14", SEARCH = "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3";
const DUMBBELL = "M14.4 14.4 9.6 9.6M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829zM21.5 21.5l-1.4-1.4M3.9 3.9 2.5 2.5M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z";
export const liftName = (s: HubWorkoutStep): string => s.exercise?.name ?? s.name ?? t("Exercise");
const restText = (v: number) => (v === 0 ? t("No rest") : formatClock(v));
const kgText = (kg: number) => String(Math.round(weightIn(kg) * 10) / 10);

/** An exercise by name from COROS's list, else the name as typed. */
function named(words: string, catalog: readonly HubExercise[] | null): Pick<HubWorkoutStep, "exercise" | "name"> {
  const found = catalog?.find((e) => e.name.toLowerCase() === words.toLowerCase());
  return found ? { exercise: found, name: undefined } : { exercise: undefined, name: words };
}

/** One lift as a form, with Done (and Escape). */
export function LiftForm({ step, catalog, history, onChange, onDone }: {
  step: HubWorkoutStep; catalog: readonly HubExercise[] | null; history?: LiftHistory | null; onChange: (next: HubWorkoutStep) => void; onDone?: () => void;
}) {
  const [changing, setChanging] = useState<string | null>(null);
  const set = (p: Partial<HubWorkoutStep>) => onChange({ ...step, ...p });
  const name = liftName(step);
  const rest = restBetweenSets(step, "strength");
  const weighted = step.intensity.kind === "weight";
  const last = lastLift(history, name);
  const lastLine = last && last.kg > 0
    ? [t("Last time {weight} {unit} × {reps}", { weight: kgText(last.kg), unit: weightUnit(), reps: last.reps }), last.best && last.best > last.kg ? t("best {weight} {unit}", { weight: kgText(last.best), unit: weightUnit() }) : ""].filter(Boolean).join(" · ")
    : "";
  const ends = step.target === "time" ? "time" : step.target === "open" ? "open" : "reps";
  const rename = () => {
    const words = changing?.trim();
    if (words) set(named(words, catalog));
    setChanging(null);
  };
  return (
    <div className="se-form" role="group" aria-label={t("Edit {step}", { step: name })} onKeyDown={(e) => { if (e.key === "Escape" && onDone && changing === null) { e.stopPropagation(); onDone(); } }}>
      <div className="se-h"><i aria-hidden="true" style={{ background: "var(--h-pink)" }} /><b>{name}</b>{onDone ? <button type="button" className="se-done" onClick={onDone}>{t("Done")}</button> : null}</div>
      <div className="se-f">
        <span className="se-l">{t("Exercise")}</span>
        <div className="se-c">
          {changing === null ? (
            <span className="se-ex"><Icon d={DUMBBELL} size={15} width={2} /><b>{name}</b><button type="button" onClick={() => setChanging("")}>{t("Change")}</button></span>
          ) : (
            <form className="se-ex" onSubmit={(e) => { e.preventDefault(); rename(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setChanging(null); } }}>
              <Icon d={SEARCH} size={15} width={2.2} />
              {/* The new name is typed into the field, so it takes focus once it opens. */}
              <input ref={(el) => el?.focus()} list="lf-catalog" aria-label={t("Exercise")} placeholder={catalog ? t("Search COROS’s exercises…") : t("Name the exercise")} value={changing} onChange={(e) => setChanging(e.target.value)} onBlur={rename} />
              {catalog ? <datalist id="lf-catalog">{catalog.slice(0, 400).map((e) => <option key={e.id} value={e.name} />)}</datalist> : null}
            </form>
          )}
        </div>
      </div>
      <div className="se-f">
        <span className="se-l">{t("Each set ends after")}</span>
        <div className="se-c">
          <Seg label={t("Each set ends after")} value={ends} options={[{ value: "reps", label: t("Reps") }, { value: "time", label: t("Time") }, { value: "open", label: t("Lap button") }]}
            onPick={(v) => set(v === "reps" ? { target: "reps", count: step.count ?? 10, seconds: undefined } : v === "time" ? { target: "time", seconds: step.seconds ?? 30, count: undefined } : { target: "open", count: undefined, seconds: undefined })} />
        </div>
      </div>
      <div className="se-f">
        <span className="se-l">{ends === "time" ? t("Sets × seconds") : ends === "reps" ? t("Sets × reps") : t("Sets")}</span>
        <div className="se-c">
          <Stepper label={t("Sets of {lift}", { lift: name })} value={step.sets ?? 1} text={String} min={1} max={99} parse={(v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 99 ? n : null; }} step={1} onChange={(n) => set({ sets: Math.min(99, Math.max(1, n)) })} />
          {ends === "reps" ? (
            <>
              <span className="se-to">×</span>
              <Stepper label={t("Reps of {lift}", { lift: name })} value={step.count} text={String} min={1} max={500} parse={(v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 500 ? n : null; }} step={1} onChange={(n) => set({ count: Math.min(500, Math.max(1, n)) })} />
              <Picks values={[5, 6, 8, 10, 12]} current={step.count} text={String} onPick={(count) => set({ count })} />
            </>
          ) : ends === "time" ? (
            <>
              <span className="se-to">×</span>
              <Stepper label={t("Time of {lift}", { lift: name })} value={step.seconds} {...liftSeconds} onChange={(n) => set({ seconds: Math.max(1, n) })} />
              <Picks values={[30, 45, 60, 90]} current={step.seconds} text={(v) => `${v} s`} onPick={(seconds) => set({ seconds })} />
            </>
          ) : null}
        </div>
      </div>
      <div className="se-f">
        <span className="se-l">{t("Load")}</span>
        <div className="se-c">
          <Seg label={t("Load")} value={weighted ? "weight" : "bodyweight"} options={[{ value: "weight", label: t("Weight") }, { value: "bodyweight", label: t("Bodyweight") }]}
            onPick={(v) => set({ intensity: v === "weight" ? { kind: "weight", low: last && last.kg > 0 ? last.kg : imperial() ? weightFromInput(45) : 20 } : { kind: "bodyweight" } })} />
        </div>
      </div>
      {weighted ? (
        <div className="se-f">
          <span className="se-l">{t("Weight")}</span>
          <div className="se-c">
            <Stepper label={t("Weight for {lift}", { lift: name })} value={step.intensity.low} {...weightInput()} onChange={(n) => set({ intensity: n <= 0 ? { kind: "bodyweight" } : { kind: "weight", low: n } })} />
            {lastLine ? <span className="se-hint">{lastLine}</span> : null}
          </div>
        </div>
      ) : null}
      <div className="se-f">
        <span className="se-l">{t("Rest between sets")}</span>
        <div className="se-c">
          <Picks values={REST_PICKS} current={rest} text={restText} onPick={(restSeconds) => set({ restSeconds })} />
          <select className="le-rest se-more" aria-label={t("Another rest")} value={REST_PICKS.includes(rest) ? "" : rest} onChange={(e) => { if (e.target.value) set({ restSeconds: Number(e.target.value) }); }}>
            <option value="">…</option>
            {RESTS.filter((v) => !REST_PICKS.includes(v)).map((v) => <option key={v} value={v}>{formatClock(v)}</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}

export function LiftEditor({ edit }: { edit: LiftEdit }) {
  const [adding, setAdding] = useState("");
  // Track editor identities separately from remote IDs. Repeated lifts can share a name and exercise.
  const [rows, setRows] = useState(() => edit.steps.map((_, i) => ({ key: `lift${i}`, original: i })));
  const remove = (index: number) => {
    if (edit.steps.length <= 1) return;
    setRows((all) => all.filter((_, i) => i !== index));
    edit.onRemove(index);
  };
  const add = () => {
    const words = adding.trim();
    if (!words || !edit.canAdd) return;
    const found = edit.catalog?.find((e) => e.name.toLowerCase() === words.toLowerCase());
    const row = { key: crypto.randomUUID(), original: -1 };
    setRows((all) => [...all, row]);
    edit.onAdd(newLift(found?.name ?? words, found));
    setAdding("");
  };
  return (
    <div className="le">
      <div aria-hidden="true" className="le-row le-head"><span>{t("Lifts")}</span><span>{t("Sets")}</span><span /><span>{t("Reps")}</span><span>{weightUnit()}</span><span>{t("Rest")}</span><span /></div>
      {edit.steps.map((s, i) => {
        const row = rows[i];
        const was = row ? edit.coach?.[row.original] : undefined;
        const key = row?.key ?? s.id ?? `pending${i}`;
        const set = (p: Partial<HubWorkoutStep>) => edit.onChange(i, { ...s, ...p });
        const changed = (a: unknown, b: unknown) => (was && a !== b ? "" : undefined);
        if (i === edit.open && s.kind !== "rest") {
          return <div key={key} className="le-open"><LiftForm step={s} catalog={edit.catalog} history={edit.history} onChange={(next) => edit.onChange(i, next)} onDone={() => edit.onOpen(null)} /></div>;
        }
        if (s.kind === "rest") {
          return (
            <div key={key} className="le-row" data-rest="">
              <span className="le-name">{t("Rest")}</span><span /><span /><span /><span />
              <select className="le-rest" aria-label={t("Rest")} value={s.seconds ?? 0} onChange={(e) => set({ target: "time", seconds: Number(e.target.value) })}>
                {[...new Set([...RESTS, s.seconds ?? 0])].filter((v) => v >= 1).sort((a, b) => a - b).map((v) => <option key={v} value={v}>{formatClock(v)}</option>)}
              </select>
              <button type="button" className="le-x" aria-label={t("Remove {step}", { step: t("Rest") })} disabled={edit.steps.length <= 1} onClick={() => remove(i)}><Icon d={X} size={13} width={2.4} /></button>
            </div>
          );
        }
        const weighted = s.intensity.kind === "weight" && typeof s.intensity.low === "number";
        const name = liftName(s);
        return (
          <div key={key} className="le-row">
            <button type="button" className="le-name le-open-b" aria-label={t("Change {step}", { step: name })} onClick={() => edit.onOpen(i)}>{name}</button>
            <span data-edited={changed(s.sets, was?.sets)}><Stepper label={t("Sets of {lift}", { lift: name })} value={s.sets ?? 1} text={String} min={1} max={99} parse={(v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 99 ? n : null; }} step={1} onChange={(n) => set({ sets: Math.min(99, Math.max(1, n)) })} /></span>
            <span aria-hidden="true" className="le-x-sign">×</span>
            <span data-edited={changed(s.count ?? s.seconds, was?.count ?? was?.seconds)}>
              {s.target === "reps" ? <Stepper label={t("Reps of {lift}", { lift: name })} value={s.count} text={String} min={1} max={500} parse={(v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 500 ? n : null; }} step={1} onChange={(n) => set({ count: Math.min(500, Math.max(1, n)) })} />
                : s.target === "time" ? <Stepper label={t("Time of {lift}", { lift: name })} value={s.seconds} {...liftSeconds} onChange={(n) => set({ seconds: Math.max(1, n) })} />
                : <span className="le-quiet">{t("Lap")}</span>}
            </span>
            <span data-edited={changed(weighted ? s.intensity.low : s.intensity.kind, was ? (was.intensity.kind === "weight" ? was.intensity.low : was.intensity.kind) : undefined)}>
              {weighted ? (
                <Stepper label={t("Weight for {lift}", { lift: name })} value={s.intensity.low} {...weightInput()} onChange={(n) => set({ intensity: n <= 0 ? { kind: "bodyweight" } : { kind: "weight", low: n } })} />
              ) : (
                <button type="button" className="le-bw" title={t("Add weight")} onClick={() => set({ intensity: { kind: "weight", low: imperial() ? weightFromInput(45) : 20 } })}>
                  {s.intensity.kind === "bodyweight" ? t("Bodyweight") : t("No weight")}
                </button>
              )}
            </span>
            <select className="le-rest" aria-label={t("Rest after {lift}", { lift: name })} data-edited={changed(s.restSeconds, was?.restSeconds)} value={restBetweenSets(s, "strength")} onChange={(e) => set({ restSeconds: Number(e.target.value) })}>
              {[...new Set([...RESTS, restBetweenSets(s, "strength")])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{restText(v)}</option>)}
            </select>
            <button type="button" className="le-x" aria-label={t("Remove {step}", { step: name })} disabled={edit.steps.length <= 1} onClick={() => remove(i)}><Icon d={X} size={13} width={2.4} /></button>
          </div>
        );
      })}
      <form className="le-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <label>
          <Icon d={SEARCH} size={15} width={2.2} />
          <input maxLength={120} list="le-catalog" aria-label={t("Add an exercise")} placeholder={edit.catalog ? t("Add an exercise from COROS…") : t("Add an exercise…")} value={adding} onChange={(e) => setAdding(e.target.value)} />
        </label>
        {edit.catalog ? <datalist id="le-catalog">{edit.catalog.slice(0, 400).map((e) => <option key={e.id} value={e.name} />)}</datalist> : null}
        <button type="submit" className="btn btn-glass co-sm" disabled={!adding.trim() || !edit.canAdd}><Icon d={PLUS} size={14} width={2.4} />{t("Add")}</button>
      </form>
    </div>
  );
}
