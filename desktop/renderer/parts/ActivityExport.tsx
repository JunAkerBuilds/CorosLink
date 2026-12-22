// Activity export (main: activities/exporter.ts): on an activity's page, Export with FIT, GPX, TCX, KML and CSV, saved
// through the system's dialog; on Activities, the shown or picked activities into a folder with progress and Stop;
// in Coach settings, the latest activity's FIT file. The menus are the app's own drop-down; a line in the corner says
// what was saved, and when a file was made from C-LINK's copy of the recording rather than the watch's FIT file.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Dropdown } from "@/components/ui";
import { t } from "@/lib/i18n";
import "./activityExport.css";

type Format = "fit" | "gpx" | "tcx" | "kml" | "csv" | "coros-csv";
type Source = "fit" | "coros" | "copy";

const ENDPOINT = "/api/desktop/activity-export";
const FORMATS: { value: Format; label: string }[] = [
  { value: "fit", label: "FIT" },
  { value: "gpx", label: "GPX" },
  { value: "tcx", label: "TCX" },
  { value: "kml", label: "KML" },
  { value: "csv", label: "CSV" },
  // COROS's own CSV, as CorosLink saved it: from the COROS account, in Connected mode while signed in.
  { value: "coros-csv", label: "COROS CSV" },
];

interface Offer { formats: Format[]; source: Source | null }
interface Saved { saved: boolean; file?: string; source?: Source }
interface Batch {
  state: "idle" | "running" | "done" | "stopped" | "failed";
  format?: Format; total: number; done: number; written: number; skipped: number; missing: number; fromCopy: number;
  folder?: string; problem?: string; cancelled?: boolean;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const answer = await fetch(`${ENDPOINT}${path}`, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", "X-Clink-Hub": "1", ...init?.headers } });
  const body = (await answer.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!answer.ok || !body) throw new Error(body?.error?.message ?? t("That didn't work."));
  return body;
}

const post = <T,>(path: string, body: unknown) => call<T>(path, { method: "POST", body: JSON.stringify(body) });
const reveal = () => void fetch(`${ENDPOINT}/reveal`, { method: "POST", headers: { "X-Clink-Hub": "1" } }).catch(() => undefined);
const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

function savedLine(r: Saved): string {
  const from = r.source === "copy" ? ` ${t("Made from C-LINK's copy of the recording, which has fewer points than the watch's FIT file.")}` : "";
  return `${t("Saved {file}.", { file: r.file ?? "" })}${from}`;
}

/** A line in the window's corner: what was saved, or why not. */
function Note({ text, tone, onReveal, onClose }: { text: string; tone: "ok" | "problem"; onReveal?: () => void; onClose: () => void }) {
  return createPortal(
    <div className="ax-note" role={tone === "problem" ? "alert" : "status"} data-tone={tone}>
      <span>{text}</span>
      {onReveal ? <button type="button" onClick={onReveal}>{t("Show in folder")}</button> : null}
      <button type="button" aria-label={t("Dismiss")} onClick={onClose}>×</button>
    </div>,
    document.body,
  );
}

/** Export on an activity's page. */
export function ActivityExportMenu({ id }: { id: string }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "problem"; reveal?: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    void call<Offer>(`?id=${encodeURIComponent(id)}`).then((o) => { if (live) setOffer(o); }, () => { if (live) setOffer({ formats: [], source: null }); });
    return () => { live = false; };
  }, [id]);

  const save = async (format: Format) => {
    setBusy(true);
    setNote(null);
    try {
      const r = await post<Saved>("/save", { id, format });
      if (r.saved) setNote({ text: savedLine(r), tone: "ok", reveal: true });
    } catch (e) {
      setNote({ text: said(e), tone: "problem" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dropdown<Format> label={t("Export as")} placeholder={busy ? t("Exporting…") : t("Export")} value={null}
        disabled={busy || !offer || offer.formats.length === 0}
        options={FORMATS.map((f) => ({ ...f, disabled: !offer?.formats.includes(f.value) }))}
        onChange={(format) => void save(format)} />
      {note ? <Note text={note.text} tone={note.tone} onReveal={note.reveal ? reveal : undefined} onClose={() => setNote(null)} /> : null}
    </>
  );
}

function batchLine(b: Batch): string {
  const what = FORMATS.find((f) => f.value === b.format)?.label ?? "";
  if (b.state === "running") return t("Exporting {format}: {done} of {total}…", { format: what, done: b.done, total: b.total });
  if (b.state === "failed") return b.problem ?? t("That didn't work.");
  const parts = [t("{n} saved to {folder}", { n: b.written, folder: b.folder ?? "" })];
  if (b.skipped) parts.push(t("{n} already there", { n: b.skipped }));
  if (b.missing) parts.push(t("{n} with nothing to export in {format}", { n: b.missing, format: what }));
  if (b.fromCopy) parts.push(t("{n} from C-LINK's copy of the recording", { n: b.fromCopy }));
  return `${b.state === "stopped" ? `${t("Stopped.")} ` : ""}${parts.join(" · ")}.`;
}

/** Export files on Activities: the activities shown, or the ones picked, into a folder. */
export function ActivitiesExportMenu({ ids }: { ids: readonly string[] }) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const running = batch?.state === "running";

  // Another export may be running from before this screen opened.
  useEffect(() => {
    void call<Batch>("/folder").then((b) => { if (b.state === "running") setBatch(b); }, () => undefined);
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      void call<Batch>("/folder").then(setBatch, () => undefined);
    }, 500);
    return () => clearInterval(timer);
  }, [running]);

  const start = async (format: Format) => {
    setProblem(null);
    try {
      const b = await post<Batch>("/folder", { ids, format });
      if (!b.cancelled) setBatch(b);
    } catch (e) {
      setProblem(said(e));
    }
  };

  return (
    <>
      <Dropdown<Format> label={t("Export {n} activities as", { n: ids.length })} placeholder={t("Export files")} value={null}
        disabled={ids.length === 0 || running} options={FORMATS} onChange={(format) => void start(format)} />
      {batch && batch.state !== "idle" ? createPortal(
        <div className="ax-note" role="status" data-tone={batch.state === "failed" ? "problem" : "ok"}>
          {running ? <progress max={batch.total} value={batch.done} aria-label={t("Export progress")} /> : null}
          <span>{batchLine(batch)}</span>
          {running ? <button type="button" onClick={() => void call<Batch>("/folder", { method: "DELETE" }).then(setBatch, () => undefined)}>{t("Stop")}</button> : null}
          {!running && batch.written > 0 ? <button type="button" onClick={reveal}>{t("Show in folder")}</button> : null}
          {!running ? <button type="button" aria-label={t("Dismiss")} onClick={() => setBatch(null)}>×</button> : null}
        </div>,
        document.body,
      ) : null}
      {problem ? <Note text={problem} tone="problem" onClose={() => setProblem(null)} /> : null}
    </>
  );
}

/** In Coach settings: the latest activity's FIT file, to hand to another AI or app. */
export function LatestFitButton() {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "problem" } | null>(null);
  const save = async () => {
    setBusy(true);
    setNote(null);
    try {
      const r = await post<Saved>("/save", { id: "latest", format: "fit" });
      if (r.saved) setNote({ text: savedLine(r), tone: "ok" });
    } catch (e) {
      setNote({ text: said(e), tone: "problem" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ax-latest">
      <Button disabled={busy} onClick={() => void save()}>{busy ? t("Exporting…") : t("Download my latest activity FIT file")}</Button>
      {note ? <Note text={note.text} tone={note.tone} onReveal={note.tone === "ok" ? reveal : undefined} onClose={() => setNote(null)} /> : null}
    </div>
  );
}
