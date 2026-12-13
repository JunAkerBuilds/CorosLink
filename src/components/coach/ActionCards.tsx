"use client";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, Field, LinkButton } from "@/components/ui";
import { useNotWired } from "@/components/shell/useNotWired";
import { addCoachWorkout, answerQuestion, editCoachWorkout, editorAthlete, holdCoachNote, isNoteComing, noteSnapshot, onNoteMoved, plannedOn, resetCoachWorkout, retryCoachNote, setCoachWorkoutDay, type EditorAthlete, declineCoachWorkout, removeCoachWorkoutFromLibrary, saveCoachWorkoutToLibrary, applyPlanChange, forgetFact, keepPlan, removeCoachBrief, saveCoachBrief, undoCoachWorkout, undoPlanChange, type BriefCard, type FailedCard, type NoteLine, type PlanCard, type PlanSession, type QuestionCard, type WorkingCard, type WorkoutCard } from "@/data/coach";
import { answerTime, weekShares } from "@/lib/coach";
import { CardShell, CoachNote, hueVar, Icon, ICONS, inkVar, NeedsYou, Outcome, tint, TICK, UNDO } from "./CardShell";
import { canAddLift } from "@/lib/coach/limits";
import { SPORT_HUE } from "@/lib/coach/hues";
import { addDays, shortWeekday } from "@/lib/calendar";
import { dayKey } from "@/lib/format";
import type { CardStat, CoachHue } from "@/data/coach";
import { useThread } from "./thread";
import { SPORT_ICONS, SportBody, type BodyEdit } from "./WorkoutBodies";
import { StepForm } from "./StepEditor";
import { blockSteps, docOf, liftSteps, stepBar, stepTitle, StrengthSheet, swimSet, withLiftStep, withNewLift, withoutLift, withRepeats, withStep, WorkoutSheet } from "./WorkoutEditing";
import type { LiftEdit } from "./LiftEditor";
import { docToHub, listSteps, stepProblem, withGradeSystem, type BuilderDoc } from "@/lib/builder";
import { hubExercises, useHubSession, type HubExercise, type HubWorkout } from "@/data/hub";
import { t, tx } from "@/lib/i18n";
import { tr } from "@/lib/i18n/react";

/* ───────────── Plan change ───────────── */

const SWAP = "M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4";

function Session({ s, was }: { s: PlanSession; was?: boolean }) {
  return (
    <span className="cc-session" data-was={was || undefined} data-changed={s.changed || undefined}>
      {s.hue === "none" ? null : <i aria-hidden="true" style={{ background: hueVar(s.hue) }} />}
      <span>{s.name}</span>
    </span>
  );
}

/** Anything that moves, swaps or removes calendar workouts waits for an OK (board CK3PlansDesk, "Move a workout"). */
export function PlanChange({ card }: { card: PlanCard }) {
  const thread = useThread();
  const { notes, run, clear } = useNotWired();
  const [busy, setBusy] = useState(false);
  const kept = !!card.kept, applied = card.applied;
  const shares = weekShares(card.week);
  const w = card.week;
  const waiting = !kept && !applied;
  const act = (action: () => Promise<unknown>) => { setBusy(true); run("apply", action, undefined, () => setBusy(false)); };
  const changes = !applied ? ""
    : card.ops && applied.steps < card.ops.length ? t("{n} of {total} changes on your calendar", { n: applied.steps, total: card.ops.length })
    : applied.steps === 1 ? t("1 change on your calendar") : t("{n} changes on your calendar", { n: applied.steps });
  return (
    <CardShell id={card.id} hue={waiting ? "gold" : "mint"} icon={SWAP} foldable={false} label={t("Plan change")} busy={busy} wait={waiting}
      eyebrow={applied ? t("Calendar · applied") : kept ? t("Calendar · not applied") : t("Calendar · needs your OK")} title={card.title}
      chips={waiting ? <NeedsYou /> : null}
      footer={
        <footer className="cc-foot">
          {applied ? (
            <Outcome kind="done" title={t("Applied")} detail={changes}>
              <LinkButton href="/calendar" className="co-sm">{t("Open calendar")}</LinkButton>
              <Button className="co-sm" disabled={busy} onClick={() => act(() => undoPlanChange(thread.conversationId, card))}><Icon d={UNDO} size={15} width={2.3} />{t("Undo")}</Button>
            </Outcome>
          ) : kept ? (
            <Outcome kind="none" title={t("Kept as it was")} detail={t("Nothing changed on your calendar")}>
              <Button className="co-sm" onClick={() => act(() => keepPlan(thread.conversationId, card, false))}>{t("Review again")}</Button>
            </Outcome>
          ) : (
            <div className="cc-actions">
              <Button className="co-sm" disabled={busy} onClick={() => { clear("apply"); act(() => keepPlan(thread.conversationId, card, true)); }}>{t("Keep as is")}</Button>
              <Button variant="primary" className="co-sm" disabled={busy} onClick={() => act(() => applyPlanChange(thread.conversationId, card))}>{busy ? t("Applying") : t("Apply changes")}</Button>
            </div>
          )}
          {notes.apply && !kept ? (
            <Outcome kind="failed" title={applied ? t("Not finished") : t("Didn’t move")} detail={notes.apply}>
              {applied ? null : <Button className="co-sm" disabled={busy} onClick={() => act(() => applyPlanChange(thread.conversationId, card))}>{t("Try again")}</Button>}
            </Outcome>
          ) : null}
        </footer>
      }>
      <div className="cc-body">
        <div className="scroll-x">
          <div className="cc-ptable" role="table" aria-label={t("Proposed plan change")}>
            <div className="cc-prow" data-head role="row">
              <span role="columnheader">{tx("date", "Day")}</span><span role="columnheader">{t("Now")}</span><span role="columnheader">{t("Proposed")}</span><span role="columnheader">{t("Load")}</span>
            </div>
            {card.rows.map((r) => (
              <div key={r.day} className="cc-prow" role="row">
                <span role="cell" className="cc-pday">{r.day}</span>
                <div role="cell">{r.now.map((s, i) => <Session key={i} s={s} was={r.proposed.some((p) => p.changed)} />)}</div>
                <div role="cell">{r.proposed.map((s, i) => <Session key={i} s={s} />)}</div>
                <span role="cell" className="cc-pload">
                  {r.loadNow || r.loadNext ? <><span>{r.loadNow}</span><Icon d="M5 12h14M13 6l6 6-6 6" size={13} width={2.6} /><b className="num" style={{ color: inkVar("pink") }}>{r.loadNext}</b></> : <span aria-label={t("Load not known")}>—</span>}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="cc-week">
          <div>
            <span>{w.label}</span>
            <span>{w.after !== w.before ? <s>{w.before}</s> : null} {tr("{after} planned · {done} done", { after: <strong className="num">{w.after}</strong>, done: w.done })}</span>
          </div>
          <div role="img" className="cc-track" data-tall
            aria-label={(w.after <= w.before ? t("Week load: {done} done, {left} still planned after the change, {by} less than before", { done: w.done, left: Math.max(0, w.after - w.done), by: Math.abs(w.before - w.after) })
              : t("Week load: {done} done, {left} still planned after the change, {by} more than before", { done: w.done, left: Math.max(0, w.after - w.done), by: Math.abs(w.before - w.after) }))}>
            <span style={{ width: `${(shares.planned * 100).toFixed(1)}%`, background: "color-mix(in srgb, var(--h-pink) 42%, transparent)" }} />
            <span className="cl-bar" style={{ width: `${(shares.done * 100).toFixed(1)}%`, background: "var(--h-pink)" }} />
          </div>
        </div>
        {card.note ? <CoachNote>{card.note}</CoachNote> : null}
      </div>
    </CardShell>
  );
}

/* ───────────── Workout ───────────── */

const LIBRARY = "m16 6 4 14M12 6v14M8 8v12M4 4v16";
const PENCIL = "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4";

/** The card's figures as one line: "10.47 km · about 58:32 · load 115". */
function summaryLine(stats: readonly CardStat[]): ReactNode {
  // Distance first (it has a unit), then time, then the rest: "10.47 km · about 58:32 · load 115".
  const rank = (s: CardStat) => (s.unit ? 0 : s.value.includes(":") ? 1 : 2);
  const parts = [...stats].sort((a, b) => rank(a) - rank(b)).map((s, i) => {
    const v = <b className="num">{s.value}</b>;
    switch (s.label) {
      case t("Time, about"): return <span key={i}>{tr("about {time}", { time: v })}</span>;
      case t("Load, about"): return <span key={i}>{tr("load {n}", { n: <b className="num" style={{ color: inkVar("pink") }}>{s.value}</b> })}</span>;
      case t("Sets"): return <span key={i}>{tr("{n} sets", { n: v })}</span>;
      case t("Stations"): return <span key={i}>{tr("{n} stations", { n: v })}</span>;
      case t("Running"): return <span key={i}>{tr("{n} running", { n: <>{v} {s.unit}</> })}</span>;
      case tx("climbing", "Routes"): return <span key={i}>{tr("{n} routes", { n: v })}</span>;
      case t("Exercises"): return <span key={i}>{tr("{n} exercises", { n: v })}</span>;
      // Distance and times say what they are by their unit or their colon; anything else keeps its own word.
      default: return <span key={i}>{v}{s.unit ? ` ${s.unit}` : s.value.includes(":") ? "" : ` ${s.label.toLowerCase()}`}</span>;
    }
  });
  return parts.flatMap((p, i) => (i ? [<span key={`d${i}`} aria-hidden="true"> · </span>, p] : [p]));
}

/** The day pill's picker: the next seven days (from today; around the card's day when it is further out), what is
 *  planned on each, Coach's own day marked Best (board CK3CreateStatesDesk, "Pick a day"). */
function DayPicker({ card, onPick }: { card: WorkoutCard; onPick: (day: string) => void }) {
  const [today] = useState(() => dayKey(new Date()));
  const start = card.date > addDays(today, 6) ? addDays(card.date, -3) : today;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const [planned, setPlanned] = useState<Record<string, string[]> | null>(null);
  const first = days[0], last = days[6];
  useEffect(() => {
    let on = true;
    plannedOn(first, last).then((p) => { if (on) setPlanned(p); }, () => { if (on) setPlanned({}); });
    return () => { on = false; };
  }, [first, last]);
  const best = card.coachDate ?? card.date;
  return (
    <div className="cw-pick" role="group" aria-label={t("Pick a day")}>
      <div className="cw-pick-h"><b>{t("Pick a day")}</b><span>{t("What’s already planned")}</span></div>
      <div className="cw-days">
        {days.map((d) => {
          const names = planned?.[d] ?? [];
          const word = d === best ? t("Best") : names.length ? names[0] : planned ? t("Free") : "";
          return (
            <button key={d} type="button" className="cw-dayb" aria-pressed={d === card.date} data-best={d === best || undefined} title={names.join(", ") || undefined} onClick={() => onPick(d)}>
              <small>{shortWeekday(d)}</small><b className="num">{Number(d.slice(8))}</b><small>{word}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Coach's note on the card (board CKD18Note): Coach's own; while Coach looks at the athlete's change, "Looking at
 *  your change…"; then its note on their version; or, when it couldn't, that and Try again. Never the old note. */
function WorkoutNote({ card, conversationId }: { card: WorkoutCard; conversationId: string }) {
  useSyncExternalStore(onNoteMoved, noteSnapshot, noteSnapshot);
  const coming = isNoteComing(card.id);
  // A note still owed from before the app was closed is asked for again.
  useEffect(() => {
    if (card.noteState !== "owed" || card.added || card.declined) return;
    const later = setTimeout(() => { if (!isNoteComing(card.id)) void retryCoachNote(conversationId, card).catch(() => {}); }, 300);
    return () => clearTimeout(later);
  }, [card, conversationId]);
  if (card.added || card.declined) return card.note ? <CoachNote live>{card.note}</CoachNote> : null;
  if (card.noteState === "failed" && !coming) {
    return (
      <CoachNote live action={<button type="button" className="cc-ai-try" onClick={() => void retryCoachNote(conversationId, card).catch(() => {})}>{t("Try again")}</button>}>
        {t("Coach couldn’t look at your change.")}
      </CoachNote>
    );
  }
  if (card.noteState || coming) return <CoachNote live><span className="cc-shim">{t("Looking at your change…")}</span></CoachNote>;
  return card.note ? <CoachNote live>{card.note}</CoachNote> : null;
}

/** A suggested session, ready for the calendar or the builder (board CK3CreateDesk, states CK3CreateStatesDesk). */
export function Workout({ card }: { card: WorkoutCard }) {
  const thread = useThread();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [sheet, setSheet] = useState(false);
  const [draft, setDraft] = useState<BuilderDoc | null>(null);
  const [picking, setPicking] = useState(false);
  const [liftOpen, setLiftOpen] = useState<number | null>(null);
  const [catalog, setCatalog] = useState<HubExercise[] | null>(null);
  const [stations, setStations] = useState<HubExercise[] | null>(null);
  const [athlete, setAthlete] = useState<EditorAthlete | null>(null);
  const { notes, run } = useNotWired();
  const added = card.added;
  const builder = added?.where === "browser" ? `/calendar/workout?id=${encodeURIComponent(added.ref)}` : `/calendar/workout?date=${card.date}`;
  const act = (action: () => Promise<unknown>, key = "add") => { setBusy(true); run(key, action, undefined, () => setBusy(false)); };
  const change = card.replaces;
  // The COROS workout library needs Training Hub: the button is offered only while it is connected here.
  const hubOn = useHubSession()?.state === "signedIn";
  // Drawn in its sport's colour from the one map, whatever colour the card was saved with.
  const hue = card.sport ? SPORT_HUE[card.sport] : card.hue ?? "mint";
  const sport = card.eyebrow.split(" · ")[0];
  const declined = !added && !!card.declined;
  const decided = !!added || declined;
  // Said before the button is pressed, so nobody expects it on the watch: a workout only this computer can hold.
  const browserOnly = !added && !change && !!card.workout && (!card.hub || !hubOn);
  const line = card.body?.kind === "strength" && card.body.line ? card.body.line : card.stats.length ? summaryLine(card.stats) : card.summary;
  const library = card.hub && hubOn && !change && !card.saved && !card.inLibrary;
  // Editing before it's added (CK3CreateEditDesk, CKD12, CKD15): the card's COROS workout, step by step or whole. A
  // gym workout's lifts open in the table itself, on its COROS steps (`hub`, or `draft` without Training Hub).
  const gymSteps = card.sport === "strength" ? card.hub ?? card.draft : undefined;
  const editable = !busy && !decided && !change && !!card.hub && !card.saved && card.sport !== "strength";
  const liftsEditable = !busy && !decided && !change && !!gymSteps && !card.saved && !!card.body?.lifts;
  const ownVersion = !decided && (!!card.coachHub || (!!card.coachDate && card.coachDate !== card.date));
  const save = (hub: HubWorkout) => run("edit", () => editCoachWorkout(thread.conversationId, card, hub));
  const saveAll = (hub: HubWorkout, day: string) => run("edit", () => editCoachWorkout(thread.conversationId, card, hub, day));
  const hyrox = card.sport === "hyrox";
  const strengthSheet = sheet && card.sport === "strength";
  useEffect(() => {
    if (!editable && !liftsEditable) return;
    let on = true;
    editorAthlete().then((a) => { if (on) setAthlete(a); }, () => {});
    return () => { on = false; };
  }, [editable, liftsEditable]);
  useEffect(() => {
    if ((liftOpen === null && !strengthSheet) || catalog) return;
    let on = true;
    hubExercises("strength").then((r) => { if (on) setCatalog(r.data); }, () => {});
    return () => { on = false; };
  }, [liftOpen, strengthSheet, catalog]);
  useEffect(() => {
    if (!hyrox || (open === null && !sheet) || stations) return;
    let on = true;
    hubExercises("hyrox").then((r) => { if (on) setStations(r.data); }, () => {});
    return () => { on = false; };
  }, [hyrox, open, sheet, stations]);
  // Coach looks at the change once the step, the lift or the sheet is closed.
  const editing = open !== null || liftOpen !== null || sheet;
  useEffect(() => {
    holdCoachNote(card.id, editing);
    return () => holdCoachNote(card.id, false);
  }, [card.id, editing]);
  const lifts: LiftEdit | undefined = liftOpen !== null && liftsEditable && gymSteps ? {
    steps: liftSteps(gymSteps).map((x) => x.s), coach: card.coachHub ? liftSteps(card.coachHub).map((x) => x.s) : undefined, catalog, history: athlete?.lifts,
    open: liftOpen, onOpen: setLiftOpen,
    onChange: (i, next) => save(withLiftStep(gymSteps, i, next)),
    // The open lift stays open when a row above it goes.
    onRemove: (i) => { setLiftOpen(i === liftOpen ? null : i < liftOpen ? liftOpen - 1 : liftOpen); save(withoutLift(gymSteps, i)); },
    canAdd: canAddLift(gymSteps), onAdd: (step) => save(withNewLift(gymSteps, step)),
  } : undefined;
  // Keep a form draft while typing. A half-entered custom range, a station without an exercise
  // and trailing spaces in a name cannot yet round-trip through COROS's wire format.
  const doc = editable && card.hub ? draft ?? docOf(card.hub) : null;
  const steps = doc ? listSteps(doc.items) : [];
  const closeStep = () => { setOpen(null); setDraft(null); };
  const problem = draft && open !== null && steps[open] ? stepProblem(draft, steps[open]) : null;
  const selectStep = (next: number | null) => {
    if (problem) return;
    if (draft) save(docToHub(draft, athlete?.numbers));
    setDraft(null);
    setOpen(next);
  };
  const edit: BodyEdit | undefined = doc && card.hub && card.body && card.body.kind !== "strength" ? {
    open, onOpen: selectStep, blocks: blockSteps(card.hub),
    form: (i) => (steps[i] ? (
      <StepForm key={steps[i].id} doc={doc} step={steps[i]} title={stepTitle(steps[i], doc.sport)} bar={stepBar(steps[i].kind, hue)} numbers={athlete?.numbers} stations={stations}
        set={swimSet(doc, i, setDraft)} onGradeSystem={(system) => setDraft(withGradeSystem(doc, system))}
        onChange={(next) => setDraft(withStep(doc, i, next))} onDone={() => selectStep(null)} onCancel={closeStep} problem={problem} />
    ) : null),
    onRepeats: (block, n) => {
      if (open === null) save(withRepeats(card.hub!, block, n));
      else setDraft({ ...doc, items: doc.items.map((x, i) => i === block && x.type === "repeat" ? { ...x, count: n } : x) });
    },
  } : undefined;
  return (
    <CardShell id={card.id} hue={hue} icon={card.sport ? SPORT_ICONS[card.sport] : ICONS.run} foldable={false} title={card.title} eyebrow={card.eyebrow} busy={busy}
      label={`${sport}, ${card.dayLabel}: ${card.title}`}
      kicker={
        <span className="cc-kick cw-kick">
          <span style={{ color: inkVar(hue) }}>{sport}</span>
          {decided || change ? <span className="cw-day"><Icon d={ICONS.calendar} size={12} width={2.4} />{card.dayLabel}</span> : (
            <button type="button" className="cw-day" data-moved={card.coachDate && card.coachDate !== card.date ? "" : undefined} disabled={busy || editing} aria-expanded={picking} aria-label={t("Day: {day}. Pick another", { day: card.dayLabel })} onClick={() => setPicking((v) => !v)}>
              <Icon d={ICONS.calendar} size={12} width={2.4} />{card.dayLabel}<Icon d="M6 9l6 6 6-6" size={12} width={2.6} />
            </button>
          )}
          {change ? <span className="cw-replaces">{tr("replaces {name}", { name: <s>{change.name}</s> })}</span> : null}
          {card.coachHub && !decided ? <span className="cw-edited"><Icon d={PENCIL} size={11} width={2.4} />{t("Edited")}</span> : null}
        </span>
      }
      subtitle={<span className="cw-sum">{line}</span>}
      footer={
        <footer className="cc-foot" data-bar="">
          {added ? (
            <Outcome kind="done" title={change ? t("Changed") : t("Added to your calendar")} detail={added.where === "coros" ? t("On your COROS calendar, {day}", { day: card.dayLabel }) : t("Saved on this computer, {day}", { day: card.dayLabel })}>
              <LinkButton href={added.where === "browser" ? builder : "/calendar"} className="co-sm">{added.where === "browser" ? t("Open in builder") : t("Open calendar")}</LinkButton>
              <Button className="co-sm" disabled={busy} onClick={() => act(() => undoCoachWorkout(thread.conversationId, card))}><Icon d={UNDO} size={15} width={2.3} />{t("Undo")}</Button>
            </Outcome>
          ) : declined ? (
            <Outcome kind="none" title={t("Not added")} detail={t("Calendar unchanged")}>
              <Button className="co-sm" disabled={busy} onClick={() => act(() => declineCoachWorkout(thread.conversationId, card, false))}>{t("Review again")}</Button>
            </Outcome>
          ) : busy ? (
            <div className="cc-outcome" role="status"><i aria-hidden="true" className="cc-spin cc-spin-big" /><span><strong>{card.hub && hubOn ? t("Adding to COROS…") : t("Adding…")}</strong><small>{card.dayLabel}</small></span></div>
          ) : (
            <>
              {browserOnly ? <span className="cw-where" title={t("Saves on this computer, not on your watch")}><Icon d={ICONS.calendar} size={14} width={2} />{t("Not on your watch")}</span> : null}
              {library ? <button type="button" className="cc-quiet cw-lib" disabled={busy || editing} onClick={() => act(() => saveCoachWorkoutToLibrary(thread.conversationId, card), "library")}><Icon d={LIBRARY} size={14} width={2} />{t("Save to library")}</button> : null}
              {ownVersion ? <button type="button" className="cc-quiet cw-lib" disabled={busy} onClick={() => { closeStep(); setLiftOpen(null); setPicking(false); run("edit", () => resetCoachWorkout(thread.conversationId, card)); }}><Icon d={UNDO} size={14} width={2.2} />{t("Coach’s version")}</button> : null}
              <div className="cc-actions">
                {editable || liftsEditable ? <Button className="co-sm cc-round" aria-label={t("Edit workout")} title={t("Edit workout")} disabled={busy || editing} onClick={() => { setOpen(null); setLiftOpen(null); setSheet(true); }}><Icon d={PENCIL} size={15} width={2.2} /></Button> : null}
                <Button className="co-sm" disabled={busy || editing} onClick={() => act(() => declineCoachWorkout(thread.conversationId, card, true))}>{t("Not now")}</Button>
                <Button variant="primary" className="co-sm" disabled={busy || editing} onClick={() => { setPicking(false); act(() => addCoachWorkout(thread.conversationId, card)); }}>{change ? t("Apply change") : picking ? t("Add on {day}", { day: card.dayLabel }) : t("Add to calendar")}</Button>
              </div>
            </>
          )}
          {card.inLibrary ? (
            <Outcome kind="done" title={t("Saved to your library")} detail={t("COROS workout library")}>
              <Button className="co-sm" disabled={busy} onClick={() => act(() => removeCoachWorkoutFromLibrary(thread.conversationId, card), "library")}>{t("Remove")}</Button>
            </Outcome>
          ) : null}
          {notes.library ? <Outcome kind="failed" title={t("Library not changed")} detail={notes.library} /> : null}
          {notes.add ? (
            <Outcome kind="failed" title={added ? t("Not undone") : change ? t("Not changed") : t("Not added")} detail={notes.add}>
              {added ? null : <Button className="co-sm" disabled={busy || editing} onClick={() => act(() => addCoachWorkout(thread.conversationId, card))}>{t("Try again")}</Button>}
            </Outcome>
          ) : null}
        </footer>
      }>
      <div className="cc-body">
        {picking && !decided && !busy ? <DayPicker card={card} onPick={(day) => run("day", () => setCoachWorkoutDay(thread.conversationId, card, day))} /> : <WorkoutNote card={card} conversationId={thread.conversationId} />}
        {notes.day ? <p className="cc-note" role="status">{notes.day}</p> : null}
        {card.body ? <SportBody body={card.body} hue={hue} sport={card.sport} folded={decided} edit={edit} lifts={lifts} onLift={liftsEditable && liftOpen === null ? setLiftOpen : undefined} /> : <OldSteps card={card} hue={hue} folded={decided} />}
        {notes.edit ? <p className="cc-note" role="status">{notes.edit}</p> : null}
        {sheet && card.hub && card.sport !== "strength" ? <WorkoutSheet hub={card.hub} hue={hue} date={card.date} numbers={athlete?.numbers} stations={stations} onClose={() => setSheet(false)} onSave={(h, day) => { setSheet(false); saveAll(h, day); }} /> : null}
        {strengthSheet && gymSteps ? <StrengthSheet hub={gymSteps} date={card.date} catalog={catalog} history={athlete?.lifts} onClose={() => setSheet(false)} onSave={(h, day) => { setSheet(false); saveAll(h, day); }} /> : null}
      </div>
    </CardShell>
  );
}

/** A workout card saved before each sport had its own body: the shape, then its steps. */
function OldSteps({ card, hue, folded }: { card: WorkoutCard; hue: CoachHue; folded: boolean }) {
  const [open, setOpen] = useState(!folded);
  return (
    <div className="cw-body">
      <div role="img" aria-label={card.shapeLabel} className="cw-strip">
        <div className="cw-group" style={{ flex: "1 1 0" }}>
          <span className="cw-blocks">{card.steps.map((s) => <i key={s.name} style={{ flex: `${s.weight} 1 0`, height: `${Math.max(14, s.height * 100)}%`, background: s.soft ? tint(hue, 45) : hueVar(hue) }} />)}</span>
        </div>
      </div>
      {open ? (
        <div className="cw-steps">
          {card.steps.map((s) => (
            <div key={s.name} className="cw-step">
              <i aria-hidden="true" style={{ background: s.soft ? tint(hue, 45) : hueVar(hue) }} />
              <b className="cw-name">{s.name}</b><span className="cw-sub">{s.target ? <span className="cw-pill" style={{ background: tint(hue, 15), color: inkVar(hue) }}>{s.target}</span> : null}</span>
              <span className="cw-sub cw-effort">{s.note}</span><span className="cw-amt">{s.length}</span>
            </div>
          ))}
        </div>
      ) : null}
      {folded ? <button type="button" className="cw-fold" aria-expanded={open} onClick={() => setOpen((v) => !v)}><span>{open ? t("Hide steps") : card.steps.length === 1 ? t("Show 1 step") : t("Show {n} steps", { n: card.steps.length })}</span></button> : null}
    </div>
  );
}

/* ───────────── Question ───────────── */

/** One decision Coach needs before going on. The answer is kept in this browser until Coach can read it. */
export function Question({ card }: { card: QuestionCard }) {
  const thread = useThread();
  const { notes, run } = useNotWired();
  const [own, setOwn] = useState("");
  const answer = card.answered;
  const say = (text: string) => run("answer", async () => { await answerQuestion(thread.conversationId, card, text); thread.send(text); });
  const sendOwn = () => { if (own.trim()) { say(own.trim()); setOwn(""); } };
  return (
    <CardShell id={card.id} hue="violet" icon={ICONS.question} foldable={false} label={t("Question")} eyebrow={t("Coach asks")} title={card.title} note={notes.answer}>
      <div className="cc-body" style={{ gap: 8 }}>
        {answer ? (() => {
          // Only the choice made stays, marked as chosen; the others go.
          const chosen = card.options.find((o) => o.title === answer.text);
          return (
            <>
              <div className="cc-opt" data-chosen role="status">
                <i aria-hidden="true" />
                <span>
                  <span>{answer.text}</span>
                  {chosen?.detail ? <span>{chosen.detail}</span> : null}
                </span>
              </div>
              <p className="cc-chosen-at">{t("You chose this at {time}", { time: answerTime(answer.at) })}</p>
            </>
          );
        })() : (
          <>
            {card.options.map((o) => (
              <button key={o.id} type="button" className="cc-opt" disabled={thread.busy} onClick={() => say(o.title)}>
                <i aria-hidden="true" />
                <span>
                  <span>{o.title}{o.recommended ? <em>{t("Recommended")}</em> : null}</span>
                  <span>{o.detail}</span>
                </span>
              </button>
            ))}
            <form className="cc-own" onSubmit={(e) => { e.preventDefault(); sendOwn(); }}>
              <Field aria-label={t("Your own answer")} placeholder={t("Your own answer")} value={own} onChange={(e) => setOwn(e.target.value)} />
              <Button type="submit" className="co-sm" disabled={!own.trim() || thread.busy}>{t("Send")}</Button>
            </form>
          </>
        )}
      </div>
    </CardShell>
  );
}

/* ───────────── Brief ───────────── */

/** Saved on a planned workout: goal, cues, fuel. */
export function Brief({ card }: { card: BriefCard }) {
  const thread = useThread();
  const { notes, run } = useNotWired();
  return (
    <CardShell id={card.id} hue="honey" icon={ICONS.page} eyebrow={card.eyebrow} title={card.title} note={notes.save}
      footer={
        <footer className="cc-foot">
          {card.saved ? (
            <Outcome kind="done" title={card.saved} detail={card.savedNote}>
              {card.briefId ? <Button className="co-sm" onClick={() => run("save", () => removeCoachBrief(thread.conversationId, card))}>{t("Remove")}</Button> : null}
            </Outcome>
          ) : (
            <div className="cc-actions">
              <Button variant="primary" className="co-sm" onClick={() => run("save", () => saveCoachBrief(thread.conversationId, card))}>{t("Save brief")}</Button>
            </div>
          )}
        </footer>
      }>
      <div className="cc-body">
        <dl className="cc-dl">
          <dt>{t("Goal")}</dt><dd style={{ fontWeight: 600 }}>{card.goal}</dd>
          <dt>{t("Cues")}</dt>
          <dd><ul className="cc-cues" data-plain>{card.cues.map((c) => <li key={c}><span>{c}</span></li>)}</ul></dd>
          {card.fuel ? <><dt>{t("Fuel")}</dt><dd>{card.fuel}</dd></> : null}
        </dl>
      </div>
    </CardShell>
  );
}

/* ───────────── Working, couldn't load, notes ───────────── */

/** While Coach reads data and builds a card (board CK3StatesDesk, "Working"). */
export function Working({ card }: { card: WorkingCard }) {
  const thread = useThread();
  const running = card.steps.find((s) => !s.done);
  return (
    <article className="cc-card" data-working="" aria-label={t("Coach is working")} aria-busy="true">
      <div className="cc-working">
        <div className="cc-working-h">
          <img src="/img/coach-head.webp" alt="" width={40} height={40} />
          <div><strong>{card.title}</strong>{running ? <span>{running.text}</span> : null}</div>
          {thread.busy ? <Button className="co-sm" onClick={() => thread.stop()}><Icon d="M7 7h10v10H7z" size={12} width={2.6} />{t("Stop")}</Button> : null}
        </div>
        <ul>
          {card.steps.map((s) => (
            <li key={s.text} data-done={s.done ? "" : undefined}>
              {s.done ? <Icon d={TICK} size={12} width={3} /> : <i aria-hidden="true" className="cc-spin" />}
              <span>{s.text}{s.done ? null : "…"}<span className="sr-only">{s.done ? t(", done") : t(", in progress")}</span></span>
            </li>
          ))}
        </ul>
      </div>
      <div aria-hidden="true" className="cc-skels"><i /><i /><i /></div>
    </article>
  );
}

/** When the data for a card isn't available. */
export function Failed({ card }: { card: FailedCard }) {
  const thread = useThread();
  return (
    <CardShell id={card.id} hue="coral" icon={ICONS.warn} foldable={false} eyebrow={t("Couldn’t load")} title={card.title}>
      <div className="cc-body">
        <p style={{ margin: 0 }} className="soft">{card.text}</p>
        <div className="cc-failed-foot">
          <span className="muted">{card.tried}</span>
          <div className="cc-actions">
            <Button className="co-sm" disabled={thread.busy || !thread.conversationId} onClick={() => thread.retry()}>
              <Icon d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" size={14} width={2.2} />{t("Try again")}
            </Button>
          </div>
        </div>
      </div>
    </CardShell>
  );
}

/** A small line in the thread, not a card: what Coach saved or read. */
export function Note({ line }: { line: NoteLine }) {
  const thread = useThread();
  const { notes, run } = useNotWired();
  const remembered = line.note === "remembered";
  return (
    <div className="cc-line" data-remembered={remembered && !line.forgotten ? "" : undefined}>
      <span aria-hidden="true" style={{ color: remembered ? "var(--h-violet-ink)" : "var(--muted)" }}><Icon d={remembered ? ICONS.bookmark : ICONS.check} size={15} width={2.2} /></span>
      <span style={line.forgotten ? { textDecoration: "line-through" } : undefined}>{remembered ? <><strong>{line.forgotten ? t("Forgotten:") : t("Remembered:")}</strong> </> : null}{line.text}</span>
      {remembered && !line.forgotten ? <button type="button" className="cc-quiet" onClick={() => run("forget", () => forgetFact(thread.conversationId, line))}>{t("Forget")}</button> : null}
      {notes.forget ? <span className="cc-line-note" role="status">{notes.forget}</span> : null}
    </div>
  );
}
