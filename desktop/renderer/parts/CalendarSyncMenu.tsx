// Calendar page header menu: quick one-click sync with Apple Calendar / Google Calendar,
// standalone .ics file export, and a jump to Calendar sync settings on Connections.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Dropdown, type DropdownOption } from "@/components/ui";
import { t } from "@/lib/i18n";
import type { CalendarSyncStatus } from "../../shared/calendarSync";
import { exportCalendarIcs, readCalendarSync, revealExportedIcs, syncCalendarsNow } from "../calendarSync";
import { navigate } from "../router";
import "./activityExport.css";

type Action = "sync-all" | "sync-apple" | "sync-google" | "export-ics" | "settings";

const said = (e: unknown) => (e instanceof Error ? e.message : t("That didn't work."));

export function CalendarSyncMenu() {
  const [status, setStatus] = useState<CalendarSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "problem"; reveal?: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    void readCalendarSync().then((s) => { if (live) setStatus(s); }, () => undefined);
    return () => { live = false; };
  }, []);

  const appleReady = Boolean(status?.apple.connected && status?.apple.calendarId);
  const googleReady = Boolean(status?.google.connected && status?.google.calendarId);
  const bothReady = appleReady && googleReady;

  const options: DropdownOption<Action>[] = [];
  if (bothReady) options.push({ value: "sync-all", label: t("Sync Apple & Google Calendar") });
  if (appleReady) options.push({ value: "sync-apple", label: t("Sync Apple Calendar") });
  if (googleReady) options.push({ value: "sync-google", label: t("Sync Google Calendar") });
  options.push({ value: "export-ics", label: t("Export .ics file") });
  options.push({
    value: "settings",
    label: appleReady || googleReady ? t("Calendar sync settings…") : t("Connect Apple or Google Calendar…"),
  });

  const run = async (action: Action) => {
    if (action === "settings") {
      navigate("/connect#cn-calendars");
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      if (action === "export-ics") {
        const res = await exportCalendarIcs();
        if (res.saved) {
          const count = res.count ?? 0;
          setNote({
            text: count === 1
              ? t("Saved {file} (1 event).", { file: res.file ?? "" })
              : t("Saved {file} ({n} events).", { file: res.file ?? "", n: count }),
            tone: "ok",
            reveal: true,
          });
        }
      } else {
        const target = action === "sync-apple" ? "apple" : action === "sync-google" ? "google" : "all";
        const res = await syncCalendarsNow(target);
        setStatus(res.status);
        const errs: string[] = [];
        let created = 0;
        let updated = 0;
        let deleted = 0;
        for (const r of Object.values(res.results)) {
          if (!r) continue;
          if ("error" in r) errs.push(r.error);
          else { created += r.created; updated += r.updated; deleted += r.deleted; }
        }
        if (errs.length) {
          setNote({ text: errs[0], tone: "problem" });
        } else {
          const parts: string[] = [];
          if (created) parts.push(created === 1 ? t("1 added") : t("{n} added", { n: created }));
          if (updated) parts.push(updated === 1 ? t("1 updated") : t("{n} updated", { n: updated }));
          if (deleted) parts.push(deleted === 1 ? t("1 removed") : t("{n} removed", { n: deleted }));
          setNote({ text: parts.length ? t("Calendar synced: {summary}.", { summary: parts.join(" · ") }) : t("Calendar is up to date."), tone: "ok" });
        }
      }
    } catch (e) {
      setNote({ text: said(e), tone: "problem" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dropdown<Action>
        label={t("Calendar sync")}
        placeholder={busy ? t("Syncing…") : t("Sync calendar")}
        value={null}
        disabled={busy}
        options={options}
        onChange={(action) => void run(action)}
      />
      {note ? createPortal(
        <div className="ax-note" role={note.tone === "problem" ? "alert" : "status"} data-tone={note.tone}>
          <span>{note.text}</span>
          {note.reveal ? <button type="button" onClick={revealExportedIcs}>{t("Show in folder")}</button> : null}
          <button type="button" aria-label={t("Dismiss")} onClick={() => setNote(null)}>×</button>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
