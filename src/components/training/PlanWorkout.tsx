"use client";
// One plan workout opened in the plan editor: what it is (its figures and its steps, drawn the way Coach's cards
// draw them), its name and notes to change, and the ways on: move it, edit its steps, or ask the side Coach.
import Image from "next/image";
import { useState, type ReactNode } from "react";
import { askSideCoach } from "@/components/coach/pageCoach";
import { SportBody } from "@/components/coach/WorkoutBodies";
import { SPORT_HUE, workoutBody } from "@/lib/coach/sportCard";
import { docToHub, pacingFor, sportLabel } from "@/lib/builder";
import { thousands } from "@/lib/format";
import { distanceIn, distanceUnit } from "@/lib/units";
import { durationText, trainingPlanEntryMetrics, type PlanPacing, type TrainingPlanEntry } from "@/lib/plan";
import { t, tx } from "@/lib/i18n";
import { Icon, ICONS } from "./PlanParts";

/** A name typed in and taken when the box is left or Enter is pressed, so a rename is one undo step. */
function NameBox({ value, onCommit }: { value: string; onCommit: (name: string) => void }) {
  const [text, setText] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setText(value); }
  const commit = () => { const name = text.trim(); if (name && name !== value) onCommit(name); else setText(value); };
  return (
    <input type="text" className="field pw-name" aria-label={t("Workout name")} value={text} maxLength={80}
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }} />
  );
}

/** Notes typed in, taken when the box is left. */
function NotesBox({ value, onCommit }: { value: string; onCommit: (notes: string) => void }) {
  const [text, setText] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setText(value); }
  return (
    <label className="pw-notes"><span className="pw-cap">{t("Notes")}</span>
      <textarea className="field" rows={2} maxLength={1000} value={text} placeholder={t("What to keep in mind on the day")}
        onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== value) onCommit(text); }} />
    </label>
  );
}

const PENCIL = "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4";
const SEND = "M5 12h14M13 6l6 6-6 6";

export function PlanWorkoutDetails({ entry, where, pacing, typeLabel, typeHue, move, onRename, onNotes, onEditSteps, onRemove, onClose }: {
  entry: TrainingPlanEntry;
  /** "Week 3 · Tue 12 Dec", or "Holding area". */
  where: string;
  pacing: PlanPacing;
  typeLabel: string;
  /** The workout type's hue token, for the dot beside its label. */
  typeHue: string;
  /** The "Move to…" box. */
  move: ReactNode;
  onRename: (name: string) => void;
  onNotes: (notes: string) => void;
  /** Opens the workout builder on its steps; none when the workout has no steps here to edit. */
  onEditSteps?: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const name = entry.title ?? entry.workout?.name ?? t("Workout");
  const doc = entry.workout?.doc;
  const sport = entry.workout?.sport;
  const m = trainingPlanEntryMetrics(entry, pacing);
  const body = doc && doc.items.length ? workoutBody(docToHub(doc), { pacing: pacingFor(doc.sport, pacing) }) : null;
  const hue = sport ? SPORT_HUE[sport] : "mint";
  const named = t("“{name}” ({where})", { name, where });
  const coach = (ask: string) => askSideCoach(ask, true);
  type Figure = { value: string; unit?: string; label: string; load?: boolean };
  const figures = ([
    m.durationSeconds ? { value: durationText(m.durationSeconds), label: t("Duration") } : null,
    m.distanceMeters ? { value: distanceIn(m.distanceMeters).toFixed(2), unit: distanceUnit(), label: t("Distance") } : null,
    m.strengthSets ? { value: String(m.strengthSets), label: t("Sets") } : null,
    m.trainingLoad ? { value: thousands(m.trainingLoad), label: t("Training load"), load: true } : null,
  ] as (Figure | null)[]).filter((f): f is Figure => f !== null);

  return (
    <div className="pw" role="group" style={{ "--wt": `var(--h-${typeHue})`, "--wt-ink": `var(--h-${typeHue}-ink)` } as React.CSSProperties} aria-label={t("Workout details: {name}", { name })}>
      <header className="pw-head">
        <div className="pw-title">
          <span className="pw-eyebrow"><span className="pe-type">{typeLabel}</span><span>{[sport ? sportLabel(sport) : "", where].filter(Boolean).join(" · ")}</span></span>
          <NameBox value={name} onCommit={onRename} />
          {figures.length ? (
            <dl className="pw-figs">
              {figures.map((f) => (
                <div key={f.label} title={f.label}>
                  <dt className="sr-only">{f.label}</dt>
                  <dd><b className={f.load ? "pl-load" : undefined}>{f.value}</b>{f.unit ? <small>{f.unit}</small> : null}{f.load ? <small>{t("load")}</small> : null}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
        <div className="pw-tools">
          {move}
          <button type="button" className="pl-icon" title={t("Remove from plan")} aria-label={t("Remove {name} from the plan", { name })} onClick={onRemove}><Icon d={ICONS.trash} size={16} /></button>
          <button type="button" className="pl-icon" title={t("Close")} aria-label={t("Close workout details")} onClick={onClose}><Icon d={ICONS.close} size={16} width={2} /></button>
        </div>
      </header>

      <div className="pw-body">
        <section className="pw-main" aria-label={tx("workout", "Steps")}>
          <div className="pw-row">
            <span className="pw-cap">{tx("workout", "Steps")}</span>
            <button type="button" className="pw-link" disabled={!onEditSteps} title={onEditSteps ? undefined : t("This workout has no steps here to edit")} onClick={onEditSteps}>
              <Icon d={PENCIL} size={14} width={2} />{t("Edit steps")}
            </button>
          </div>
          {body ? <SportBody body={body} hue={hue} /> : (
            <p className="pl-help" style={{ margin: 0 }}>{entry.workout ? t("This workout’s steps aren’t in the plan; they are read from COROS when it goes on the calendar.") : t("No steps")}</p>
          )}
          {doc?.description ? <p className="pw-desc">{doc.description}</p> : null}
        </section>

        <aside className="pw-side">
          <div className="pw-coach" role="group" aria-label={t("Ask Coach about this workout")}>
            <span className="pw-cap pw-coachcap"><Image src="/img/coach-head.webp" alt="" width={20} height={20} unoptimized />{t("Ask Coach")}</span>
            <div className="pw-chips">
              <button type="button" className="pw-chip" onClick={() => coach(t("Make {workout} a bit easier.", { workout: named }))}>{t("Easier")}</button>
              <button type="button" className="pw-chip" onClick={() => coach(t("Make {workout} a bit harder.", { workout: named }))}>{t("Harder")}</button>
              <button type="button" className="pw-chip" onClick={() => coach(t("Make {workout} shorter.", { workout: named }))}>{t("Shorter")}</button>
              <button type="button" className="pw-chip" onClick={() => coach(t("Explain {workout}: what it is for and how to pace it.", { workout: named }))}>{t("Explain it")}</button>
            </div>
            <button type="button" className="pw-ask" onClick={() => askSideCoach(t("Change {workout}: ", { workout: named }), false)}>
              <span>{t("Something else…")}</span><Icon d={SEND} size={15} width={2} />
            </button>
          </div>
          <NotesBox value={entry.notes ?? ""} onCommit={onNotes} />
        </aside>
      </div>
    </div>
  );
}
