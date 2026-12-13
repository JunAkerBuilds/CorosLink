"use client";
// One step of a Coach workout opened as a desktop form (Restructure canvas section 12's CKD12Step, and section 17's
// CKD15 boards for every sport): what kind of step, what it ends after (with nudges and quick picks), every target
// COROS takes for the sport, the target's values (a range, pace from and to, the athlete's zones in their own bpm,
// watts or pace), a swim set's rounds and rest, a HYROX station, a climb's grade, and the name on the watch. What a
// sport may hold comes from the workout builder's rules (`@/lib/builder`, matching Training Hub), not from here.
import { useState, type KeyboardEvent, type ReactNode } from "react";
import type { HubClimbSystem, HubExercise, HubStepTarget } from "@/data/hub";
import {
  CUSTOM_ZONE, defaultIntensity, GRADE_OFFSETS, hyroxStations, GRADE_SYSTEMS, gradesOf, HEART_BASES, INTENSITY_LABEL, intensitiesFor, KIND_LABEL, kindsFor,
  parseNumber, percentValues, stepGradeSystem, stepGradeSystems, STROKES, TARGET_LABEL, targetsFor, withKind, withTarget, zonesFor,
  type AthleteNumbers, type BuilderDoc, type BuilderIntensity, type BuilderIntensityKind, type BuilderKind, type BuilderStep, type Zone,
} from "@/lib/builder";
import { msg, t, tx } from "@/lib/i18n";
import { distanceIn, distanceUnit, heightIn, imperial, paceIn, paceUnitLabel, speedUnit, swimIn, swimUnit } from "@/lib/units";
import { formatClock, parseClock } from "@/lib/workout";
import { exerciseStationKind } from "@/server/hub/rules";
import { Icon } from "./CardShell";
import { customRange, distanceInput, elevationInput, nudgeValue, paceInput, speedInput, typedValue, weightInput, withPaceEnd, type StepInput } from "./stepInput";

const PLUS = "M12 5v14M5 12h14", MINUS = "M5 12h14", LEFT = "m15 18-6-6 6-6", RIGHT = "m9 18 6-6-6-6";

/** A row of the form: its label on the left, its controls on the right. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="se-f"><span className="se-l">{label}</span><div className="se-c">{children}</div></div>;
}

/** Arrow keys move a radio group's choice, as a native one does. */
function arrows<T>(e: KeyboardEvent, values: readonly T[], value: T, onPick: (v: T) => void, enabled: (v: T) => boolean = () => true) {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  let at = values.indexOf(value);
  for (let n = 0; n < values.length; n++) {
    at = (at + step + values.length) % values.length;
    if (enabled(values[at])) { onPick(values[at]); break; }
  }
  const group = e.currentTarget as HTMLElement;
  requestAnimationFrame(() => group.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
}

/** A segmented control: one choice of a few. An option may be shown but not offered (`off`, with why in `title`). */
export function Seg<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: readonly { value: T; label: string; off?: string }[]; onPick: (v: T) => void }) {
  const values = options.map((o) => o.value);
  return (
    <div role="radiogroup" aria-label={label} className="se-seg" onKeyDown={(e) => arrows(e, values, value, onPick, (v) => !options.find((o) => o.value === v)?.off)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} aria-disabled={o.off ? true : undefined} title={o.off}
          onClick={() => { if (!o.off) onPick(o.value); }}>{o.label}</button>
      ))}
    </div>
  );
}

/** A number with nudges: typed (committed on Enter or leaving the field) or stepped; ⇧ with an arrow steps ten. */
export function Stepper({ label, value, onChange, wide, ...input }: StepInput & {
  label: string; value: number | undefined; onChange: (v: number) => void; wide?: boolean;
}) {
  const { step, text, unit } = input;
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = typedValue(input, value, draft);
    if (v !== null && v !== value) onChange(v);
    setDraft(null);
  };
  const nudge = (by: number) => {
    const base = draft === null ? value : typedValue(input, value, draft) ?? value;
    const next = nudgeValue(input, base ?? 0, by);
    setDraft(null);
    if (next !== value) onChange(next);
  };
  return (
    <span className="se-step" data-wide={wide || undefined}>
      <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} aria-label={t("Less {what}", { what: label })} onClick={() => nudge(-step)}><Icon d={MINUS} size={13} width={2.6} /></button>
      <input aria-label={label} value={draft ?? (value !== undefined ? text(value) : "")} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          const by = e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0;
          if (by) { e.preventDefault(); nudge(e.shiftKey ? by * 10 : by); }
        }} />
      {unit ? <small>{unit}</small> : null}
      <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} aria-label={t("More {what}", { what: label })} onClick={() => nudge(step)}><Icon d={PLUS} size={13} width={2.6} /></button>
    </span>
  );
}

/** Quick picks beside a value. */
export function Picks({ values, current, text, onPick }: { values: readonly number[]; current: number | undefined; text: (v: number) => string; onPick: (v: number) => void }) {
  return <span className="se-picks">{values.map((v) => <button key={v} type="button" aria-pressed={v === current} onClick={() => onPick(v)}>{text(v)}</button>)}</span>;
}

/** A quiet line under or beside a value. */
const Hint = ({ children }: { children: ReactNode }) => <span className="se-hint">{children}</span>;

const DISTANCE_PICKS: Partial<Record<BuilderDoc["sport"], number[]>> = { run: [400, 800, 1000, 2000, 5000], trailRun: [1000, 2000, 5000], bike: [5000, 10000, 20000, 40000], swim: [25, 50, 100, 200, 400], xcSki: [1000, 2000, 5000], hyrox: [25, 50, 75, 100, 500, 1000] };
const TIME_PICKS = [300, 600, 900, 1200];
const CLIMB_TIME_PICKS = [120, 180, 240, 300];
const ELEVATION_PICKS = [50, 100, 120, 200, 300];
const COUNT_PICKS = [1, 2, 3, 4, 5];
const metresText = (m: number, swim: boolean) => (swim ? `${Math.round(swimIn(m))} ${swimUnit()}` : m < 1000 && !imperial() ? `${m} m` : `${+distanceIn(m).toFixed(2)} ${distanceUnit()}`);
const isClimbing = (sport: BuilderDoc["sport"]) => sport === "indoorClimb" || sport === "bouldering";

/** "4 lengths of your 25 m pool", when a swim's distance is a whole number of lengths. */
function lengths(doc: BuilderDoc, meters: number | undefined): string | null {
  const pool = doc.poolLength ?? 25;
  if (doc.sport !== "swim" || !meters || !(pool > 0)) return null;
  const n = meters / pool;
  if (Math.abs(n - Math.round(n)) > 0.01 || n < 1) return null;
  const poolText = `${+swimIn(pool).toFixed(2)} ${swimUnit()}`;
  return Math.round(n) === 1 ? t("1 length of your {pool} pool", { pool: poolText }) : t("{n} lengths of your {pool} pool", { n: Math.round(n), pool: poolText });
}

/** What the step ends after, and how much. */
function Amount({ doc, step, onChange }: { doc: BuilderDoc; step: BuilderStep; onChange: (p: Partial<BuilderStep>) => void }) {
  const swim = doc.sport === "swim";
  switch (step.target) {
    case "distance": {
      const laps = lengths(doc, step.meters);
      return (
        <>
          <Stepper label={t("Distance")} value={step.meters} wide
            {...distanceInput(swim, swim ? doc.poolLength ?? 25 : doc.sport === "bike" ? 1000 : doc.sport === "hyrox" && step.station ? 5 : 100)}
            onChange={(meters) => onChange({ meters })} />
          <Picks values={DISTANCE_PICKS[doc.sport] ?? []} current={step.meters} text={(m) => metresText(m, swim)} onPick={(meters) => onChange({ meters })} />
          {laps ? <Hint>{laps}</Hint> : null}
        </>
      );
    }
    case "time": return (
      <>
        <Stepper label={t("Time")} value={step.seconds} wide min={1} max={86_399} text={formatClock} parse={(s) => { const v = parseClock(s); return v !== null && v >= 1 && v <= 86_399 ? v : null; }} step={30} onChange={(seconds) => onChange({ seconds })} />
        <Picks values={isClimbing(doc.sport) ? CLIMB_TIME_PICKS : TIME_PICKS} current={step.seconds} text={formatClock} onPick={(seconds) => onChange({ seconds })} />
      </>
    );
    case "load": return <Stepper label={t("Training load")} value={step.load} min={0} max={999} text={String} parse={(s) => parseNumber(s, 0, 999, 1)} step={5} onChange={(load) => onChange({ load })} />;
    case "hrRecovery": return <><Stepper label={t("Heart rate under")} value={step.bpm} min={30} max={180} unit="bpm" text={String} parse={(s) => parseNumber(s, 30, 180, 1)} step={5} onChange={(bpm) => onChange({ bpm })} /><Hint>{t("The watch moves on when you’re back under it.")}</Hint></>;
    case "elevationGain": return (
      <>
        <Stepper label={t("Elevation gain")} value={step.meters} {...elevationInput()} onChange={(meters) => onChange({ meters })} />
        <Picks values={ELEVATION_PICKS} current={step.meters} text={(m) => `+${Math.round(heightIn(m))}`} onPick={(meters) => onChange({ meters })} />
      </>
    );
    case "reps": return <Stepper label={t("Reps")} value={step.count} text={String} parse={(s) => parseNumber(s, 1, 500, 1)} min={1} max={500} step={1} onChange={(count) => onChange({ count })} />;
    case "routes": return (
      <>
        <Stepper label={doc.sport === "bouldering" ? t("Problems") : tx("climbing", "Routes")} value={step.count} text={String} parse={(s) => parseNumber(s, 1, 20, 1)} min={1} max={20} step={1} onChange={(count) => onChange({ count })} />
        <Picks values={COUNT_PICKS} current={step.count} text={String} onPick={(count) => onChange({ count })} />
      </>
    );
    default: return <Hint>{t("Ends when you press the lap button")}</Hint>;
  }
}

const RANGE: Partial<Record<BuilderIntensityKind, { unit: () => string; lo: number; hi: number; step: number }>> = {
  heartRate: { unit: () => "bpm", lo: 30, hi: 240, step: 1 }, power: { unit: () => "W", lo: 10, hi: 2000, step: 5 }, speed: { unit: speedUnit, lo: 0.1, hi: 300, step: 0.5 }, cadence: { unit: () => "rpm", lo: 30, hi: 300, step: 1 },
};
const ZONE_DOT = ["var(--h-grey)", "var(--h-blue)", "var(--h-mint)", "var(--h-gold)", "var(--h-orange)", "var(--h-rose)", "var(--h-pink)"];

/** A zone's own values for this athlete: "139–186 W", "under 95 bpm", "4:30–4:40 /km"; empty when their number isn't known. */
function zoneValues(i: BuilderIntensity, z: Zone, numbers: AthleteNumbers | null | undefined): string {
  const v = percentValues({ ...i, zone: z.key }, numbers);
  if (!v) return "";
  if (i.kind === "heartRatePercent") return z.low <= 0 ? t("under {n} bpm", { n: v.high }) : `${v.low}–${v.high} bpm`;
  if (i.kind === "ftpPercent") return z.high >= 300 ? t("over {n} W", { n: v.low }) : `${v.low}–${v.high} W`;
  // Paces: the fast end first.
  return z.high >= 200 ? t("faster than {pace}", { pace: `${formatClock(Math.round(paceIn(v.high)))} ${paceUnitLabel()}` }) : `${formatClock(Math.round(paceIn(v.low)))}–${formatClock(Math.round(paceIn(v.high)))} ${paceUnitLabel()}`;
}

/** "218–233 W on your watch · FTP 248 W": what a percentage comes to for this athlete, and the number it is of. */
function derivedLine(i: BuilderIntensity, numbers: AthleteNumbers | null | undefined): string | null {
  const v = percentValues(i, numbers);
  if (!v || !numbers) return null;
  if (i.kind === "ftpPercent") return t("{range} on your watch · FTP {ftp} W", { range: `${v.low}–${v.high} W`, ftp: numbers.ftp! });
  if (i.kind === "heartRatePercent") {
    const basis = i.basis ?? "maxHr";
    const of = basis === "maxHr" ? t("max {n}", { n: numbers.maxHr! }) : basis === "lthr" ? t("threshold {n}", { n: numbers.lthr! }) : t("resting {rest}, max {max}", { rest: numbers.restingHr!, max: numbers.maxHr! });
    return t("{range} on your watch · {of}", { range: `${v.low}–${v.high} bpm`, of });
  }
  const pace = (s: number) => formatClock(Math.round(paceIn(s)));
  return t("{range} on your watch · threshold {pace}", { range: `${pace(v.low)}–${pace(v.high)} ${paceUnitLabel()}`, pace: `${pace(numbers.thresholdPace!)} ${paceUnitLabel()}` });
}

/** About how far a timed step goes at the middle of its speed range: "About 3.0 km at the middle of the range". */
function speedDistance(step: BuilderStep): string | null {
  const i = step.intensity;
  if (step.target !== "time" || i.kind !== "speed" || !step.seconds || !i.low) return null;
  const kmh = (i.low + (i.high ?? i.low)) / 2;
  const meters = (kmh / 3.6) * step.seconds;
  return t("About {distance} at the middle of the range", { distance: `${distanceIn(meters).toFixed(1)} ${distanceUnit()}` });
}

/** HYROX's sleds carry a sled's weight. */
const SLEDS = new Set([2, 3]);

/** The target's own values. */
function Values({ doc, step, numbers, onChange, onGradeSystem }: { doc: BuilderDoc; step: BuilderStep; numbers?: AthleteNumbers | null; onChange: (p: Partial<BuilderStep>) => void; onGradeSystem?: (s: HubClimbSystem) => void }) {
  const i = step.intensity;
  const set = (p: Partial<BuilderIntensity>) => onChange({ intensity: { ...i, ...p } });
  const r = i.kind === "cadence" && doc.sport === "hyrox" && step.exercise
    ? { unit: () => "spm", lo: 10, hi: 100, step: 1 } : RANGE[i.kind];
  if (r) {
    const unit = i.kind === "cadence" && doc.sport !== "bike" ? "spm" : r.unit();
    const input: StepInput = i.kind === "speed" ? speedInput(doc.sport === "xcSki") : {
      unit, min: r.lo, max: r.hi, text: String, step: r.step, parse: (s) => parseNumber(s, r.lo, r.hi),
    };
    const far = speedDistance(step);
    return (
      <Field label={t(INTENSITY_LABEL[i.kind])}>
        <Stepper label={t("From")} value={i.low} {...input} onChange={(low) => set({ low })} />
        <span className="se-to">{t("to")}</span>
        <Stepper label={t("To")} value={i.high} {...input} onChange={(high) => set({ high })} />
        {far ? <Hint>{far}</Hint> : null}
      </Field>
    );
  }
  if (i.kind === "pace" || i.kind === "effortPace") {
    const pace = paceInput();
    return (
      <Field label={t("Pace, per {unit}", { unit: imperial() ? "mi" : "km" })}>
        <Stepper label={t("From")} value={i.low} {...pace} onChange={(low) => set(withPaceEnd(i, "low", low, pace))} />
        <span className="se-to">{t("to")}</span>
        <Stepper label={t("To")} value={i.high} {...pace} onChange={(high) => set(withPaceEnd(i, "high", high, pace))} />
      </Field>
    );
  }
  const zones = zonesFor(i);
  if (zones.length) {
    const [min, max] = customRange(i.kind);
    const derived = derivedLine(i, numbers);
    const zonesLabel = i.kind === "ftpPercent" ? t("Your power zones") : i.kind === "heartRatePercent" ? t("Your heart rate zones") : t("Your pace zones");
    return (
      <>
        {i.kind === "heartRatePercent" ? (
          <Field label={t("Based on")}>
            <Seg label={t("Based on")} value={i.basis ?? "maxHr"} options={HEART_BASES.map((b) => ({ value: b.basis, label: t(b.label).replace(/^% /, "") }))} onPick={(basis) => set({ basis })} />
          </Field>
        ) : null}
        {i.zone === CUSTOM_ZONE ? (
          <Field label={i.kind === "ftpPercent" ? t("% of FTP") : t("Range")}>
            <Stepper label={t("From")} value={i.low} unit="%" min={min} max={max - 1} text={String} parse={(s) => parseNumber(s, min, max - 1, 1)} step={1} onChange={(low) => set({ low })} />
            <span className="se-to">{t("to")}</span>
            <Stepper label={t("To")} value={i.high} unit="%" min={min + 1} max={max} text={String} parse={(s) => parseNumber(s, min + 1, max, 1)} step={1} onChange={(high) => set({ high })} />
            {derived ? <Hint>{derived}</Hint> : null}
          </Field>
        ) : derived ? <Field label=""><Hint>{derived}</Hint></Field> : null}
        <Field label={zonesLabel}>
          <div className="se-zones">
            {zones.map((z, k) => {
              const values = zoneValues(i, z, numbers), pct = z.high >= 200 ? `${z.low}%+` : `${z.low}–${z.high}%`;
              return (
                <button key={z.key} type="button" aria-pressed={i.zone === z.key} aria-label={`${t(z.label)}, ${values ? `${values}, ` : ""}${pct}`} onClick={() => set({ zone: z.key, low: undefined, high: undefined })}>
                  <b><i style={{ background: ZONE_DOT[k % ZONE_DOT.length] }} />{t(z.label)}</b><small>{values ? `${values} · ${pct}` : pct}</small>
                </button>
              );
            })}
            <button type="button" aria-pressed={i.zone === CUSTOM_ZONE} onClick={() => set({ zone: CUSTOM_ZONE })}><b>{t("Custom range")}</b><small>{t("Your own %")}</small></button>
          </div>
        </Field>
      </>
    );
  }
  if (i.kind === "stroke") return <Stroke step={step} onChange={onChange} />;
  if (i.kind === "weight") {
    const sled = doc.sport === "hyrox" && SLEDS.has(exerciseStationKind(step.exercise) ?? 0);
    return (
      <Field label={sled ? t("Sled weight") : t("Weight")}>
        <Stepper label={sled ? t("Sled weight") : t("Weight")} value={i.low} {...weightInput()} onChange={(low) => set({ low })} />
      </Field>
    );
  }
  if (i.kind === "rpe") return <Field label="RPE"><Stepper label="RPE" value={i.low} min={1} max={10} text={String} parse={(s) => parseNumber(s, 1, 10, 1)} step={1} onChange={(low) => set({ low: Math.min(10, Math.max(1, low)) })} /></Field>;
  if (i.kind === "grade") return <Grade doc={doc} step={step} onChange={onChange} onGradeSystem={onGradeSystem} />;
  return null;
}

/** A swim's stroke, COROS's "Not set" last (CK15Swim): the stroke is the swim's target. */
function Stroke({ step, onChange }: { step: BuilderStep; onChange: (p: Partial<BuilderStep>) => void }) {
  const i = step.intensity, on = i.kind === "stroke" ? i.stroke ?? "freestyle" : "none";
  return (
    <Field label={t("Stroke")}>
      <span className="se-picks se-targets" role="radiogroup" aria-label={t("Stroke")}>
        {STROKES.map((s) => <button key={s.stroke} type="button" role="radio" aria-checked={on === s.stroke} onClick={() => onChange({ intensity: { kind: "stroke", stroke: s.stroke } })}>{t(s.label)}</button>)}
        <button type="button" role="radio" aria-checked={on === "none"} onClick={() => onChange({ intensity: { kind: "none" } })}>{t(INTENSITY_LABEL.none)}</button>
      </span>
    </Field>
  );
}

/** "Onsight", "+1", "−2": a grade relative to the athlete's onsight grade. */
const offsetText = (o: number) => (o === 0 ? t("Onsight") : `${o > 0 ? "+" : "−"}${Math.abs(o)}`);

/** Seven choices around the chosen one, with arrows to move by one. */
function Strip<T extends string | number>({ label, values, value, text, onPick }: { label: string; values: readonly T[]; value: T | undefined; text: (v: T) => string; onPick: (v: T) => void }) {
  const at = value === undefined ? Math.floor(values.length / 2) : Math.max(0, values.indexOf(value));
  const from = Math.max(0, Math.min(values.length - 7, at - 3));
  const shown = values.slice(from, from + 7);
  const move = (by: number) => { const next = values[Math.max(0, Math.min(values.length - 1, at + by))]; if (next !== undefined) onPick(next); };
  return (
    <div className="se-strip" role="radiogroup" aria-label={label} onKeyDown={(e) => arrows(e, values, value ?? values[at], onPick)}>
      <button type="button" tabIndex={-1} className="se-strip-ar" aria-label={t("Easier")} disabled={at <= 0} onClick={() => move(-1)}><Icon d={LEFT} size={14} width={2.6} /></button>
      {shown.map((v) => <button key={String(v)} type="button" role="radio" aria-checked={v === value} tabIndex={v === value ? 0 : -1} onClick={() => onPick(v)}>{text(v)}</button>)}
      <button type="button" tabIndex={-1} className="se-strip-ar" aria-label={t("Harder")} disabled={at >= values.length - 1} onClick={() => move(1)}><Icon d={RIGHT} size={14} width={2.6} /></button>
    </div>
  );
}

type GradeMode = "fixed" | "onsight" | "none";

/** A climb's grade: a grade in the workout's system, or relative to the athlete's onsight grade, or none. */
function Grade({ doc, step, onChange, onGradeSystem }: { doc: BuilderDoc; step: BuilderStep; onChange: (p: Partial<BuilderStep>) => void; onGradeSystem?: (s: HubClimbSystem) => void }) {
  const i = step.intensity;
  const mode: GradeMode = i.kind !== "grade" ? "none" : i.gradeOffset !== undefined ? "onsight" : "fixed";
  const grades = gradesOf(doc, i);
  const canNone = intensitiesFor(doc.sport, step).includes("none");
  const pick = (m: GradeMode) => {
    if (m === mode) return;
    if (m === "none") onChange({ intensity: { kind: "none" } });
    else if (m === "onsight") onChange({ intensity: { kind: "grade", gradeOffset: 0, ...(i.gradeSystem ? { gradeSystem: i.gradeSystem } : {}) } });
    else onChange({ intensity: { ...defaultIntensity("grade", doc), ...(i.gradeSystem ? { gradeSystem: i.gradeSystem } : {}), grade: grades[Math.floor(grades.length / 3)] } });
  };
  const system = stepGradeSystem(doc, i);
  return (
    <>
      <Field label={t("Grade")}>
        <Seg<GradeMode> label={t("Grade")} value={mode} onPick={pick}
          options={[{ value: "fixed", label: t("A grade") }, { value: "onsight", label: t("Onsight ±") }, ...(canNone ? [{ value: "none" as const, label: t("Not set") }] : [])]} />
      </Field>
      {mode === "none" ? null : (
        <>
          <Field label={t("Grades, whole workout")}>
            <span className="se-picks se-targets" role="radiogroup" aria-label={t("Grades, whole workout")}>
              {stepGradeSystems(doc.sport).map((g) => <button key={g} type="button" role="radio" aria-checked={system === g} disabled={!onGradeSystem} onClick={() => onGradeSystem?.(g)}>{GRADE_SYSTEMS.find((x) => x.system === g)?.label ?? g}</button>)}
            </span>
          </Field>
          <Field label="">
            {mode === "onsight"
              ? <Strip label={t("Grade")} values={GRADE_OFFSETS} value={i.gradeOffset} text={offsetText} onPick={(gradeOffset) => onChange({ intensity: { ...i, grade: undefined, gradeOffset } })} />
              : <Strip label={t("Grade")} values={grades} value={i.grade} text={(g) => g} onPick={(grade) => onChange({ intensity: { ...i, gradeOffset: undefined, grade } })} />}
          </Field>
        </>
      )}
    </>
  );
}

const TARGET_WORDS: Partial<Record<BuilderIntensityKind, string>> = { heartRatePercent: msg("HR %"), thresholdPacePercent: msg("Threshold pace %"), effortPacePercent: msg("Effort pace %"), ftpPercent: "% FTP" };

/** A step's kind in its sport's words: a ride's work is "Ride", its rest "Recover". */
export function kindWords(sport: BuilderDoc["sport"], kind: BuilderKind): string {
  if (kind === "training") {
    if (sport === "bike") return t("Ride");
    if (sport === "xcSki") return t("Ski");
    if (sport === "swim") return tx("step", "Swim");
    if (isClimbing(sport)) return tx("step", "Climb");
    if (sport === "strength") return t("Exercise");
    return tx("step", "Run");
  }
  if (kind === "rest" && (sport === "run" || sport === "trailRun" || sport === "bike" || sport === "xcSki")) return t("Recover");
  return t(KIND_LABEL[kind]);
}

/** A swim set's repeat: its rounds and the rest after each (Leave every is COROS's send-off, which C-LINK can't save yet). */
export interface SwimSet { rounds: number; rest: number | null; onRounds: (n: number) => void; onRest: (seconds: number) => void }

/** HYROX: the station a step is, from COROS's list, numbered as COROS numbers them. */
function Stations({ stations, step, onPick }: { stations: readonly HubExercise[] | null | undefined; step: BuilderStep; onPick: (s: HubExercise) => void }) {
  const list = hyroxStations(stations ?? [], step.exercise?.id);
  if (!list.length) return <span className="se-quiet">{step.exercise?.name ?? step.name ?? t("Station")}</span>;
  return (
    <div className="se-stations" role="radiogroup" aria-label={t("Station")} onKeyDown={(e) => { const at = list.find((s) => s.id === step.exercise?.id); if (at) arrows(e, list, at, onPick); }}>
      {list.map((s) => (
        <button key={s.id} type="button" role="radio" aria-checked={s.id === step.exercise?.id} tabIndex={s.id === step.exercise?.id ? 0 : -1} onClick={() => onPick(s)}>
          <b className="num">{s.kind}</b>{s.name}
        </button>
      ))}
    </div>
  );
}

/** One step as a form, with Done (and Escape). */
export function StepForm({ doc, step, title, onChange, onDone, onCancel, problem, numbers, set, stations, onGradeSystem, bar }: {
  doc: BuilderDoc; step: BuilderStep; title: string; onChange: (next: BuilderStep) => void; onDone?: () => void; onCancel?: () => void; problem?: string | null;
  /** The athlete's own numbers: zones in their bpm, watts and pace. */
  numbers?: AthleteNumbers | null;
  /** A swim step in a repeat: the set's rounds and rest. */
  set?: SwimSet;
  /** HYROX: COROS's stations to pick from. */
  stations?: readonly HubExercise[] | null;
  /** Climbing: the whole workout's grade system changed. */
  onGradeSystem?: (system: HubClimbSystem) => void;
  /** The step's colour, for the bar beside its name. */
  bar?: string;
}) {
  const patch = (p: Partial<BuilderStep>) => onChange({ ...step, ...p });
  const hyrox = doc.sport === "hyrox";
  type Kind = BuilderKind | "station";
  const kinds: Kind[] = kindsFor(doc.sport).filter((k) => k !== "sendOff" || step.kind === "sendOff");
  if (hyrox) kinds.splice(kinds.indexOf("training") + 1, 0, "station");
  const kind: Kind = step.station ? "station" : step.kind;
  const targets = targetsFor(doc.sport, step);
  const intensities = intensitiesFor(doc.sport, step);
  const pickStation = (s: HubExercise) => {
    const next: BuilderStep = { ...step, exercise: s, name: undefined };
    const ends = targetsFor(doc.sport, next);
    const fixed = ends.includes(next.target) ? next : { ...next, ...withTarget(doc, next, ends[0]) };
    const can = intensitiesFor(doc.sport, fixed);
    onChange(can.includes(fixed.intensity.kind) ? fixed : { ...fixed, intensity: defaultIntensity(can[0], doc) });
  };
  return (
    <div className="se-form" role="group" aria-label={t("Edit {step}", { step: title })} onKeyDown={(e) => { if (e.key === "Escape" && onDone) { e.stopPropagation(); (onCancel ?? onDone)(); } }}>
      <div className="se-h">{bar ? <i aria-hidden="true" style={{ background: bar }} /> : null}<b>{title}</b>{onCancel ? <button type="button" className="se-done" onClick={onCancel}>{t("Cancel")}</button> : null}{onDone ? <button type="button" className="se-done" disabled={!!problem} onClick={onDone}>{t("Done")}</button> : null}</div>
      {problem ? <span className="se-hint" role="status">{problem}</span> : null}
      <Field label={t("Step")}>
        <Seg<Kind> label={t("Step")} value={kind} options={kinds.map((k) => ({ value: k, label: k === "station" ? t("Station") : kindWords(doc.sport, k) }))}
          onPick={(k) => onChange(k === "station" ? withKind(doc, step, "training", true) : withKind(doc, step, k))} />
      </Field>
      {step.station ? <Field label={t("Station")}><Stations stations={stations} step={step} onPick={pickStation} /></Field> : null}
      {targets.length > 1 ? (
        <Field label={t("Ends after")}>
          <Seg<HubStepTarget> label={t("Ends after")} value={step.target} options={targets.map((g) => ({ value: g, label: tx("target", TARGET_LABEL[g]) }))} onPick={(g) => patch(withTarget(doc, step, g))} />
        </Field>
      ) : null}
      <Field label={step.target === "routes" && doc.sport === "bouldering" ? t("Problems") : tx("target", TARGET_LABEL[step.target])}><Amount doc={doc} step={step} onChange={patch} /></Field>
      {intensities.length > 1 && !isClimbing(doc.sport) && doc.sport !== "swim" ? (
        <Field label={t("Target")}>
          <span className="se-picks se-targets" role="radiogroup" aria-label={t("Target")}>
            {intensities.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={step.intensity.kind === k} onClick={() => patch({ intensity: defaultIntensity(k, doc) })}>{t(TARGET_WORDS[k] ?? INTENSITY_LABEL[k])}</button>
            ))}
          </span>
        </Field>
      ) : null}
      {isClimbing(doc.sport) && step.target !== "routes" ? <Field label=""><Hint>{t("A step that doesn’t count routes carries no grade, as in COROS.")}</Hint></Field> : null}
      {doc.sport === "swim" && step.kind !== "rest" && intensities.includes("stroke") ? <Stroke step={step} onChange={patch} />
        : isClimbing(doc.sport) && step.target === "routes" && step.intensity.kind === "none"
        ? <Grade doc={doc} step={step} onChange={patch} onGradeSystem={onGradeSystem} />
        : <Values doc={doc} step={step} numbers={numbers} onChange={patch} onGradeSystem={onGradeSystem} />}
      {doc.sport === "trailRun" && step.kind === "training" ? <Field label=""><Hint>{t("Effort pace evens out the hills: a climb at an easy effort reads as an easy pace.")}</Hint></Field> : null}
      {set ? (
        <>
          <Field label={t("Set")}>
            <Seg label={t("Set")} value="rest" onPick={() => {}}
              options={[{ value: "rest", label: t("Rest after each") }, { value: "leave", label: t("Leave every"), off: t("C-LINK can’t save COROS send-offs yet.") }]} />
          </Field>
          <Field label={t("Rounds")}>
            <Stepper label={t("Rounds")} value={set.rounds} min={2} max={99} unit="×" text={String} parse={(s) => parseNumber(s, 2, 99, 1)} step={1} onChange={(n) => set.onRounds(Math.min(99, Math.max(2, n)))} />
          </Field>
          {set.rest !== null ? (
            <Field label={t("Rest")}>
              <Stepper label={t("Rest")} value={set.rest} min={1} max={3600} text={formatClock} parse={(s) => { const v = parseClock(s); return v !== null && v >= 0 && v <= 3600 ? v : null; }} step={5} onChange={set.onRest} />
              <Picks values={[10, 15, 20, 30, 45]} current={set.rest} text={formatClock} onPick={set.onRest} />
            </Field>
          ) : null}
        </>
      ) : null}
      <Field label={t("Name on the watch")}>
        <input className="se-name" aria-label={t("Name on the watch")} value={step.name ?? ""} maxLength={40} placeholder={step.exercise?.name ?? kindWords(doc.sport, step.kind)} onChange={(e) => patch({ name: e.target.value || undefined })} />
      </Field>
    </div>
  );
}
