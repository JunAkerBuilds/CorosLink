"use client";
// Editing a Coach workout before it is added (Restructure canvas: CK3CreateEditDesk, section 12's desktop boards
// CKD12Step and CKD12Whole, section 17's CKD15SwimWhole and CKD15StrengthWhole): a step opened on the card as a form,
// and the whole workout in a sheet, its day, sport, pool and notes over the steps on the left and the chosen step's
// form on the right. The workout is the card's COROS one (`hub`), edited through the workout builder's own form of it
// (`docFromHub` / `docToHub`), so every choice is one Training Hub has.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { HubClimbSystem, HubExercise, HubWorkout, HubWorkoutStep } from "@/data/hub";
import {
  DESCRIPTION_MAX, docFromHub, docToHub, docTotals, intensityText, KIND_LABEL, listSteps, newRepeat, newStep, sportLabel, stepProblem, withGradeSystem,
  type AthleteNumbers, type BuilderDoc, type BuilderItem, type BuilderRepeat, type BuilderStep,
} from "@/lib/builder";
import { canAddLift, fitsSteps } from "@/lib/coach/limits";
import { stepHue } from "@/lib/coach/hues";
import { workoutBody } from "@/lib/coach/sportCard";
import type { LiftHistory } from "@/lib/coach/strengthCard";
import { addDays, shortWeekday } from "@/lib/calendar";
import { dayKey } from "@/lib/format";
import { t, tx } from "@/lib/i18n";
import { distanceIn, distanceUnit, height, swimIn, swimUnit, weightIn, weightUnit } from "@/lib/units";
import { formatClock } from "@/lib/workout";
import { restBetweenSets } from "@/server/hub/rules";
import { hueVar, Icon } from "./CardShell";
import { LiftForm, liftName } from "./LiftEditor";
import { kindWords, StepForm, type SwimSet } from "./StepEditor";
import { SPORT_ICONS, Strip } from "./WorkoutBodies";
import type { CoachHue } from "@/data/coach";

/** The card's workout in the builder's form, with ids that stay the same between draws. */
export function docOf(hub: HubWorkout): BuilderDoc {
  let n = 0;
  return docFromHub(hub, () => `s${n++}`);
}

/** The workout with its `index`-th step (counting a repeat's steps once each) replaced. */
export function withStep(doc: BuilderDoc, index: number, next: BuilderStep): BuilderDoc {
  let k = -1;
  const swap = (s: BuilderStep) => (++k === index ? next : s);
  return { ...doc, items: doc.items.map((item): BuilderItem => (item.type === "step" ? swap(item) : { ...item, steps: item.steps.map(swap) })) };
}

/** A step's name as the list shows it: its own, else its kind's in its sport's words. */
export const stepTitle = (s: BuilderStep, sport?: BuilderDoc["sport"]) => s.name || s.exercise?.name || (sport ? kindWords(sport, s.kind) : t(KIND_LABEL[s.kind]));

/** The hub workout with block `block`'s repeat count set. */
export function withRepeats(hub: HubWorkout, block: number, count: number): HubWorkout {
  return { ...hub, blocks: hub.blocks.map((b, i) => (i === block ? { ...b, repeats: Math.max(2, Math.min(99, count)) } : b)) };
}

/** Each block's steps by their place in the whole workout, rests marked (the card's swim sets and stations open by it). */
export const blockSteps = (hub: HubWorkout): { at: number; rest: boolean }[][] => {
  let at = 0;
  return hub.blocks.map((b) => b.steps.map((s) => ({ at: at++, rest: s.kind === "rest" })));
};

/** A swim step in a repeat as a set: the repeat's rounds and the timed rest after it (CK15Swim). */
export function swimSet(doc: BuilderDoc, index: number, apply: (next: BuilderDoc) => void): SwimSet | undefined {
  if (doc.sport !== "swim") return undefined;
  let k = -1;
  for (const item of doc.items) {
    if (item.type === "step") { k++; continue; }
    for (let j = 0; j < item.steps.length; j++) {
      if (++k !== index) continue;
      if (item.steps[j].kind === "rest") return undefined;
      const next = item.steps[j + 1];
      const rest = next?.kind === "rest" && next.target === "time" ? next : undefined;
      const change = (f: (r: BuilderRepeat) => BuilderRepeat) => apply({ ...doc, items: doc.items.map((x) => (x.id === item.id && x.type === "repeat" ? f(x) : x)) });
      return {
        rounds: item.count, rest: rest ? rest.seconds ?? 0 : null,
        onRounds: (count) => change((r) => ({ ...r, count })),
        onRest: (seconds) => change((r) => ({ ...r, steps: r.steps.map((s) => (s.id === rest?.id ? { ...s, seconds } : s)) })),
      };
    }
  }
  return undefined;
}

/** A step's colour: warm-up gold, cool-down blue, rest grey, work in the sport's colour. */
export const stepBar = (kind: BuilderStep["kind"], hue: CoachHue): string =>
  hueVar(stepHue(kind === "warmup" ? "warmup" : kind === "cooldown" ? "cooldown" : kind === "rest" ? "rest" : "work", hue));

/** How long a step is, in the list's words. */
function stepAmount(doc: BuilderDoc, s: BuilderStep): string {
  switch (s.target) {
    case "distance": return doc.sport === "swim" ? `${Math.round(swimIn(s.meters ?? 0))} ${swimUnit()}` : `${distanceIn(s.meters ?? 0).toFixed(2)} ${distanceUnit()}`;
    case "time": return formatClock(s.seconds ?? 0);
    case "reps": return t("{n} reps", { n: s.count ?? 0 });
    case "routes": return tx("climbing", "{n} routes", { n: s.count ?? 0 });
    case "load": return t("Load {n}", { n: s.load ?? 0 });
    case "hrRecovery": return t("Until {n} bpm", { n: s.bpm ?? 0 });
    case "elevationGain": return `+${height(s.meters ?? 0)}`;
    default: return t("Lap button");
  }
}

const GRIP = "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01";
const X = "M18 6 6 18M6 6l12 12", PLUS = "M12 5v14M5 12h14", CHEV = "M6 9l6 6 6-6", CAL = "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", CHECK = "M20 6 9 17l-5-5";
const REPEAT = "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5";

/** Escape closes the sheet. */
function useEscape(onClose: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
}

/** A chip that opens a short menu under it. */
function MenuChip({ label, icon, children, ink }: { label: ReactNode; icon: string; ink?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useLayoutEffect(() => {
    const node = menu.current, button = trigger.current;
    if (!open || !node || !button) return;
    const fit = () => {
      const bounds = button.closest(".ws-left")?.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      const above = rect.top - (bounds?.top ?? 0) - 8;
      const below = (bounds?.bottom ?? window.innerHeight) - rect.bottom - 8;
      const up = below < Math.min(node.scrollHeight, 300) && above > below;
      node.style.top = up ? "auto" : "calc(100% + 6px)";
      node.style.bottom = up ? "calc(100% + 6px)" : "auto";
      node.style.maxHeight = Math.max(40, Math.min(300, up ? above : below)) + "px";
      node.style.left = Math.min(0, (bounds?.right ?? window.innerWidth) - node.offsetWidth - rect.left - 8) + "px";
    };
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !node.contains(e.target) && !button.contains(e.target)) setOpen(false);
    };
    fit();
    (node.querySelector<HTMLElement>('[aria-checked="true"]') ?? node.querySelector("button"))?.focus({ preventScroll: true });
    window.addEventListener("resize", fit);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("resize", fit);
      document.removeEventListener("pointerdown", outside);
      if (node.contains(document.activeElement)) button.focus();
    };
  }, [open]);
  return (
    <span className="ws-chipw">
      <button ref={trigger} type="button" className="ws-chip" aria-expanded={open} style={ink ? { color: ink } : undefined} onClick={() => setOpen((v) => !v)}>
        <Icon d={icon} size={14} width={2.2} />{label}<Icon d={CHEV} size={12} width={2.6} />
      </button>
      {open ? <div ref={menu} className="ws-menu" role="menu" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>{children(close)}</div> : null}
    </span>
  );
}

/** The next fourteen days from today (or around a day further out), to move the workout to. */
function DayMenu({ date, onPick }: { date: string; onPick: (day: string) => void }) {
  const [today] = useState(() => dayKey(new Date()));
  const start = date > addDays(today, 13) ? addDays(date, -6) : today;
  return (
    <MenuChip label={`${shortWeekday(date)} ${Number(date.slice(8))}`} icon={CAL}>
      {(close) => Array.from({ length: 14 }, (_, i) => addDays(start, i)).map((d) => (
        <button key={d} type="button" role="menuitemradio" aria-checked={d === date} className="ws-mi" onClick={() => { onPick(d); close(); }}>
          {shortWeekday(d)} {Number(d.slice(8))}{d === date ? <Icon d={CHECK} size={13} width={2.6} /> : null}
        </button>
      ))}
    </MenuChip>
  );
}

/** COROS's own pool lengths, and any other. */
const POOLS: readonly { metres: number; label: string }[] = [
  { metres: 25, label: "25 m" }, { metres: 50, label: "50 m" }, { metres: 22.86, label: "25 yd" }, { metres: 33.33, label: "33⅓ m" }, { metres: 30.48, label: "33⅓ yd" },
];
const poolLabel = (m: number) => POOLS.find((p) => Math.abs(p.metres - m) < 0.05)?.label ?? `${+m.toFixed(2)} m`;

function PoolMenu({ metres, onPick }: { metres: number; onPick: (m: number) => void }) {
  const [other, setOther] = useState<string | null>(null);
  return (
    <MenuChip label={t("{pool} pool", { pool: poolLabel(metres) })} icon={SPORT_ICONS.swim}>
      {(close) => (
        <>
          {POOLS.map((p) => (
            <button key={p.label} type="button" role="menuitemradio" aria-checked={Math.abs(p.metres - metres) < 0.05} className="ws-mi" onClick={() => { onPick(p.metres); close(); }}>
              {p.label}{Math.abs(p.metres - metres) < 0.05 ? <Icon d={CHECK} size={13} width={2.6} /> : null}
            </button>
          ))}
          {other === null ? <button type="button" className="ws-mi" onClick={() => setOther("")}>{t("Other length…")}</button> : (
            <form className="ws-mi ws-other" onSubmit={(e) => { e.preventDefault(); const v = Number(other.replace(",", ".")); if (v >= 10 && v <= 100) { onPick(v); close(); } }}>
              <input autoFocus aria-label={t("Pool length in metres")} inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value)} /><small>m</small>
            </form>
          )}
        </>
      )}
    </MenuChip>
  );
}

/** The sheet's frame: Cancel, Edit workout, Done over the two columns. */
function Sheet({ onClose, onDone, left, right, problem }: { onClose: () => void; onDone: () => void; left: ReactNode; right: ReactNode; problem?: string | null }) {
  useEscape(onClose);
  const sheet = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const prior = document.activeElement;
    const node = sheet.current;
    if (!node) return;
    node.querySelector<HTMLInputElement>(".ws-name")?.focus();
    const contain = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>("button, input, select, textarea, [tabindex]")].filter((el) => el.tabIndex >= 0 && !el.matches(":disabled") && el.getClientRects().length);
      const first = items[0], last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    node.addEventListener("keydown", contain);
    return () => { node.removeEventListener("keydown", contain); if (prior instanceof HTMLElement) prior.focus(); };
  }, []);
  return createPortal(
    <div className="ws-scrim" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={sheet} role="dialog" aria-modal="true" aria-label={t("Edit workout")} className="ws-sheet">
        <header className="ws-top">
          <button type="button" className="ws-quiet" onClick={onClose}>{t("Cancel")}</button>
          <b>{t("Edit workout")}</b>
          <button type="button" className="ws-quiet ws-done" disabled={!!problem} title={problem ?? undefined} onClick={onDone}>{t("Done")}</button>
        </header>
        <div className="ws-main"><div className="ws-left">{left}</div><div className="ws-right">{problem ? <p role="status" className="se-hint">{problem}</p> : null}{right}</div></div>
      </div>
    </div>,
    document.body,
  );
}

/** One row of the sheet's list: its colour, name, what it asks for, how long; it opens on the right. */
function Row({ bar, title, sub, value, chosen, onPick, onRemove }: { bar: string; title: string; sub: string; value: string; chosen: boolean; onPick: () => void; onRemove?: () => void }) {
  return (
    <div className="ws-row" data-chosen={chosen || undefined}>
      <span aria-hidden="true" className="ws-grip"><Icon d={GRIP} size={14} width={2.6} /></span>
      <i aria-hidden="true" className="ws-bar" style={{ background: bar }} />
      <button type="button" className="ws-pick" aria-pressed={chosen} onClick={onPick}><b>{title}</b>{sub ? <small>{sub}</small> : null}</button>
      <span className="ws-v num">{value}</span>
      {onRemove ? <button type="button" className="ws-x" aria-label={t("Remove {step}", { step: title })} onClick={onRemove}><Icon d={X} size={13} width={2.4} /></button> : <span />}
    </div>
  );
}

/** Notes: the workout's description, up to COROS's 300 characters. */
function Notes({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <textarea className="ws-notes" aria-label={t("Notes")} placeholder={t("Notes for the watch")} maxLength={DESCRIPTION_MAX} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** The whole workout in a sheet over the page. Nothing changes on the card until Done. */
export function WorkoutSheet({ hub, hue, date, numbers, stations, onClose, onSave }: {
  hub: HubWorkout; hue: CoachHue; date: string; numbers?: AthleteNumbers | null; stations?: readonly HubExercise[] | null;
  onClose: () => void; onSave: (hub: HubWorkout, date: string) => void;
}) {
  const [doc, setDoc] = useState(() => docOf(hub));
  const [day, setDay] = useState(date);
  const [chosen, setChosen] = useState<string | null>(null);
  const [notes, setNotes] = useState(!!hub.description);
  const [ids] = useState(() => { let n = 1000; return () => `n${n++}`; });
  const steps = listSteps(doc.items);
  const at = Math.max(0, steps.findIndex((s) => s.id === chosen));
  const step = steps[at];
  const totals = docTotals(doc, null);
  const body = workoutBody(docToHub(doc, numbers), {});
  const pool = doc.poolLength ?? 25;
  const remove = (id: string) => setDoc((d) => ({ ...d, items: d.items.flatMap((item): BuilderItem[] => (item.type === "step" ? (item.id === id ? [] : [item]) : item.steps.some((s) => s.id === id) ? (item.steps.length > 1 ? [{ ...item, steps: item.steps.filter((s) => s.id !== id) }] : []) : [item])) }));
  const add = (item: BuilderItem) => {
    if (!fitsSteps(steps.length, item.type === "step" ? 1 : item.steps.length)) return;
    setDoc((d) => {
      const items = [...d.items];
      const cool = items.findIndex((x) => x.type === "step" && x.kind === "cooldown");
      items.splice(cool >= 0 ? cool : items.length, 0, item);
      return { ...d, items };
    });
    setChosen(item.type === "step" ? item.id : item.steps[0]?.id ?? null);
  };
  let k = -1;
  const row = (s: BuilderStep) => {
    const i = ++k;
    const sub = s.intensity.kind === "none" ? "" : intensityText(s.intensity);
    return <Row key={s.id} bar={stepBar(s.kind, hue)} title={stepTitle(s, doc.sport)} sub={sub} value={stepAmount(doc, s)} chosen={i === at} onPick={() => setChosen(s.id)} onRemove={steps.length > 1 ? () => remove(s.id) : undefined} />;
  };
  const left = (
    <>
      <input className="ws-name" aria-label={t("Workout name")} value={doc.name} maxLength={60} onChange={(e) => setDoc((d) => ({ ...d, name: e.target.value }))} />
      <div className="ws-chips">
        <DayMenu date={day} onPick={setDay} />
        <span className="ws-chip ws-sport" style={{ color: `var(--h-${hue}-ink)` }}><Icon d={SPORT_ICONS[doc.sport]} size={14} width={2.2} />{sportLabel(doc.sport)}</span>
        {doc.sport === "swim" ? <PoolMenu metres={pool} onPick={(poolLength) => setDoc((d) => ({ ...d, poolLength }))} /> : null}
        {notes ? null : <button type="button" className="ws-chip" onClick={() => setNotes(true)}><Icon d={PLUS} size={13} width={2.6} />{t("Notes")}</button>}
      </div>
      {notes ? <Notes value={doc.description} onChange={(description) => setDoc((d) => ({ ...d, description }))} /> : null}
      <div className="ws-totals">
        {totals.meters > 0 ? (doc.sport === "swim"
          ? <span><b className="num">{Math.round(swimIn(totals.meters)).toLocaleString()}</b><small>{swimUnit()}</small></span>
          : <span><b className="num">{distanceIn(totals.meters).toFixed(2)}</b><small>{distanceUnit()}</small></span>) : null}
        {doc.sport === "swim" && totals.meters > 0 && Number.isInteger(Math.round((totals.meters / pool) * 100) / 100)
          ? <span><b className="num">{Math.round(totals.meters / pool)}</b><small>{t("lengths")}</small></span> : null}
        {totals.seconds ? <span><b className="num">{formatClock(totals.seconds)}</b><small>{totals.secondsEstimated ? t("about") : ""}</small></span> : null}
      </div>
      {body.kind === "intervals" ? <Strip body={body} hue={hue} /> : null}
      <div className="ws-list">
        {doc.items.map((item) => (item.type === "step" ? row(item) : (
          <div key={item.id} className="ws-rep" style={{ borderColor: `color-mix(in srgb, ${hueVar(hue)} 30%, transparent)` }}>
            <div className="ws-rep-h">
              <span><Icon d={GRIP} size={14} width={2.6} />{t("Repeat")}</span>
              <span className="se-step">
                <button type="button" aria-label={t("Fewer repeats")} onClick={() => setDoc((d) => ({ ...d, items: d.items.map((x) => (x.id === item.id && x.type === "repeat" ? { ...x, count: Math.max(2, x.count - 1) } : x)) }))}><Icon d="M5 12h14" size={13} width={2.6} /></button>
                <input aria-label={t("Repeats")} value={item.count} readOnly />
                <small>×</small>
                <button type="button" aria-label={t("More repeats")} onClick={() => setDoc((d) => ({ ...d, items: d.items.map((x) => (x.id === item.id && x.type === "repeat" ? { ...x, count: Math.min(99, x.count + 1) } : x)) }))}><Icon d={PLUS} size={13} width={2.6} /></button>
              </span>
            </div>
            {item.steps.map(row)}
          </div>
        )))}
      </div>
      <div className="ws-add">
        <button type="button" disabled={!fitsSteps(steps.length)} onClick={() => add(newStep(ids(), "training", doc))}><Icon d={PLUS} size={14} width={2.4} />{t("Add step")}</button>
        <button type="button" disabled={!fitsSteps(steps.length, 2)} onClick={() => add(newRepeat([ids(), ids(), ids()], doc))}><Icon d={REPEAT} size={14} width={2.2} />{t("Add repeat")}</button>
      </div>
      {doc.sport === "swim" ? <p className="ws-foot">{t("Distances count in lengths of your pool.")}</p> : null}
    </>
  );
  const right = step ? (
    <StepForm key={step.id} doc={doc} step={step} title={stepTitle(step, doc.sport)} bar={stepBar(step.kind, hue)} numbers={numbers} stations={stations}
      set={swimSet(doc, at, setDoc)} onGradeSystem={(system: HubClimbSystem) => setDoc((d) => withGradeSystem(d, system))}
      onChange={(next) => setDoc((d) => withStep(d, at, next))} />
  ) : null;
  const problem = steps.map((s) => stepProblem(doc, s)).find(Boolean);
  return <Sheet onClose={onClose} onDone={() => onSave(docToHub(doc, numbers), day)} left={left} right={right} problem={problem} />;
}

/* ───────────── Strength: the pencil's sheet (CKD15StrengthWhole) ───────────── */

/** A gym workout's every step in order, with its place in its block. */
const allSteps = (w: HubWorkout) => w.blocks.flatMap((b, block) => b.steps.map((s, at) => ({ s, block, at })));

/** "4 × 6 · 85 kg": a lift's sets, what each is and its load. */
function liftSub(s: HubWorkoutStep): string {
  const each = s.target === "reps" ? String(s.count ?? 0) : s.target === "time" ? formatClock(s.seconds ?? 0) : t("lap");
  const load = s.intensity.kind === "weight" && s.intensity.low !== undefined ? `${Math.round(weightIn(s.intensity.low) * 10) / 10} ${weightUnit()}` : t("bodyweight");
  return `${s.sets ?? 1} × ${each} · ${load}`;
}

/** The gym workout in a sheet: warm-ups, lifts and cool-downs on the left, the chosen one's form on the right. */
export function StrengthSheet({ hub, date, catalog, history, onClose, onSave }: {
  hub: HubWorkout; date: string; catalog: readonly HubExercise[] | null; history?: LiftHistory | null;
  onClose: () => void; onSave: (hub: HubWorkout, date: string) => void;
}) {
  const [w, setW] = useState(hub);
  // Keys are editor-only. Never invent a COROS step id when making a new lift.
  const [keys, setKeys] = useState(() => allSteps(hub).map((_, i) => `row${i}`));
  const [day, setDay] = useState(date);
  const [chosen, setChosen] = useState(() => Math.max(0, allSteps(hub).findIndex((x) => x.s.kind === "training")));
  const [notes, setNotes] = useState(!!hub.description);
  const [adding, setAdding] = useState<string | null>(null);
  const list = allSteps(w);
  const at = Math.min(chosen, list.length - 1);
  const pick = list[at];
  const body = workoutBody(w, { lifts: history });
  const replace = (i: number, next: HubWorkoutStep) => { const x = list[i]; setW((v) => ({ ...v, blocks: v.blocks.map((b, bi) => (bi === x.block ? { ...b, steps: b.steps.map((s, si) => (si === x.at ? next : s)) } : b)) })); };
  const remove = (i: number) => {
    const x = list[i];
    setW((v) => ({ ...v, blocks: v.blocks.flatMap((b, bi) => (bi !== x.block ? [b] : b.steps.length > 1 ? [{ ...b, steps: b.steps.filter((_, si) => si !== x.at) }] : [])) }));
    setKeys((rows) => rows.filter((_, index) => index !== i));
    setChosen(i < at ? at - 1 : Math.min(at, list.length - 2));
  };
  /** A new step after the lifts and before the cool-down, or a warm-up first. */
  const insert = (step: HubWorkoutStep) => {
    if (!fitsSteps(list.length)) return;
    const blocks = [...w.blocks];
    const cool = blocks.findIndex((b) => b.steps.every((s) => s.kind === "cooldown"));
    const where = step.kind === "warmup" ? 0 : step.kind === "cooldown" || cool < 0 ? blocks.length : cool;
    const index = blocks.slice(0, where).reduce((sum, b) => sum + b.steps.length, 0);
    blocks.splice(where, 0, { repeats: null, steps: [step] });
    setW({ ...w, blocks });
    setKeys([...keys.slice(0, index), crypto.randomUUID(), ...keys.slice(index)]);
    setChosen(index);
  };
  const addExercise = () => {
    const words = adding?.trim();
    if (words) {
      const found = catalog?.find((e) => e.name.toLowerCase() === words.toLowerCase());
      insert({ kind: "training", target: "reps", count: 10, sets: 3, restSeconds: 90, intensity: { kind: "none" }, ...(found ? { exercise: found } : { name: words }) });
    }
    setAdding(null);
  };
  // The doc form of the workout, for a warm-up, rest or cool-down's own form.
  const doc = docOf(w);
  const left = (
    <>
      <input className="ws-name" aria-label={t("Workout name")} value={w.name} maxLength={60} onChange={(e) => setW((v) => ({ ...v, name: e.target.value }))} />
      <div className="ws-chips">
        <DayMenu date={day} onPick={setDay} />
        <span className="ws-chip ws-sport" style={{ color: "var(--h-pink-ink)" }}><Icon d={SPORT_ICONS.strength} size={14} width={2.2} />{sportLabel("strength")}</span>
        {notes ? null : <button type="button" className="ws-chip" onClick={() => setNotes(true)}><Icon d={PLUS} size={13} width={2.6} />{t("Notes")}</button>}
      </div>
      {notes ? <Notes value={w.description} onChange={(description) => setW((v) => ({ ...v, description }))} /> : null}
      {body.line ? <div className="ws-line">{body.line}</div> : null}
      <div className="ws-list">
        {list.map((x, i) => (x.s.kind === "training"
          ? <Row key={keys[i]} bar="var(--h-pink)" title={liftName(x.s)} sub={liftSub(x.s)} value={restBetweenSets(x.s, "strength") ? formatClock(restBetweenSets(x.s, "strength")) : t("No rest")} chosen={i === at} onPick={() => setChosen(i)} onRemove={list.length > 1 ? () => remove(i) : undefined} />
          : <Row key={keys[i]} bar={stepBar(x.s.kind, "pink")} title={x.s.name || kindWords("strength", x.s.kind)} sub={kindWords("strength", x.s.kind)} value={x.s.target === "time" ? formatClock(x.s.seconds ?? 0) : t("Lap button")} chosen={i === at} onPick={() => setChosen(i)} onRemove={list.length > 1 ? () => remove(i) : undefined} />))}
      </div>
      {adding !== null ? (
        <form className="le-add" onSubmit={(e) => { e.preventDefault(); addExercise(); }}>
          <label><input autoFocus maxLength={120} list="ss-catalog" aria-label={t("Add an exercise")} placeholder={catalog ? t("Add an exercise from COROS…") : t("Add an exercise…")} value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setAdding(null); } }} /></label>
          {catalog ? <datalist id="ss-catalog">{catalog.slice(0, 400).map((e) => <option key={e.id} value={e.name} />)}</datalist> : null}
          <button type="submit" className="btn btn-glass co-sm" disabled={!adding.trim() || !fitsSteps(list.length)}><Icon d={PLUS} size={14} width={2.4} />{t("Add")}</button>
        </form>
      ) : (
        <div className="ws-add">
          <button type="button" disabled={!fitsSteps(list.length)} onClick={() => setAdding("")}><Icon d={PLUS} size={14} width={2.4} />{t("Add exercise")}</button>
          <MenuChip label={t("Add step")} icon={PLUS}>
            {(close) => (["warmup", "rest", "cooldown"] as const).map((kind) => (
              <button key={kind} type="button" className="ws-mi" disabled={!fitsSteps(list.length)} onClick={() => { insert(kind === "rest" ? { kind, target: "time", seconds: 90, intensity: { kind: "none" } } : { kind, target: "time", seconds: 300, intensity: { kind: "none" } }); close(); }}>
                {kindWords("strength", kind)}
              </button>
            ))}
          </MenuChip>
        </div>
      )}
      <p className="ws-foot">{t("Add step adds a warm-up, a rest or a cool-down.")}</p>
    </>
  );
  const docStep = pick && pick.s.kind !== "training" ? listSteps(doc.items)[at] : null;
  const right = !pick ? null : pick.s.kind === "training"
    ? <LiftForm key={keys[at]} step={pick.s} catalog={catalog} history={history} onChange={(next) => replace(at, next)} />
    : docStep ? <StepForm key={keys[at]} doc={doc} step={docStep} title={docStep.name || kindWords("strength", docStep.kind)} bar={stepBar(docStep.kind, "pink")} onChange={(next) => replace(at, docToHub(withStep(doc, at, next)).blocks.flatMap((b) => b.steps)[at])} /> : null;
  return <Sheet onClose={onClose} onDone={() => onSave(w, day)} left={left} right={right} />;
}

/* ───────────── Lifts (the strength half of CK3CreateEditDesk) ───────────── */

/** A gym workout's lifts as the card lists them: the steps between the leading warm-ups and the closing cool-downs. */
export function liftSteps(hub: HubWorkout): { s: HubWorkoutStep; block: number; at: number }[] {
  const all = hub.blocks.flatMap((b, block) => b.steps.map((s, at) => ({ s, block, at })));
  let first = 0, last = all.length;
  while (first < last && all[first].s.kind === "warmup") first++;
  while (last > first && all[last - 1].s.kind === "cooldown") last--;
  return all.slice(first, last);
}

/** The workout with lift `i` changed. */
export function withLiftStep(hub: HubWorkout, i: number, next: HubWorkoutStep): HubWorkout {
  const at = liftSteps(hub)[i];
  if (!at) return hub;
  return { ...hub, blocks: hub.blocks.map((b, bi) => (bi === at.block ? { ...b, steps: b.steps.map((s, si) => (si === at.at ? next : s)) } : b)) };
}

/** The workout without lift `i` (its block goes when it was the block's only step). */
export function withoutLift(hub: HubWorkout, i: number): HubWorkout {
  const at = liftSteps(hub)[i];
  if (!at) return hub;
  return { ...hub, blocks: hub.blocks.flatMap((b, bi) => (bi !== at.block ? [b] : b.steps.length > 1 ? [{ ...b, steps: b.steps.filter((_, si) => si !== at.at) }] : [])) };
}

/** The workout with a new lift after the last one, before the cool-down. */
export function withNewLift(hub: HubWorkout, step: HubWorkoutStep): HubWorkout {
  if (!canAddLift(hub)) return hub;
  const lifts = liftSteps(hub), last = lifts[lifts.length - 1];
  const where = last ? last.block + 1 : hub.blocks.findIndex((b) => b.steps.every((s) => s.kind === "cooldown"));
  const blocks = [...hub.blocks];
  blocks.splice(where < 0 ? blocks.length : where, 0, { repeats: null, steps: [step] });
  return { ...hub, blocks };
}

/** A new lift: three sets of ten, a minute and a half between, no weight yet. */
export function newLift(name: string, exercise?: HubExercise): HubWorkoutStep {
  return { kind: "training", target: "reps", count: 10, sets: 3, restSeconds: 90, intensity: { kind: "none" }, ...(exercise ? { exercise } : { name }) };
}
