// Connections' Calendars area: Apple Calendar (iCloud CalDAV), Google Calendar (OAuth 2.0) and .ics export / options.
// Credentials stay in the main process, encrypted with the OS keychain; nothing secret reaches this page.
import { useEffect, useState, type FormEvent } from "react";
import { ConnectArea, ConnectRow, Problem } from "@/app/(app)/connect/parts";
import { Button, Dropdown, Field, Switch } from "@/components/ui";
import type { Standing } from "@/lib/connections";
import { locale, msg, t } from "@/lib/i18n";
import type { CalendarSyncStatus, LookbackDays, SyncCounts } from "../../shared/calendarSync";
import {
  APPLE_APP_PASSWORD_URL, connectAppleCalendar, connectGoogleCalendar, createAppleCalendar, createGoogleCalendar,
  disconnectAppleCalendar, disconnectGoogleCalendar, exportCalendarIcs, GOOGLE_CLOUD_CREDENTIALS_URL,
  readCalendarSync, refreshAppleCalendars, refreshGoogleCalendars, revealExportedIcs, saveGoogleCredentials,
  setAppleCalendar, setGoogleCalendar, syncCalendarsNow, updateCalendarOptions,
} from "../calendarSync";

const CAL_ICON = "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM16 2v4M8 2v4M4 10h16";

const said = (e: unknown) => (e instanceof Error ? e.message : t("That didn't work."));

function formatSyncTime(iso: string | null): string {
  if (!iso) return t("Not synced yet");
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return t("Not synced yet");
  return new Intl.DateTimeFormat(locale("en-GB"), { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function formatCounts(counts: SyncCounts | null): string | null {
  if (!counts) return null;
  const parts: string[] = [];
  if (counts.created) parts.push(counts.created === 1 ? t("1 added") : t("{n} added", { n: counts.created }));
  if (counts.updated) parts.push(counts.updated === 1 ? t("1 updated") : t("{n} updated", { n: counts.updated }));
  if (counts.deleted) parts.push(counts.deleted === 1 ? t("1 removed") : t("{n} removed", { n: counts.deleted }));
  if (!parts.length) return t("Up to date ({n})", { n: counts.total });
  return parts.join(" · ");
}

export function CalendarArea() {
  const [state, setState] = useState<CalendarSyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void readCalendarSync().then(
      (next) => { if (live) { setState(next); setLoading(false); } },
      (e: unknown) => { if (live) { setProblem(said(e)); setLoading(false); } },
    );
    return () => { live = false; };
  }, [attempt]);

  const retry = () => {
    setLoading(true);
    setProblem(null);
    setAttempt((n) => n + 1);
  };

  // Honor /connect#cn-calendars jump from CalendarSyncMenu after lazy mount.
  useEffect(() => {
    if (location.hash !== "#cn-calendars") return;
    const frame = requestAnimationFrame(() => {
      document.getElementById("cn-calendars")?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // Poll while a background/auto sync is running so rows never stay stuck on "Syncing…".
  const syncing = Boolean(state?.apple.syncing || state?.google.syncing);
  useEffect(() => {
    if (!syncing) return;
    let live = true;
    const id = setInterval(() => {
      void readCalendarSync().then((next) => { if (live) setState(next); }, () => undefined);
    }, 1500);
    return () => { live = false; clearInterval(id); };
  }, [syncing]);

  const retryAction = problem && !state ? (
    <Button onClick={retry}>{t("Try again")}</Button>
  ) : undefined;

  return (
    <ConnectArea id="calendars" title={t("Calendars")} icon={CAL_ICON} action={retryAction}>
      <Problem text={problem} />
      <AppleCalendarRow state={state} loading={loading} onChange={setState} />
      <GoogleCalendarRow state={state} loading={loading} onChange={setState} />
      <CalendarOptionsRow state={state} loading={loading} onChange={setState} />
    </ConnectArea>
  );
}

type AppleAction = "connect" | "sync" | "create" | "refresh" | "select" | "disconnect";

function AppleCalendarRow({ state, loading, onChange }: { state: CalendarSyncStatus | null; loading: boolean; onChange: (next: CalendarSyncStatus) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busyAction, setBusyAction] = useState<AppleAction | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const busy = busyAction !== null;
  const apple = state?.apple;
  const connected = apple?.connected === true;
  const standing: Standing = !apple ? (loading ? "quiet" : "warn") : apple.lastError ? "warn" : connected ? "ok" : "off";
  const status = !apple
    ? (loading ? t("Checking…") : t("Needs attention"))
    : apple.syncing || busyAction === "sync" ? t("Syncing…")
    : apple.lastError ? t("Needs attention")
    : connected ? t("Connected")
    : t("Not connected");

  const run = async <T,>(action: AppleAction, work: () => Promise<T>, onDone?: (value: T) => void) => {
    setBusyAction(action);
    setProblem(null);
    setNote(null);
    try {
      const value = await work();
      onDone?.(value);
    } catch (e) {
      setProblem(said(e));
    } finally {
      setBusyAction(null);
    }
  };

  const connect = (e: FormEvent) => {
    e.preventDefault();
    void run("connect", () => connectAppleCalendar(email, password), (next) => {
      onChange(next);
      setPassword("");
      setNote(t("Connected to iCloud Calendar."));
    });
  };

  const sync = () => {
    void run("sync", () => syncCalendarsNow("apple"), (res) => {
      onChange(res.status);
      const r = res.results.apple;
      if (r && "error" in r) setProblem(r.error);
      else if (r) setNote(formatCounts(r));
    });
  };

  const disconnect = () => {
    void run("disconnect", disconnectAppleCalendar, (next) => {
      onChange(next);
      setConfirming(false);
      setNote(t("Apple Calendar disconnected."));
    });
  };

  return (
    <ConnectRow id="apple-calendar" mono="AC" hue="coral" name={t("Apple Calendar")} how={t("iCloud CalDAV")}
      standing={standing} status={status} busy={(loading && !apple) || busy || Boolean(apple?.syncing)}
      openLabel={connected ? t("Manage") : t("Set up")}>
      {connected && apple ? (
        <>
          <dl className="cn-rows">
            {apple.email ? <div><dt>{t("Apple ID")}</dt><dd>{apple.email}</dd></div> : null}
            <div>
              <dt>{t("Target calendar")}</dt>
              <dd>
                <Dropdown<string>
                  label={t("Target iCloud calendar")}
                  value={apple.calendarId}
                  placeholder={t("Choose a calendar")}
                  disabled={busy || !apple.calendars.length}
                  options={apple.calendars.map((c) => ({ value: c.id, label: c.name }))}
                  onChange={(id) => void run("select", () => setAppleCalendar(id), onChange)}
                />
              </dd>
            </div>
            <div><dt>{t("Last synced")}</dt><dd>{formatSyncTime(apple.lastSyncAt)}</dd></div>
            {apple.lastSyncCounts ? <div><dt>{t("Last result")}</dt><dd>{formatCounts(apple.lastSyncCounts)}</dd></div> : null}
          </dl>
          <Problem text={problem ?? apple.lastError} />
          {note ? <p role="status" className="cn-note">{note}</p> : null}
          {confirming ? (
            <div className="notice" role="alertdialog" aria-label={t("Disconnect")}>
              <span>{t("Disconnect Apple Calendar from this computer? Events already in iCloud stay there.")}</span>
              <span className="actions">
                <Button variant="ink" disabled={busy} onClick={disconnect}>{t("Disconnect")}</Button>
                <Button variant="plain" disabled={busy} onClick={() => setConfirming(false)}>{t("Cancel")}</Button>
              </span>
            </div>
          ) : (
            <div className="cn-card-actions">
              <Button variant="primary" disabled={busy || apple.syncing || !apple.calendarId} onClick={sync}>
                {busyAction === "sync" || apple.syncing ? t("Syncing…") : t("Sync now")}
              </Button>
              <Button disabled={busy} onClick={() => void run("create", () => createAppleCalendar("C-LINK"), (next) => { onChange(next); setNote(t("Created “C-LINK” calendar in iCloud.")); })}>
                {t("New C-LINK calendar")}
              </Button>
              <Button disabled={busy} onClick={() => void run("refresh", refreshAppleCalendars, onChange)}>{t("Refresh calendars")}</Button>
              <Button disabled={busy} onClick={() => { setProblem(null); setNote(null); setConfirming(true); }}>{t("Disconnect")}</Button>
            </div>
          )}
        </>
      ) : (
        <form className="cn-form" onSubmit={connect}>
          <label>
            {t("Apple ID email")}
            <Field type="email" autoComplete="username" required disabled={busy || !apple}
              placeholder="name@icloud.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>
            {t("App-specific password")}
            <Field type="password" autoComplete="off" spellCheck={false} required disabled={busy || !apple}
              placeholder="xxxx-xxxx-xxxx-xxxx" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <Problem text={problem ?? apple?.lastError} />
          {note ? <p role="status" className="cn-note">{note}</p> : null}
          <div className="cn-card-actions">
            <Button type="submit" variant="primary" disabled={busy || !apple || !email.trim() || !password.trim()}>
              {busyAction === "connect" ? t("Connecting…") : t("Connect")}
            </Button>
            <a className="cn-link" href={APPLE_APP_PASSWORD_URL} target="_blank" rel="noreferrer">{t("Create app-specific password")}</a>
          </div>
          <p className="cn-small">{t("Syncs directly with iCloud Calendar over CalDAV on macOS, Windows and Linux. Your app-specific password stays on this computer, sealed with its keychain.")}</p>
        </form>
      )}
    </ConnectRow>
  );
}

type GoogleAction = "save" | "connect" | "sync" | "create" | "refresh" | "select" | "disconnect";

function GoogleCalendarRow({ state, loading, onChange }: { state: CalendarSyncStatus | null; loading: boolean; onChange: (next: CalendarSyncStatus) => void }) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [editingCreds, setEditingCreds] = useState(false);
  const [busyAction, setBusyAction] = useState<GoogleAction | null>(null);
  const [confirmMode, setConfirmMode] = useState<"signout" | "remove" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const busy = busyAction !== null;
  const google = state?.google;
  const connected = google?.connected === true;
  const hasCreds = google?.hasCredentials === true;
  const half = hasCreds && !connected;
  const standing: Standing = !google ? (loading ? "quiet" : "warn") : google.lastError || half ? "warn" : connected ? "ok" : "off";
  const status = !google
    ? (loading ? t("Checking…") : t("Needs attention"))
    : google.syncing || busyAction === "sync" ? t("Syncing…")
    : google.lastError ? t("Needs attention")
    : connected ? t("Connected")
    : half ? t("Finish sign-in")
    : t("Not connected");

  const run = async <T,>(action: GoogleAction, work: () => Promise<T>, onDone?: (value: T) => void) => {
    setBusyAction(action);
    setProblem(null);
    setNote(null);
    try {
      const value = await work();
      onDone?.(value);
    } catch (e) {
      setProblem(said(e));
    } finally {
      setBusyAction(null);
    }
  };

  const saveCreds = (e: FormEvent) => {
    e.preventDefault();
    void run("save", () => saveGoogleCredentials(clientId, clientSecret), (next) => {
      onChange(next);
      setClientSecret("");
      setEditingCreds(false);
      setNote(t("Google OAuth credentials saved. Sign in to finish connecting."));
    });
  };

  const signIn = () => {
    void run("connect", connectGoogleCalendar, (next) => {
      onChange(next);
      setNote(t("Connected to Google Calendar."));
    });
  };

  const sync = () => {
    void run("sync", () => syncCalendarsNow("google"), (res) => {
      onChange(res.status);
      const r = res.results.google;
      if (r && "error" in r) setProblem(r.error);
      else if (r) setNote(formatCounts(r));
    });
  };

  const disconnect = (clearCredentials: boolean) => {
    void run("disconnect", () => disconnectGoogleCalendar(clearCredentials), (next) => {
      onChange(next);
      setEditingCreds(false);
      setConfirmMode(null);
      setNote(t("Google Calendar disconnected."));
    });
  };

  return (
    <ConnectRow id="google-calendar" mono="GC" hue="blue" name={t("Google Calendar")} how={t("Google OAuth")}
      standing={standing} status={status} busy={(loading && !google) || busy || Boolean(google?.syncing)}
      openLabel={connected ? t("Manage") : half ? t("Sign in") : t("Set up")}>
      {connected && google ? (
        <>
          <dl className="cn-rows">
            {google.email ? <div><dt>{t("Account")}</dt><dd>{google.email}</dd></div> : null}
            <div>
              <dt>{t("Target calendar")}</dt>
              <dd>
                <Dropdown<string>
                  label={t("Target Google Calendar")}
                  value={google.calendarId}
                  placeholder={t("Choose a calendar")}
                  disabled={busy || !google.calendars.length}
                  options={google.calendars.map((c) => ({ value: c.id, label: c.primary ? `${c.name} (${t("Primary")})` : c.name }))}
                  onChange={(id) => void run("select", () => setGoogleCalendar(id), onChange)}
                />
              </dd>
            </div>
            <div><dt>{t("Last synced")}</dt><dd>{formatSyncTime(google.lastSyncAt)}</dd></div>
            {google.lastSyncCounts ? <div><dt>{t("Last result")}</dt><dd>{formatCounts(google.lastSyncCounts)}</dd></div> : null}
          </dl>
          <Problem text={problem ?? google.lastError} />
          {note ? <p role="status" className="cn-note">{note}</p> : null}
          {confirmMode === "signout" ? (
            <div className="notice" role="alertdialog" aria-label={t("Sign out")}>
              <span>{t("Sign out of Google Calendar on this computer? Events already in Google Calendar stay there.")}</span>
              <span className="actions">
                <Button variant="ink" disabled={busy} onClick={() => disconnect(false)}>{t("Sign out")}</Button>
                <Button variant="plain" disabled={busy} onClick={() => setConfirmMode(null)}>{t("Cancel")}</Button>
              </span>
            </div>
          ) : (
            <div className="cn-card-actions">
              <Button variant="primary" disabled={busy || google.syncing || !google.calendarId} onClick={sync}>
                {busyAction === "sync" || google.syncing ? t("Syncing…") : t("Sync now")}
              </Button>
              <Button disabled={busy} onClick={() => void run("create", () => createGoogleCalendar("C-LINK"), (next) => { onChange(next); setNote(t("Created “C-LINK” calendar in Google Calendar.")); })}>
                {t("New C-LINK calendar")}
              </Button>
              <Button disabled={busy} onClick={() => void run("refresh", refreshGoogleCalendars, onChange)}>{t("Refresh calendars")}</Button>
              <Button disabled={busy} onClick={() => { setProblem(null); setNote(null); setConfirmMode("signout"); }}>{t("Sign out")}</Button>
            </div>
          )}
        </>
      ) : hasCreds && !editingCreds && google ? (
        <>
          <dl className="cn-rows">
            {google.clientId ? <div><dt>{t("Client ID")}</dt><dd>{google.clientId}</dd></div> : null}
          </dl>
          <Problem text={problem ?? google.lastError} />
          {note ? <p role="status" className="cn-note">{note}</p> : null}
          {confirmMode === "remove" ? (
            <div className="notice" role="alertdialog" aria-label={t("Remove credentials")}>
              <span>{t("Remove your Google Calendar sign-in and OAuth credentials from this computer? Events already in Google Calendar stay there.")}</span>
              <span className="actions">
                <Button variant="ink" disabled={busy} onClick={() => disconnect(true)}>{t("Remove credentials")}</Button>
                <Button variant="plain" disabled={busy} onClick={() => setConfirmMode(null)}>{t("Cancel")}</Button>
              </span>
            </div>
          ) : (
            <div className="cn-card-actions">
              <Button variant="primary" disabled={busy} onClick={signIn}>
                {busyAction === "connect" ? t("Signing in…") : t("Sign in with Google")}
              </Button>
              <Button disabled={busy} onClick={() => { setClientId(google.clientId ?? ""); setEditingCreds(true); }}>{t("Change credentials")}</Button>
              <Button disabled={busy} onClick={() => { setProblem(null); setNote(null); setConfirmMode("remove"); }}>{t("Remove credentials")}</Button>
            </div>
          )}
          <p className="cn-small">{t("Opens your browser to sign in with Google and returns to C-LINK automatically.")}</p>
        </>
      ) : (
        <form className="cn-form" onSubmit={saveCreds}>
          <label>
            {t("Google OAuth Client ID")}
            <Field type="text" autoComplete="off" spellCheck={false} required disabled={busy || !google}
              placeholder="1234567890-abc.apps.googleusercontent.com" value={clientId} onChange={(e) => setClientId(e.target.value)} />
          </label>
          <label>
            {t("Google OAuth Client Secret")}
            <Field type="password" autoComplete="off" spellCheck={false} required disabled={busy || !google}
              placeholder="GOCSPX-…" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} />
          </label>
          <Problem text={problem ?? google?.lastError} />
          {note ? <p role="status" className="cn-note">{note}</p> : null}
          <div className="cn-card-actions">
            <Button type="submit" variant="primary" disabled={busy || !google || !clientId.trim() || !clientSecret.trim()}>
              {busyAction === "save" ? t("Saving…") : t("Save credentials")}
            </Button>
            {hasCreds ? <Button disabled={busy} onClick={() => setEditingCreds(false)}>{t("Cancel")}</Button> : null}
            <a className="cn-link" href={GOOGLE_CLOUD_CREDENTIALS_URL} target="_blank" rel="noreferrer">{t("Open Google Cloud Console")}</a>
          </div>
          <p className="cn-small">{t("Create a Desktop app OAuth 2.0 client in Google Cloud Console and enable the Google Calendar API. Your credentials and tokens stay on this computer, sealed with its keychain.")}</p>
        </form>
      )}
    </ConnectRow>
  );
}

const LOOKBACK_OPTIONS: { value: string; label: string; days: LookbackDays }[] = [
  { value: "30", label: msg("Last 30 days"), days: 30 },
  { value: "90", label: msg("Last 90 days"), days: 90 },
  { value: "365", label: msg("Last year"), days: 365 },
  { value: "0", label: msg("All history"), days: 0 },
];

function CalendarOptionsRow({ state, loading, onChange }: { state: CalendarSyncStatus | null; loading: boolean; onChange: (next: CalendarSyncStatus) => void }) {
  const [busyAction, setBusyAction] = useState<"option" | "export" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);

  const busy = busyAction !== null;
  const opts = state?.options;
  const anyConnected = Boolean(state?.apple.connected || state?.google.connected);

  const toggle = (patch: Partial<NonNullable<typeof opts>>) => {
    setBusyAction("option");
    setProblem(null);
    updateCalendarOptions(patch)
      .then(onChange, (e: unknown) => setProblem(said(e)))
      .finally(() => setBusyAction(null));
  };

  const doExport = async () => {
    setBusyAction("export");
    setProblem(null);
    setExported(null);
    try {
      const res = await exportCalendarIcs();
      if (res.saved) {
        const count = res.count ?? 0;
        setExported(
          count === 1
            ? t("Saved {file} (1 event).", { file: res.file ?? "" })
            : t("Saved {file} ({n} events).", { file: res.file ?? "", n: count }),
        );
      }
    } catch (e) {
      setProblem(said(e));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <ConnectRow id="calendar-options" mono="IC" hue="mint" name={t("Calendar export & sync options")} how={t(".ics & preferences")}
      standing={!state && !loading ? "warn" : anyConnected ? "ok" : "quiet"}
      status={!state ? (loading ? t("Checking…") : t("Needs attention")) : state.itemCount === 1 ? t("1 event") : t("{n} events", { n: state.itemCount })}
      busy={(loading && !state) || busy} openLabel={t("Manage")}>
      {opts ? (
        <>
          <dl className="cn-rows">
            <div className="cn-row-switch">
              <dt>{t("Sync planned workouts")}</dt>
              <dd><Switch label={t("Sync planned workouts")} checked={opts.includePlanned} disabled={busy} onChange={(includePlanned) => toggle({ includePlanned })} /></dd>
            </div>
            <div className="cn-row-switch">
              <dt>{t("Sync completed activities")}</dt>
              <dd><Switch label={t("Sync completed activities")} checked={opts.includeCompleted} disabled={busy} onChange={(includeCompleted) => toggle({ includeCompleted })} /></dd>
            </div>
            <div className="cn-row-switch">
              <dt>{t("Auto-sync when workouts change")}</dt>
              <dd><Switch label={t("Auto-sync when workouts change")} checked={opts.autoSync} disabled={busy} onChange={(autoSync) => toggle({ autoSync })} /></dd>
            </div>
            <div>
              <dt>{t("History window")}</dt>
              <dd>
                <Dropdown<string>
                  label={t("History window")}
                  value={String(opts.lookbackDays)}
                  disabled={busy}
                  options={LOOKBACK_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) }))}
                  onChange={(v) => {
                    const picked = LOOKBACK_OPTIONS.find((o) => o.value === v);
                    if (picked) toggle({ lookbackDays: picked.days });
                  }}
                />
              </dd>
            </div>
          </dl>
          <Problem text={problem} />
          {exported ? (
            <p role="status" className="cn-note">
              {exported}{" "}
              <button type="button" className="cn-quiet" onClick={revealExportedIcs}>{t("Show in folder")}</button>
            </p>
          ) : null}
          <div className="cn-card-actions">
            <Button disabled={busy} onClick={() => void doExport()}>{busyAction === "export" ? t("Exporting…") : t("Export .ics file")}</Button>
          </div>
        </>
      ) : null}
    </ConnectRow>
  );
}
