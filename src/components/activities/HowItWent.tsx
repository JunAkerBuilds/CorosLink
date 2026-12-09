"use client";
// "How it went" on an activity: how hard it felt, one of five, and a note. Shown as saved, with a pencil; opens to
// the five buttons, the note box and Save. Kept on this computer and, signed in to Training Hub, on COROS too.
import { useState } from "react";
import { Button, Card } from "@/components/ui";
import { MAX_ACTIVITY_NOTE, saveJournal, type ActivityExtras } from "@/data/activities";
import { EFFORT_LEVELS } from "@/lib/activityDetail";
import { t, tx } from "@/lib/i18n";

/** COROS's own five, in its order. */
const FELT = ["Very light", "Light", "Moderate", "Hard", "Max effort"] as const;
const hue = (i: number) => EFFORT_LEVELS[i]?.hue ?? "violet";
const PENCIL = "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4";

type Journal = NonNullable<ActivityExtras["journal"]>;

export function HowItWent({ id, journal }: { id: string; journal: Journal | undefined }) {
  const [editing, setEditing] = useState(false);
  const [felt, setFelt] = useState<number | null>(journal?.felt ?? null);
  const [note, setNote] = useState(journal?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const saved = !!journal && (journal.felt != null || !!journal.note);
  const open = editing || !saved;
  const changed = felt !== (journal?.felt ?? null) || note.trim() !== (journal?.note ?? "");

  const edit = () => { setFelt(journal?.felt ?? null); setNote(journal?.note ?? ""); setProblem(null); setEditing(true); };
  const cancel = () => { setFelt(journal?.felt ?? null); setNote(journal?.note ?? ""); setProblem(null); setEditing(false); };
  const save = () => {
    setBusy(true);
    setProblem(null);
    saveJournal(id, felt, note).then(
      () => { setBusy(false); setEditing(false); },
      // Kept here all the same: only COROS didn't take it.
      (e: unknown) => { setBusy(false); setEditing(false); setProblem(e instanceof Error ? e.message : String(e)); },
    );
  };

  if (!open && journal) {
    const i = journal.felt != null ? journal.felt - 1 : -1;
    return (
      <Card aria-label={t("How it went")} className="ad-pad" style={{ padding: "16px 20px", gap: 10 }}>
        <div className="ad-between" style={{ alignItems: "center" }}>
          <h2 className="h2">{t("How it went")}</h2>
          <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {i >= 0 ? <span style={{ fontSize: 13, fontWeight: 700, color: `var(--h-${hue(i)}-ink)` }}>{tx("felt", FELT[i])}</span> : null}
            <button type="button" className="ad-rename" aria-label={t("Edit")} title={t("Edit")} onClick={edit}>
              <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PENCIL} /></svg>
            </button>
          </span>
        </div>
        {i >= 0 ? (
          <div className="hw-bar" aria-hidden="true">
            {FELT.map((name, k) => <span key={name} style={{ background: `var(--h-${hue(k)})`, opacity: k === i ? 1 : 0.35 }} />)}
          </div>
        ) : null}
        {journal.note ? <p className="ad-text" style={{ fontSize: 14, lineHeight: "21px", whiteSpace: "pre-wrap" }}>{journal.note}</p> : null}
        {problem ? <span className="ad-sub" role="alert">{problem}</span> : journal.coros ? <span className="ad-sub">{t("Saved to COROS")}</span> : null}
      </Card>
    );
  }

  return (
    <Card aria-label={t("How it went")} className="ad-pad" style={{ padding: "16px 20px", gap: 12 }}>
      <h2 className="h2">{t("How it went")}</h2>
      <div className="hw-levels" role="group" aria-label={t("How hard it felt")}>
        {FELT.map((name, k) => (
          <button key={name} type="button" className="hw-level" aria-pressed={felt === k + 1} disabled={busy}
            style={felt === k + 1 ? { borderColor: `var(--h-${hue(k)})`, background: `color-mix(in srgb, var(--h-${hue(k)}) 16%, transparent)`, color: "var(--fg)" } : undefined}
            onClick={() => setFelt(felt === k + 1 ? null : k + 1)}>
            <span aria-hidden="true" style={{ background: `var(--h-${hue(k)})` }} />{tx("felt", name)}
          </button>
        ))}
      </div>
      <textarea className="field" rows={3} maxLength={MAX_ACTIVITY_NOTE} aria-label={t("Note")} placeholder={t("How did it go?")} value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} />
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
        {saved ? <Button onClick={cancel} disabled={busy}>{t("Cancel")}</Button> : null}
        <Button variant="primary" onClick={save} disabled={busy || !changed}>{busy ? t("Saving…") : t("Save")}</Button>
      </div>
    </Card>
  );
}
