// Local mode on the Watch page: the switch in the device card, the "are you sure?" and pairing dialogs, and the
// cards the page gains once the watch is paired to this computer (design: "Local mode" row on the C-LINK design canvas).
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, Card, Dropdown, Field, Select, Switch } from "@/components/ui";
import { hubSignOut, useHubSession } from "@/data/hub";
import { dataMode, readSettings, setDataMode } from "../settings";
import { navigate } from "../router";
import {
  AUTO_SYNC, autoSyncLabel, backUpWatchKey, cancelWatch, cancelWatchKeyRestore, chooseWatchKeyBackup, disconnectWatch, forgetWatchKey, restoreWatchKey, pairWatch, ringWatch, scanWatches, setAutoSync, stepLabel, syncWatch, unpairWatch,
  useMinute, useWatchLink, watchSignIn, whenSynced, WatchLinkProblem, type KeyFacts, type Region, type WatchStatus,
} from "../watchLink";
import { ImportPaused } from "./ImportPaused";
import { LocalWatchSettings, WatchFacesCard, WeatherRow } from "./LocalWatchSettings";
import { locale, msg, t, tx } from "@/lib/i18n";
import "../pages/settings.css";
import "./localMode.css";

const said = (e: unknown) => (e instanceof Error ? e.message : t("That didn't work."));

function useMode() {
  const mode = useSyncExternalStore(dataMode.subscribe, dataMode.get);
  useEffect(() => { if (dataMode.get() === null) readSettings().catch(() => undefined); }, []);
  return mode;
}

const Icon = ({ d, size = 18 }: { d: string; size?: number }) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d={d} /></svg>
);
const I = {
  laptop: "M4 6h16v10H4zM2 19h20",
  bluetooth: "M7 7l10 10-5 4V3l5 4L7 17",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z",
  phoneOff: "M8 3h8v18H8zM3 3l18 18",
  alert: "M12 4l9 16H3zM12 10v4M12 17h.01",
  check: "M5 12l4 4 10-10",
  act: "M3 12h4l3-8 4 16 3-8h4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  heart: "M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5a4 4 0 0 1 7 2.5c0 5.5-7 10-7 10z",
  send: "M4 12l16-8-6 16-2-6z",
  clock: "M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16zM12 8v4l3 2",
  key: "M15 7a4 4 0 1 1-3.9 4.9L4 19v-3h3v-3h3l1.1-1.1A4 4 0 0 1 15 7z",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
};

/* ───────────── In the device card ───────────── */

/** Off: the switch that asks first. On: how the watch is linked, Sync now and auto-sync. */
export function LocalModePanel() {
  const mode = useMode();
  const status = useWatchLink();
  const [asking, setAsking] = useState(false);
  // Settings sends here with ?pair=1 once Local mode is on.
  const [pairing, setPairing] = useState(() => new URLSearchParams(window.location.search).has("pair"));
  const local = mode === "localOnly";

  if (!local || !status?.paired) {
    return (
      <>
        <div className="lm-toggle">
          <span className="lm-toggle-icon"><Icon d={I.laptop} size={20} /></span>
          <span className="lm-toggle-text">
            <strong>{t("Local mode")}</strong>
            <span>{local ? t("On. Pair your watch to sync it with this computer.") : t("Pair the watch to this computer instead of your phone")}</span>
          </span>
          {local
            ? <Button variant="primary" onClick={() => setPairing(true)}>{t("Pair watch")}</Button>
            : <Switch label={t("Local mode")} checked={asking} onChange={(on) => setAsking(on)} />}
        </div>
        {asking ? <TurnOnDialog onCancel={() => setAsking(false)} onDone={() => { setAsking(false); setPairing(true); }} /> : null}
        {pairing ? <PairDialog onClose={() => setPairing(false)} /> : null}
      </>
    );
  }
  return <LinkedPanel status={status} />;
}

function LinkedPanel({ status }: { status: WatchStatus }) {
  const now = useMinute();
  const [problem, setProblem] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const syncing = status.busy === "syncing" || status.busy === "connecting";
  const percent = status.step?.percent;
  const run = (work: () => Promise<unknown>) => { setProblem(null); work().catch((e: unknown) => setProblem(said(e))); };
  const busy = !!status.busy;
  const synced = status.lastSync ? t("Synced {when}", { when: whenSynced(status.lastSync.at, now) }) : t("Not synced yet");
  return (
    <div className="lm-linked">
      <div className="lm-status" role="status">
        <Bars on={status.connected ? 3 : 0} />
        <b>{status.connected ? t("Connected") : t("Not connected")}</b>
        <span className="lm-dot" aria-hidden="true">·</span>
        <span>{synced}</span>
        <span className="lm-mode" title={t("Paired to this computer. Changes go to the watch as you make them.")}><Icon d={I.laptop} size={13} />{t("Local mode")}</span>
      </div>
      <div className="lm-actions">
        {!status.keySaved && !status.connected ? <Button variant="primary" onClick={() => setSigningIn(true)}>{t("Sign in to COROS")}</Button> : <Button variant="primary" className="lm-sync" disabled={busy} onClick={() => run(syncWatch)}>
          {syncing ? `${stepLabel(status.step)}…${percent != null ? ` ${percent}%` : ""}` : status.connected ? t("Sync now") : t("Connect and sync")}
          {syncing && percent != null ? <span className="lm-sync-meter" style={{ width: `${percent}%` }} /> : null}
        </Button>}
        {syncing
          ? <Button onClick={() => run(cancelWatch)}>{t("Cancel")}</Button>
          : status.connected ? <Button disabled={busy} onClick={() => run(disconnectWatch)}>{t("Disconnect")}</Button> : null}
        <span className="lm-auto">{t("Auto-sync")}
          <Dropdown small label={t("Auto-sync")} value={status.autoSyncMinutes} options={AUTO_SYNC.map((m) => ({ value: m as number, label: autoSyncLabel(m) }))}
            onChange={(m) => run(() => setAutoSync(m))} />
        </span>
      </div>
      {problem || status.problem ? <p className="lm-problem" role="alert">{problem ?? status.problem}</p> : null}
      <ImportPaused />
      {signingIn ? <PairDialog keyOnly onClose={() => { setSigningIn(false); }} onKey={() => { setSigningIn(false); run(syncWatch); }} /> : null}
    </div>
  );
}

const Bars = ({ on }: { on: number }) => (
  <span className="lm-bars" aria-hidden="true">{[1, 2, 3, 4].map((k) => <i key={k} data-off={k > on ? "" : undefined} />)}</span>
);

/* ───────────── Dialogs ───────────── */

function Dialog({ label, children }: { label: string; children: ReactNode }) {
  // On <body>: inside the Watch hero the card's animation made a stacking context, so later cards painted over the dialog.
  return createPortal(
    <div className="lm-scrim">
      <div className="lm-dialog" role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>,
    document.body,
  );
}

/** "Turn on Local mode?" Asked before anything changes; Cancel leaves everything as it was. */
export function TurnOnDialog({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
  const status = useWatchLink();
  const hub = useHubSession();
  const [signOut, setSignOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  const turnOn = async () => {
    setBusy(true); setProblem(null);
    try {
      await setDataMode("localOnly");
      if (signOut) await hubSignOut();
      onDone();
    } catch (e) { setProblem(said(e)); setBusy(false); }
  };
  return (
    <Dialog label={t("Turn on Local mode?")}>
      <div className="lm-pair-art" aria-hidden="true"><span className="lm-mini-watch" /><span className="lm-dots"><i /><i /><i /></span><span className="lm-mini-mac" /></div>
      <h2>{t("Turn on Local mode?")}</h2>
      <p>{t("This pairs your watch to this computer, which becomes its main device. C-LINK on your phone keeps working by syncing with this computer.")}</p>
      <ul className="lm-list">
        <li><span className="lm-ico" data-hue="mint"><Icon d={I.bluetooth} size={16} /></span><span>{t("The watch syncs activities, sleep and health with this computer over Bluetooth.")}</span></li>
        <li><span className="lm-ico" data-hue="mint"><Icon d={I.shield} size={16} /></span><span>{t("Nothing is uploaded to COROS, except watch faces you send.")}</span></li>
        <li><span className="lm-ico" data-hue="gold"><Icon d={I.phoneOff} size={16} /></span><span>{t("The COROS app stops syncing with this watch. Turn off the watch's Wi-Fi too.")}</span></li>
        <li><span className="lm-ico" data-hue="gold"><Icon d={I.alert} size={16} /></span><span>{t("Strava and TrainingPeaks stop getting activities through COROS, and firmware updates stop.")}</span></li>
      </ul>
      {hub?.state === "signedIn" ? (
        <div className="lm-option">
          <span className="lm-row-text"><strong>{t("Sign out of COROS on this computer")}</strong><span>{t("The watch key stays, so the watch still connects.")}</span></span>
          <Switch label={t("Sign out of COROS on this computer")} checked={signOut} onChange={setSignOut} />
        </div>
      ) : null}
      <span className="lm-key">
        {status?.keySaved
          ? <><span className="lm-done"><Icon d={I.check} size={14} />{t("Watch key saved")}</span>{status.account ? t("from {account}", { account: status.account }) : null}</>
          : t("Next, you sign in to COROS once to get your watch key.")}
      </span>
      {status && !status.available ? <p className="lm-problem" role="alert">{t("Pairing a watch needs C-LINK's Bluetooth helper, which this copy doesn't have.")}</p> : null}
      {problem ? <p className="lm-problem" role="alert">{problem}</p> : null}
      <div className="lm-dialog-actions">
        <Button onClick={onCancel} disabled={busy}>{t("Cancel")}</Button>
        <Button variant="primary" onClick={() => void turnOn()} disabled={busy}>{t("Turn on and pair")}</Button>
      </div>
    </Dialog>
  );
}

const REGIONS: { value: Region; label: string }[] = [
  { value: "us", label: msg("Global") }, { value: "eu", label: msg("Europe") }, { value: "sg", label: msg("Singapore") }, { value: "cn", label: msg("China") },
];
const guessRegion = (): Region => {
  const country = (navigator.language.split("-")[1] ?? "").toUpperCase();
  if (["CN", "HK", "MO", "TW"].includes(country)) return "cn";
  if (country && !["US", "CA", "MX"].includes(country)) return "eu";
  return "us";
};

/**
 * Watch key, then find the watch, then connect. Closing it leaves Local mode on, to pair later. With `keyOnly` a watch
 * already paired only needs its key again (a computer without a keychain, after a restart): `onKey` once it is here.
 */
export function PairDialog({ onClose, keyOnly, onKey }: { onClose: () => void; keyOnly?: boolean; onKey?: () => void }) {
  const status = useWatchLink();
  const [problem, setProblem] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [region, setRegion] = useState<Region>(guessRegion);
  const [conflict, setConflict] = useState(false);
  const [paired, setPaired] = useState(false);
  const [restoring, setRestoring] = useState(false);
  // A request from here still under way: its buttons stay off until it answers, whatever the status says.
  const [working, setWorking] = useState(false);
  // Cancel on the Connect step: the connection it stops then fails with "Stopped.", which isn't a problem to show.
  const cancelled = useRef(false);
  const keySaved = !!status?.keySaved;
  const busy = status?.busy ?? null;
  const step = !keySaved ? "key" : paired ? "done" : busy === "connecting" ? "connect" : "find";

  const run = (work: () => Promise<unknown>) => {
    setProblem(null); setWorking(true); cancelled.current = false;
    return work().catch((e: unknown) => { if (!cancelled.current) setProblem(said(e)); throw e; }).finally(() => setWorking(false));
  };
  // The find step opening with no watch found yet: look for watches. After a failed connection the watch is still
  // listed, and a search then would only hold the link for 8 s while the athlete tries again; Search again is there.
  useEffect(() => {
    if (keyOnly) { if (keySaved) onKey?.(); return; }
    if (step === "find" && !status?.found.length && !status?.busy) scanWatches().catch((e: unknown) => setProblem(said(e)));
    // Only when the step changes: a search ending (found, busy) mustn't start another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  const cancel = () => { cancelled.current = true; setProblem(null); void cancelWatch().catch(() => undefined); };

  const signIn = () => void run(() => watchSignIn(email.trim(), password, region, conflict)).then(() => setPassword(""), (e: unknown) => {
    if (said(e).includes("signed in somewhere else")) setConflict(true);
  });
  const pair = (name: string) => void run(() => pairWatch(name)).then(() => setPaired(true), () => undefined);
  const yours = status?.found.find((f) => f.name === status.paired?.name);

  return (
    <Dialog label={keyOnly ? t("Get your watch key") : t("Pair your watch")}>
      {keyOnly ? null : <div className="lm-steps" aria-label={tx("process", "Steps")}>
        <span data-on="">{t("Watch key")}</span><span data-on={step !== "key" ? "" : undefined}>{t("Find the watch")}</span><span data-on={step === "connect" || step === "done" ? "" : undefined}>{t("Connect")}</span>
      </div>}
      {step === "key" && restoring ? <KeyRestore inDialog onBack={() => setRestoring(false)} onClose={onClose} /> : null}
      {step === "key" && !restoring ? (<>
        <h2>{t("Get your watch key")}</h2>
        <p>{status?.keychain === false
          ? t("The watch only answers to your COROS account's key. This computer has no keychain, so C-LINK keeps the key until you quit and asks you to sign in again next time.")
          : t("The watch only answers to your COROS account's key. Sign in to COROS once and C-LINK keeps just the key, sealed on this computer.")}</p>
        <form className="lm-form" onSubmit={(e) => { e.preventDefault(); signIn(); }}>
          <label className="set-label">{t("COROS email")}<Field type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label className="set-label">{t("Password")}<Field type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label className="set-label">{t("Region")}<Select field value={region} onChange={(e) => setRegion(e.target.value as Region)}>{REGIONS.map((r) => <option key={r.value} value={r.value}>{t(r.label)}</option>)}</Select></label>
          {conflict ? <p className="lm-ask-note">{t("Your COROS account is signed in somewhere else, maybe the COROS app. Continuing may sign it out there.")}</p> : null}
          <div className="lm-dialog-actions">
            <button type="button" className="set-link lm-actions-start" onClick={() => { setProblem(null); setRestoring(true); }}>{t("Restore from a backup")}</button>
            <Button onClick={onClose}>{t("Later")}</Button>
            <Button variant="primary" type="submit" disabled={busy === "signingIn" || !email || !password}>{busy === "signingIn" ? t("Signing in…") : conflict ? t("Continue anyway") : t("Sign in")}</Button>
          </div>
        </form>
      </>) : null}
      {step === "find" && !keyOnly ? (<>
        <h2>{t("Pair your watch")}</h2>
        <p>{t("Keep the watch next to this computer and close the COROS app on your phone.")}</p>
        <div className="lm-near">
          {(status?.found ?? []).map((w) => (
            <div key={w.name} className="lm-near-row" data-best={w === (yours ?? status?.found[0]) ? "" : undefined}>
              <span className="lm-near-face" aria-hidden="true" />
              <span className="lm-row-text"><strong>{w.display}</strong><span>{w.connected ? t("Connected to this computer") : signal(w.rssi)}</span></span>
              <Bars on={bars(w.rssi)} />
              <Button variant={w === (yours ?? status?.found[0]) ? "primary" : "glass"} disabled={!!busy || working} onClick={() => pair(w.name)}>{t("Pair")}</Button>
            </div>
          ))}
          {!busy && status && !status.found.length ? <p className="lm-quiet">{t("No watch found. Wake the watch, keep it close, and search again.")}</p> : null}
        </div>
        <div className="lm-search">
          <span className="lm-quiet">{busy === "scanning" ? <><span className="lm-dots" aria-hidden="true"><i /><i /><i /></span> {t("Looking for watches nearby")}</> : null}</span>
          <span className="lm-actions"><button type="button" className="set-link" disabled={!!busy || working} onClick={() => void run(scanWatches).catch(() => undefined)}>{t("Search again")}</button><Button onClick={onClose}>{t("Later")}</Button></span>
        </div>
      </>) : null}
      {step === "connect" ? (<>
        <h2>{t("Connecting to your watch")}</h2>
        <p>{t("Signing in to the watch with your watch key. Keep it close.")}</p>
        <div className="lm-progress" role="status"><div className="lm-progress-head"><span>{stepLabel(status?.step ?? null)}</span></div><span className="lm-step-bar" aria-hidden="true"><i className="lm-indeterminate" /></span></div>
        <div className="lm-dialog-actions"><Button onClick={cancel}>{t("Cancel")}</Button></div>
      </>) : null}
      {step === "done" ? (<>
        <h2>{t("Paired")}</h2>
        <p>{t("The watch is paired to this computer. The first sync is under way: activities, sleep and health come in as it reads them.")}</p>
        <div className="lm-dialog-actions"><Button variant="primary" onClick={onClose}>{t("Done")}</Button></div>
      </>) : null}
      {problem ? <p className="lm-problem" role="alert">{problem}</p> : null}
    </Dialog>
  );
}

/**
 * A watch key backup (`.coroswatchkey`, from C-LINK or CorosLink) and its passphrase: the pairing dialog's other way
 * to the key (`inDialog`), and the Watch key card's Restore. A different key already saved is replaced only after the
 * athlete has seen both.
 */
function KeyRestore({ inDialog, onBack, onClose, onDone }: { inDialog?: boolean; onBack?: () => void; onClose: () => void; onDone?: (note: string) => void }) {
  const [chosen, setChosen] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<{ saved: KeyFacts; backup: KeyFacts } | null>(null);
  // Leaving drops the chosen file in the app too.
  useEffect(() => () => { void cancelWatchKeyRestore().catch(() => undefined); }, []);
  const run = (work: () => Promise<unknown>) => { setProblem(null); setWorking(true); void work().catch((e: unknown) => setProblem(said(e))).finally(() => setWorking(false)); };
  const choose = () => run(async () => { setReplacing(null); const answer = await chooseWatchKeyBackup(); setChosen(answer.keyBackup === "chosen"); setPassphrase(""); });
  // In the dialog, once restored the status says a key is saved and the dialog moves on to finding the watch.
  const restore = (replace = false) => run(async () => {
    try {
      const answer = await restoreWatchKey(passphrase, replace);
      setPassphrase(""); setReplacing(null);
      onDone?.(answer.keyBackup === "same" ? t("This watch key is already saved.") : t("Watch key restored."));
    } catch (error) {
      if (error instanceof WatchLinkProblem && error.replace) { setReplacing(error.replace); return; }
      throw error;
    }
  });
  const describe = (k: KeyFacts) => t("Key {id}, {account}", { id: k.id ?? t("unknown"), account: k.account ?? t("unknown account") });
  return (<>
    {inDialog ? <><h2>{t("Restore your watch key")}</h2><p>{t("Pick a watch key backup made in C-LINK or CorosLink, then type the passphrase it was saved with. No COROS sign-in needed.")}</p></> : null}
    <form className={inDialog ? "lm-form" : "lm-form lm-key-form"} aria-label={t("Restore watch key")} onSubmit={(e) => { e.preventDefault(); if (chosen && passphrase) restore(); }}>
      {inDialog ? null : <p className="lm-quiet">{t("Pick a watch key backup made in C-LINK or CorosLink, then type the passphrase it was saved with. No COROS sign-in needed.")}</p>}
      <div className="lm-option">
        <span className="lm-ico" data-hue="violet"><Icon d={I.key} /></span>
        <span className="lm-row-text"><strong>{t("Backup file")}</strong><span>{chosen ? t("File chosen") : t("None chosen")}</span></span>
        <span className="lm-row-end"><Button disabled={working} onClick={choose}>{chosen ? t("Choose another…") : t("Choose backup…")}</Button></span>
      </div>
      {chosen ? <label className="set-label">{t("Backup passphrase")}<Field type="password" autoComplete="off" autoFocus value={passphrase} onChange={(e) => { setPassphrase(e.target.value); setReplacing(null); }} /></label> : null}
      {replacing ? (
        <div className="lm-ask-note" role="alert">
          <strong>{t("Replace the saved watch key?")}</strong>
          <p>{t("Saved now: {key}.", { key: describe(replacing.saved) })}<br />{t("In the backup: {key}.", { key: describe(replacing.backup) })}</p>
          <p>{t("The watch stays paired and signs in with the restored key next time.")}</p>
        </div>
      ) : null}
      <div className="lm-dialog-actions">
        {onBack ? <button type="button" className="set-link lm-actions-start" onClick={onBack}>{t("Sign in to COROS instead")}</button> : null}
        <Button onClick={onClose}>{inDialog ? t("Later") : t("Cancel")}</Button>
        {replacing
          ? <Button variant="primary" className="lm-danger" disabled={working} onClick={() => restore(true)}>{t("Replace watch key")}</Button>
          : <Button variant="primary" type="submit" disabled={working || !chosen || !passphrase}>{working && chosen ? t("Restoring…") : t("Restore")}</Button>}
      </div>
    </form>
    {problem ? <p className="lm-problem" role="alert">{problem}</p> : null}
  </>);
}

/** The Watch key card's backup form: a passphrase typed twice, then a native save dialog. */
function KeyBackupForm({ onDone }: { onDone: (note: string | null) => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [again, setAgain] = useState("");
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const short = passphrase.length < 8, differs = !!again && again !== passphrase;
  const save = () => {
    setProblem(null); setWorking(true);
    backUpWatchKey(passphrase).then((answer) => { if (answer.keyBackup === "saved") onDone(t("Watch key backup saved. Keep the passphrase somewhere safe: without it the file can't be opened.")); },
      (e: unknown) => setProblem(said(e))).finally(() => setWorking(false));
  };
  return (
    <form className="lm-form lm-key-form" aria-label={t("Back up watch key")} onSubmit={(e) => { e.preventDefault(); if (!short && again === passphrase) save(); }}>
      <p className="lm-quiet">{t("The backup restores the key on this or another computer, in C-LINK or CorosLink, without signing in to COROS. Anyone with the file and the passphrase can sign in to your watch.")}</p>
      <label className="set-label">{t("Passphrase")}<Field type="password" autoComplete="new-password" autoFocus value={passphrase} onChange={(e) => setPassphrase(e.target.value)} /></label>
      <label className="set-label">{t("Passphrase again")}<Field type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
      {passphrase && short ? <p className="lm-quiet">{t("At least {n} characters.", { n: 8 })}</p> : differs ? <p className="lm-quiet">{t("The passphrases don't match.")}</p> : null}
      <div className="lm-dialog-actions">
        <Button onClick={() => onDone(null)}>{t("Cancel")}</Button>
        <Button variant="primary" type="submit" disabled={working || short || again !== passphrase}>{working ? t("Saving…") : t("Save backup…")}</Button>
      </div>
      {problem ? <p className="lm-problem" role="alert">{problem}</p> : null}
    </form>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(locale("en-GB"), { dateStyle: "medium", timeStyle: "short" });

/**
 * The saved watch key, as CorosLink's panel showed it: the account, when it was saved, the last watch that took it, its
 * key ID (what the watch reports, to tell whether they match), and back up, restore and remove. Shown in Local mode
 * whenever a key is saved, paired or not.
 */
function WatchKeyCard({ status }: { status: WatchStatus }) {
  const [form, setForm] = useState<null | "backup" | "restore" | "remove">(null);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const key = status.key;
  const open = (next: typeof form) => { setNote(null); setProblem(null); setForm(next); };
  const done = (text: string | null) => { setForm(null); setNote(text); };
  const remove = () => { setProblem(null); forgetWatchKey().then(() => setForm(null), (e: unknown) => setProblem(said(e))); };
  const facts: [string, string][] = [
    [t("Account"), status.account ?? t("Unknown")],
    [tx("watchKey", "Saved"), key ? when(key.savedAt) : t("Unknown")],
    [t("Last used"), key?.lastUsed ? `${key.lastUsed.watch.replace(/\s+[A-F0-9]{6}$/i, "")} · ${when(key.lastUsed.at)}` : t("Not yet")],
    [t("Key ID"), key?.id ?? t("Unknown")],
  ];
  return (
    <Card className="wa-card lm-w12" aria-label={t("Watch key")}>
      <h2>{t("Watch key")}</h2>
      <p className="lm-quiet">{status.keychain ? t("Saved on this computer. It doesn't expire.") : t("Kept until you quit C-LINK, because this computer has no keychain. Back it up to restore it next time.")}</p>
      <dl className="lm-facts">
        {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <p className="lm-quiet">{t("It stops working if you pair or reset your watch in the COROS app. Remove it here and pair again to get the new key.")}</p>
      {note ? <p className="lm-done" role="status"><Icon d={I.check} size={14} />{note}</p> : null}
      {form === null ? (
        <div className="lm-key-actions">
          <Button onClick={() => open("backup")}>{t("Back up watch key")}</Button>
          <Button disabled={!!status.busy} onClick={() => open("restore")}>{t("Restore watch key…")}</Button>
          <Button onClick={() => open("remove")}>{t("Remove watch key")}</Button>
        </div>
      ) : null}
      {form === "backup" ? <KeyBackupForm onDone={done} /> : null}
      {form === "restore" ? <KeyRestore onClose={() => setForm(null)} onDone={done} /> : null}
      {form === "remove" ? (
        <div className="lm-key-form">
          <p className="lm-quiet">{status.paired ? t("Removing the key also unpairs the watch. To use it here again, sign in to COROS or restore a backup.") : t("To use a watch here again, sign in to COROS or restore a backup.")}</p>
          <div className="lm-key-actions">
            <Button onClick={() => setForm(null)}>{tx("key", "Keep it")}</Button>
            <Button className="lm-danger" onClick={remove}>{status.paired ? t("Forget key and unpair") : t("Remove watch key")}</Button>
          </div>
        </div>
      ) : null}
      {problem ? <p className="lm-problem" role="alert">{problem}</p> : null}
    </Card>
  );
}

const bars = (rssi?: number) => (rssi == null ? 2 : rssi > -60 ? 4 : rssi > -72 ? 3 : rssi > -84 ? 2 : 1);
const SIGNAL = ["", msg("Weak signal"), msg("Fair signal"), msg("Good signal"), msg("Strong signal")];
const signal = (rssi?: number) => t(SIGNAL[bars(rssi)]);

/* ───────────── Cards ───────────── */

/** Last sync and what's on this computer, above the watch's settings. Only in Local mode with a watch paired. */
export function LocalModeCards() {
  const mode = useMode();
  const status = useWatchLink();
  const now = useMinute();
  if (mode !== "localOnly" || !status?.paired) return null;
  const last = status.lastSync;
  const syncing = status.busy === "syncing";
  const rows = syncing
    ? [{ icon: I.act, hue: "mint", name: stepLabel(status.step), detail: status.step?.percent != null ? `${status.step.percent}%` : "", value: "" }]
    : last ? [
      { icon: I.act, hue: "mint", name: t("Activities"), detail: t("{n} on the watch", { n: last.workouts }), value: last.newActivities ? t("{n} new", { n: last.newActivities }) : t("None new") },
      { icon: I.moon, hue: "violet", name: t("Sleep"), detail: t("From the watch's daily history"), value: last.nights === 1 ? t("1 night") : t("{n} nights", { n: last.nights }) },
      { icon: I.heart, hue: "blue", name: t("Health"), detail: t("Steps, resting HR, HRV, stress"), value: last.healthDays === 1 ? t("1 day") : t("{n} days", { n: last.healthDays }) },
      ...(last.applied || last.refused ? [{ icon: I.send, hue: "gold", name: t("To the watch"), detail: last.refused ? t("{n} the watch didn't take", { n: last.refused }) : t("Goals, alarms and satellite systems"), value: t("{n} sent", { n: last.applied }) }] : []),
    ] : [];
  return (
    <>
      <Card className="wa-card wa-w7" aria-label={t("Last sync")}>
        <div className="wa-alarms-head"><h2>{syncing ? t("Syncing") : t("Last sync")}</h2>{last && !syncing ? <span className="lm-quiet">{whenSynced(last.at, now)}</span> : null}</div>
        {rows.length ? (
          <div className="lm-rows">
            {rows.map((r) => (
              <div key={r.name} className="lm-row">
                <span className="lm-ico" data-hue={r.hue}><Icon d={r.icon} /></span>
                <span className="lm-row-text"><strong>{r.name}</strong>{r.detail ? <span>{r.detail}</span> : null}</span>
                {r.value ? <span className="lm-row-end"><b>{r.value}</b></span> : null}
              </div>
            ))}
          </div>
        ) : <p className="lm-quiet">{t("Not synced yet.")}</p>}
        {last?.problems.length && !syncing ? <p className="lm-quiet">{t("Not read this time: {parts}. The next sync tries again.", { parts: last.problems.map((p) => p.split(":")[0]).join(", ") })}</p> : null}
      </Card>
      <Card className="wa-card wa-w5" aria-label={t("On this computer")}>
        <h2>{t("On this computer")}</h2>
        <div className="set-figures">
          <div className="set-figure"><span>{t("Activities")}</span><strong className="num">{status.onComputer?.activities.toLocaleString(locale("en-GB")) ?? "—"}</strong></div>
          <div className="set-figure"><span>{t("Days of health")}</span><strong className="num">{status.onComputer?.healthDays.toLocaleString(locale("en-GB")) ?? "—"}</strong></div>
          <div className="set-figure"><span>{t("Nights of sleep")}</span><strong className="num">{status.onComputer?.nights.toLocaleString(locale("en-GB")) ?? "—"}</strong></div>
        </div>
        <p className="lm-quiet">{t("Each workout's FIT file is kept as the watch recorded it.")}</p>
      </Card>
    </>
  );
}

/** Under the page's own cards: the watch's settings and training profile, the watch tools (find the watch, the clock
 * and Local mode itself), then the watch key. */
export function LocalModeTools() {
  const mode = useMode();
  const status = useWatchLink();
  const [problem, setProblem] = useState<string | null>(null);
  const [ringing, setRinging] = useState<"sending" | "sent" | null>(null);
  if (mode !== "localOnly" || !status) return null;
  // No watch paired yet, but a key saved: the key's card alone.
  if (!status.paired) return status.keySaved ? <WatchKeyCard status={status} /> : null;
  const run = (work: () => Promise<unknown>) => { setProblem(null); work().catch((e: unknown) => setProblem(said(e))); };
  const ring = () => {
    setProblem(null); setRinging("sending");
    ringWatch().then(() => setRinging("sent"), (e: unknown) => { setRinging(null); setProblem(said(e)); });
  };
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <>
    <LocalWatchSettings />
    <WatchFacesCard />
    <Card className="wa-card lm-w12" aria-label={t("Watch tools")}>
      <h2>{t("Watch tools")}</h2>
      <div className="lm-rows">
        <WeatherRow status={status} />
        <div className="lm-row">
          <span className="lm-ico" data-hue="gold"><Icon d={I.bell} /></span>
          <span className="lm-row-text"><strong>{t("Find my watch")}</strong><span>{ringing === "sent" ? t("Ringing. Press Back on the watch to stop it.") : t("Rings until you press Back on the watch")}</span></span>
          <span className="lm-row-end"><Button disabled={ringing === "sending"} onClick={ring}>{ringing === "sending" ? t("Reaching the watch…") : ringing === "sent" ? t("Ring again") : t("Play sound")}</Button></span>
        </div>
        <div className="lm-row">
          <span className="lm-ico"><Icon d={I.clock} /></span>
          <span className="lm-row-text"><strong>{t("Time and time zone")}</strong><span>{t("Set from this computer each time the watch connects")}</span></span>
          <span className="lm-row-end"><span className="lm-done"><Icon d={I.check} size={14} />{zone}</span></span>
        </div>
        <div className="lm-row">
          <span className="lm-ico" data-hue="rose"><Icon d={I.laptop} /></span>
          <span className="lm-row-text"><strong>{t("Local mode")}</strong><span>{t("Leave to pair the watch with your phone again")}</span></span>
          <span className="lm-row-end">
            <Button onClick={() => run(unpairWatch)}>{t("Unpair")}</Button>
            <Button className="lm-danger" onClick={() => run(() => setDataMode("connected"))}>{t("Leave Local mode")}</Button>
          </span>
        </div>
      </div>
      {problem ? <p className="lm-problem" role="alert">{problem}</p> : null}
    </Card>
    <WatchKeyCard status={status} />
    </>
  );
}

/** Settings → Privacy: turning Local mode on asks the same way, then goes to Watch to pair. */
export function TurnOnFromSettings({ onCancel }: { onCancel: () => void }) {
  return <TurnOnDialog onCancel={onCancel} onDone={() => { onCancel(); navigate("/watch?pair=1"); }} />;
}
