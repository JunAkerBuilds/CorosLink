"use client";
// Corrects the sets a watch logged for a strength workout: each set's weight and reps, sets added or deleted, an
// exercise the watch got wrong (or logged as whole body) replaced, a run of sets split into two exercises. Kept in a
// draft until Save, which keeps it as the workout's correction (`strength.correction`). COROS can't take the changes.
// Loaded only when the editor is opened.
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button, Field } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { loadSetEditor, restoreWatchSets, saveSetEdit, type ExerciseChoice, type SetEditorData } from "@/data/setEditor";
import { categoryName } from "@/data/sync/activities";
import {
  addRow, keptCount, newEntry, replaced, sameDraft, splitAt, withoutRow, type DraftEntry, type DraftRow,
} from "@/data/sync/strengthCorrections";
import { t, tx } from "@/lib/i18n";
import { weightFromInput, weightIn, weightUnit } from "@/lib/units";
import { exerciseColor } from "./StrengthSections";
import "./setEditor.css";

const WARM_UP = 31;

type Picking = { kind: "add" } | { kind: "replace"; entry: string };

export default function SetEditor({ activityId, onClose }: { activityId: string; onClose: () => void }) {
  const [data, setData] = useState<SetEditorData | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftEntry[]>([]);
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState<Picking | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    let live = true;
    loadSetEditor(activityId).then(
      (d) => { if (live) { setData(d); setDraft(d.draft); } },
      (e) => { if (live) setProblem(e instanceof Error ? e.message : String(e)); },
    );
    return () => { live = false; };
  }, [activityId]);

  const changed = data != null && !sameDraft(draft, data.draft);
  // Only the sets still in the draft count: a deleted set's half-typed number goes with it.
  const typedWrong = draft.some((e) => e.rows.some((r) => bad.has(`${r.key}.w`) || bad.has(`${r.key}.r`)));
  const canSave = changed && !typedWrong && keptCount(draft) > 0;
  const byId = useMemo(() => new Map((data?.choices ?? []).map((c) => [c.id, c])), [data]);

  // Escape or × while picking goes back to the sets; with changes, closing asks first.
  const mayClose = () => {
    if (picking) { setPicking(null); return false; }
    if (!changed) return true;
    setAsking(true);
    return false;
  };
  const edit = (key: string, change: (e: DraftEntry) => DraftEntry) => setDraft((d) => d.map((e) => (e.key === key ? change(e) : e)));
  const setRow = (entry: string, row: string, change: Partial<DraftRow>) =>
    edit(entry, (e) => ({ ...e, rows: e.rows.map((r) => (r.key === row ? { ...r, ...change } : r)) }));
  const markBad = (key: string, isBad: boolean) => setBad((b) => {
    if (b.has(key) === isBad) return b;
    const next = new Set(b);
    if (isBad) next.add(key); else next.delete(key);
    return next;
  });
  const pick = (c: ExerciseChoice) => {
    if (picking?.kind === "replace") edit(picking.entry, (e) => replaced(e, c));
    else setDraft((d) => [...d, newEntry(c)]);
    setPicking(null);
  };

  return (
    <Dialog title={picking ? (picking.kind === "add" ? t("Add exercise") : t("Replace exercise")) : t("Edit sets")} onClose={onClose} mayClose={mayClose} wide>
      {(close) => {
        if (problem) return <p className="notice" role="alert">{problem}</p>;
        if (!data) return <div className="skeleton" style={{ minHeight: 240 }} aria-busy="true" />;
        if (picking) return <Picker choices={data.choices} onPick={pick} onBack={() => setPicking(null)} />;
        // As the picker names them: the library's English in the app's language; the watch's category when a set has no exercise.
        const picked = (e: DraftEntry) => e.exerciseName ?? (e.exerciseID ? byId.get(e.exerciseID)?.name : undefined);
        const nameOf = (e: DraftEntry) => { const name = picked(e) ?? e.named; return name ? t(name) : categoryName(e.exercise ?? e.shown); };
        return (
          <>
            <div className="se-list">
              {draft.map((entry, k) => {
                const equipment = entry.exerciseID ? byId.get(entry.exerciseID)?.equipment : undefined;
                let n = 0;
                const opens = entry.superset != null && draft[k - 1]?.superset !== entry.superset && draft[k + 1]?.superset === entry.superset;
                return (
                  <Fragment key={entry.key}>
                  {opens ? <p className="se-superset">{t("Superset")}</p> : null}
                  <section className="se-entry" aria-label={nameOf(entry)}>
                    <div className="se-entry-head">
                      <span className="se-dot" aria-hidden="true" style={{ background: exerciseColor(k) }} />
                      <span className="se-name"><b>{nameOf(entry)}</b>{equipment ? <small>{equipment}</small> : null}</span>
                      <Button variant="plain" onClick={() => setPicking({ kind: "replace", entry: entry.key })}>{t("Replace")}</Button>
                      <button type="button" className="se-icon" aria-label={t("Remove {exercise}", { exercise: nameOf(entry) })} title={t("Remove exercise")}
                        onClick={() => setDraft((d) => d.filter((e) => e.key !== entry.key))}>×</button>
                    </div>
                    <div role="table" aria-label={t("{exercise} sets", { exercise: nameOf(entry) })}>
                      <div role="row" className="se-row se-th">
                        <span role="columnheader">{t("Set")}</span>
                        <span role="columnheader">{tx("lifted", "Weight ({unit})", { unit: weightUnit() })}</span>
                        <span role="columnheader">{t("Reps")}</span>
                        <span role="columnheader"><span className="sr-only">{t("Actions")}</span></span>
                      </div>
                      {entry.rows.map((row, r) => {
                        const label = entry.exercise === WARM_UP ? tx("warm-up set", "W") : String(++n);
                        return (
                          <div key={row.key} role="row" className="se-row">
                            <span role="cell" className="se-n">{label}{row.source == null ? <small title={t("Added by you")}>+</small> : null}</span>
                            <span role="cell">
                              <NumberField value={row.weightKg} decimal label={t("Set {n} weight in {unit}", { n: r + 1, unit: weightUnit() })}
                                show={(kg) => String(Number(weightIn(kg).toFixed(2)))} read={weightFromInput}
                                onValue={(weightKg) => setRow(entry.key, row.key, { weightKg })} onBad={(b) => markBad(`${row.key}.w`, b)} />
                            </span>
                            <span role="cell">
                              <NumberField value={row.reps} label={t("Set {n} reps", { n: r + 1 })}
                                onValue={(reps) => setRow(entry.key, row.key, { reps })} onBad={(b) => markBad(`${row.key}.r`, b)} />
                            </span>
                            <span role="cell" className="se-acts">
                              {r > 0 ? (
                                <button type="button" className="se-icon" title={t("New exercise from this set")} aria-label={t("New exercise from set {n}", { n: r + 1 })}
                                  onClick={() => setDraft((d) => splitAt(d, row.key))}>
                                  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                                    <circle cx="4" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><path d="M5.4 10.6 12 2M10.6 10.6 4 2" />
                                  </svg>
                                </button>
                              ) : null}
                              <button type="button" className="se-icon" aria-label={t("Delete set {n}", { n: r + 1 })} title={t("Delete set")}
                                onClick={() => setDraft((d) => withoutRow(d, row.key))}>−</button>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <Button variant="plain" className="se-add-set" onClick={() => edit(entry.key, addRow)}>{t("Add set")}</Button>
                  </section>
                  </Fragment>
                );
              })}
              {draft.length === 0 ? <p className="notice">{t("No sets left. Add an exercise, or restore the watch's sets.")}</p> : null}
            </div>

            <div className="se-more">
              <Button onClick={() => setPicking({ kind: "add" })}>{t("Add exercise")}</Button>
              {data.corrected ? <Button variant="plain" onClick={() => { restoreWatchSets(activityId); close(); }}>{t("Restore the watch's sets")}</Button> : null}
            </div>
            <p className="se-note">{t("Your changes stay in C-LINK. COROS keeps the watch's sets.")}</p>

            {asking ? (
              <div className="notice" role="alertdialog" aria-label={t("Discard your changes?")}>
                <span style={{ flex: 1, minWidth: 0 }}>{t("Discard your changes?")}</span>
                <Button variant="plain" onClick={() => setAsking(false)}>{t("Keep editing")}</Button>
                <Button onClick={close}>{t("Discard changes")}</Button>
              </div>
            ) : null}

            <div className="dlg-foot">
              <Button onClick={() => { if (mayClose()) close(); }}>{t("Cancel")}</Button>
              <Button variant="primary" disabled={!canSave} onClick={() => { if (saveSetEdit(activityId, draft, data.sets, data.corrected)) close(); }}>{t("Save")}</Button>
            </div>
          </>
        );
      }}
    </Dialog>
  );
}

/**
 * A number typed in its own words: the text stays as typed, the value goes up when it reads as one (undefined when
 * empty), and `onBad` says when it doesn't. A value not typed in stays as it was, to the last decimal.
 */
function NumberField({ value, decimal, label, show = String, read = (v) => v, onValue, onBad }: {
  value: number | undefined; decimal?: boolean; label: string; show?: (v: number) => string; read?: (v: number) => number;
  onValue: (v: number | undefined) => void; onBad: (bad: boolean) => void;
}) {
  const [text, setText] = useState(() => (value != null ? show(value) : ""));
  const [wrong, setWrong] = useState(false);
  return (
    <Field
      className="se-field num" inputMode={decimal ? "decimal" : "numeric"} value={text} aria-label={label} aria-invalid={wrong || undefined} placeholder="—"
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const typed = e.target.value;
        setText(typed);
        const clean = typed.trim().replace(",", ".");
        const ok = clean === "" || (decimal ? /^\d*\.?\d*$/.test(clean) && clean !== "." : /^\d+$/.test(clean));
        setWrong(!ok);
        onBad(!ok);
        if (!ok) return;
        const v = clean === "" ? 0 : Number(clean);
        onValue(v > 0 ? read(v) : undefined);
      }}
    />
  );
}

const ROW = 48;
const SHOWN = 8;

/** The exercises to pick from: searched by name, equipment or family, shown a screenful at a time. */
function Picker({ choices, onPick, onBack }: { choices: readonly ExerciseChoice[]; onPick: (c: ExerciseChoice) => void; onBack: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [top, setTop] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return choices;
    return choices.filter((c) => {
      const hay = `${t(c.name)} ${c.name} ${c.equipment} ${categoryName(c.family)}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [choices, query]);
  const at = Math.min(active, Math.max(0, found.length - 1));
  const height = Math.min(Math.max(found.length, 1), SHOWN) * ROW;
  const first = Math.max(0, Math.floor(top / ROW) - 3);
  const last = Math.min(found.length, Math.ceil((top + height) / ROW) + 3);
  const show = (i: number) => {
    setActive(i);
    const el = list.current;
    if (!el) return;
    if (i * ROW < el.scrollTop) el.scrollTop = i * ROW;
    else if ((i + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (i + 1) * ROW - el.clientHeight;
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); show(Math.min(found.length - 1, at + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); show(Math.max(0, at - 1)); }
    else if (e.key === "Enter" && found[at]) { e.preventDefault(); onPick(found[at]); }
  };
  const id = (i: number) => `se-pick-${i}`;
  return (
    <>
      <div className="se-search">
        <Button onClick={onBack}>{t("Back")}</Button>
        <Field
          data-autofocus autoFocus type="search" value={query} placeholder={t("Search exercises")} aria-label={t("Search exercises")} autoComplete="off"
          role="combobox" aria-expanded="true" aria-controls="se-pick-list" aria-activedescendant={found.length ? id(at) : undefined}
          onChange={(e) => { setQuery(e.target.value); setActive(0); setTop(0); if (list.current) list.current.scrollTop = 0; }} onKeyDown={keys}
        />
      </div>
      {found.length ? (
        <div ref={list} id="se-pick-list" className="se-pick" role="listbox" aria-label={t("Exercises")} style={{ height }} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
          <div style={{ height: found.length * ROW }}>
            {found.slice(first, last).map((c, n) => {
              const i = first + n;
              return (
                <div key={c.id} id={id(i)} role="option" aria-selected={i === at} className="se-option" style={{ top: i * ROW }}
                  onMouseMove={() => { if (i !== at) setActive(i); }} onClick={() => onPick(c)}>
                  <b>{t(c.name)}</b>
                  <small>{c.equipment} · {categoryName(c.family)}{c.own ? ` · ${tx("exercise", "Yours")}` : ""}</small>
                </div>
              );
            })}
          </div>
        </div>
      ) : <p className="notice">{t("No exercise matches.")}</p>}
    </>
  );
}
