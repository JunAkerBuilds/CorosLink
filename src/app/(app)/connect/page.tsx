"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button, Card, Field, LinkButton, Switch } from "@/components/ui";
import { AreaLink, ConnectArea, ConnectBoard, ConnectFilters, ConnectJump, ConnectRow, Mono, Problem } from "./parts";
import { CoachError, loadCoachAccess, type CoachAccessInfo } from "@/data/coach";
import { NotWiredError } from "@/data/core";
import { connectHevy, disconnectHevy, openHevy, setHevyWarmups, syncHevyNow, useHevy, useHevyWarmups, type HevyView } from "@/data/hevy";
import { HubError, hubResendCode, hubSession, hubSignIn, hubSignOut, hubVerifyCode, useHubSession, type HubSessionInfo } from "@/data/hub";
import { disconnectIntervals, intervalsStatus, type IntervalsStatus } from "@/data/intervals";
import { SyncError } from "@/data/sync";
import { COACH_KEY_WORDS, coachKeyConnected, hevyCachedLabel, hevyPill, hevyProgress, type MonoHue, type Standing, type Tone } from "@/lib/connections";
import { lastSyncedText } from "@/lib/hevy";
import { t } from "@/lib/i18n";
import { tr } from "@/lib/i18n/react";
import { platformSlots } from "@/lib/platform";
import "./connect.css";

const said = (error: unknown): string =>
  error instanceof HubError || error instanceof SyncError || error instanceof CoachError || error instanceof NotWiredError
    ? error.message : t("C-LINK couldn't finish that. Try again.");

/** Runs one step, keeping `busy` and the failure message. */
function useStep() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (work: () => Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setProblem(null);
    work().then(
      () => { setBusy(false); done?.(); },
      (error: unknown) => { setBusy(false); setProblem(said(error)); },
    );
  };
  return { busy, problem, run, clear: () => setProblem(null) };
}

function Pill({ tone = "quiet", children }: { tone?: Tone; children: ReactNode }) {
  return <span className="cn-pill" data-tone={tone}>{children}</span>;
}

/** One connection: monogram, name, one line, status pill, then its rows, forms and actions. */
function ConnectionCard({ mono, hue, name, line, pill, busy, children }: {
  mono: string; hue: MonoHue; name: string; line: string; pill: ReactNode; busy?: boolean; children?: ReactNode;
}) {
  return (
    <Card className="cn-card" aria-label={name} aria-busy={busy}>
      <div className="cn-card-head">
        <Mono hue={hue}>{mono}</Mono>
        <div className="cn-card-name"><h4>{name}</h4><span>{line}</span></div>
        {pill}
      </div>
      {children}
    </Card>
  );
}

// MARK: COROS Training Hub

function SignInForm({ session }: { session: HubSessionInfo }) {
  const [email, setEmail] = useState(session.email ?? "");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const step = useStep();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    step.run(() => hubSignIn(email, password, remember), () => setPassword(""));
  };
  return (
    <form onSubmit={submit} className="cn-form">
      {session.state === "ended" ? <div className="notice" role="status">{t("COROS signed you out. Sign in again.")}</div> : null}
      <label>
        {t("COROS email")}
        <Field type="email" name="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
      </label>
      <label>
        {t("Password")}
        <Field type="password" name="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
      </label>
      <label className="cn-check">
        <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />{t("Save this COROS account")}
      </label>
      <Problem text={step.problem} />
      <div className="cn-card-actions">
        <Button type="submit" variant="primary" disabled={step.busy}>{step.busy ? t("Signing in…") : t("Sign in")}</Button>
      </div>
      <p className="cn-small">{remember
        ? t("Your password is hashed in this browser and sent to COROS through this app’s server. The hash stays on this computer, sealed with its keychain, so C-LINK can sign in again when COROS ends the session.")
        : t("Your password is hashed in this browser, sent to COROS through this app’s server, and not stored.")}</p>
    </form>
  );
}

function CodeForm({ session }: { session: HubSessionInfo }) {
  const [code, setCode] = useState("");
  const [resent, setResent] = useState(false);
  const step = useStep();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    step.run(() => hubVerifyCode(code));
  };
  return (
    <form onSubmit={submit} className="cn-form">
      <p>{tr("COROS emailed a 6-digit code to {email}.", { email: <strong style={{ overflowWrap: "anywhere" }}>{session.codeSentTo ?? session.email}</strong> })}</p>
      <label>
        {t("Code")}
        <Field
          name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
          className="num" style={{ maxWidth: 160, letterSpacing: "0.2em" }}
          value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
        />
      </label>
      <Problem text={step.problem} />
      {resent && !step.problem ? <p role="status" className="muted">{t("Sent again.")}</p> : null}
      <div className="cn-card-actions">
        <Button type="submit" variant="primary" disabled={step.busy || code.length !== 6}>{t("Verify")}</Button>
        <Button disabled={step.busy} onClick={() => { setResent(false); step.run(hubResendCode, () => setResent(true)); }}>{t("Send again")}</Button>
        <Button variant="plain" disabled={step.busy} onClick={() => step.run(hubSignOut)}>{t("Cancel")}</Button>
      </div>
    </form>
  );
}

function HubSignedIn({ session }: { session: HubSessionInfo }) {
  const step = useStep();
  return (
    <>
      <dl className="cn-rows">
        <div><dt>{t("Signed in as")}</dt><dd>{session.email}</dd></div>
        <div><dt>{t("Region")}</dt><dd>{session.region}</dd></div>
      </dl>
      {platformSlots.hubSignedIn ? <platformSlots.hubSignedIn /> : null}
      <Problem text={step.problem} />
      <div className="cn-card-actions">
        <Button disabled={step.busy} onClick={() => step.run(hubSignOut)}>{t("Sign out")}</Button>
      </div>
    </>
  );
}

/** The athlete's COROS account through Training Hub: calendar, workouts, uploads and recordings. Also the desktop's
 * first-run setup, for someone who uses the COROS app. */
export function HubCard({ session }: { session: HubSessionInfo | undefined }) {
  return (
    <ConnectionCard mono="CO" hue="coral" name={t("COROS account")} line={t("Calendar, workouts and uploads")}
      busy={session === undefined}
      pill={session === undefined ? null : session.state === "signedIn" ? <Pill tone="ok">{t("Connected")}</Pill> : <Pill>{t("Not connected")}</Pill>}>
      {session === undefined ? <p className="cn-note" role="status">{t("Checking…")}</p>
        : session.state === "signedIn" ? <HubSignedIn session={session} />
        : session.state === "needsCode" ? <CodeForm session={session} />
        : <SignInForm key={session.state} session={session} />}
    </ConnectionCard>
  );
}

// MARK: Hevy

const HEVY_DEVELOPER_SETTINGS = "https://hevy.com/settings?developer";

function HevyConnectForm() {
  const [apiKey, setApiKey] = useState("");
  const step = useStep();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    step.run(() => connectHevy(apiKey), () => setApiKey(""));
  };
  return (
    <form onSubmit={submit} className="cn-form">
      <label>
        {t("Hevy API key")}
        <Field type="password" name="hevy-api-key" autoComplete="off" spellCheck={false} placeholder={t("Paste API key")} required
          value={apiKey} disabled={step.busy} onChange={(event) => setApiKey(event.target.value)} />
      </label>
      <Problem text={step.problem} />
      <div className="cn-card-actions">
        <Button type="submit" variant="primary" disabled={step.busy || !apiKey.trim()}>{step.busy ? t("Connecting…") : t("Connect")}</Button>
        <a className="cn-link" href={HEVY_DEVELOPER_SETTINGS} target="_blank" rel="noreferrer">{t("Open Hevy developer settings")}</a>
      </div>
      <p className="cn-small">{t("Hevy’s API needs Hevy Pro. The key is checked with Hevy and kept sealed on this computer, and your paired phone gets it when it syncs; nothing is written to Hevy.")}</p>
    </form>
  );
}

function HevyConnected({ hevy }: { hevy: HevyView }) {
  const step = useStep();
  const warmups = useHevyWarmups();
  const [confirming, setConfirming] = useState(false);
  const busy = step.busy || hevy.syncing;
  const progress = hevy.syncing ? hevyProgress(hevy.progress) : null;
  const cached = hevyCachedLabel(hevy.workouts);
  return (
    <>
      <dl className="cn-rows">
        {hevy.status?.name ? <div><dt>{t("Account")}</dt><dd>{hevy.status.name}</dd></div> : null}
        <div><dt>{t("Last synced")}</dt><dd role="status">{hevy.syncing ? progress ?? t("Syncing…") : lastSyncedText(hevy.lastSyncedAt, new Date())}</dd></div>
        {cached ? <div><dt>{t("Kept in this browser")}</dt><dd>{cached}</dd></div> : null}
        <div className="cn-row-switch">
          <dt>{t("Include warm-up sets")}</dt>
          <dd><Switch label={t("Include warm-up sets")} checked={warmups} onChange={setHevyWarmups} /></dd>
        </div>
      </dl>
      {/* A failed sync is shown until the next one works; a failed button press until the next press. */}
      <Problem text={step.problem ?? hevy.syncProblem} />
      {confirming ? (
        <div className="notice" role="alertdialog" aria-label={t("Disconnect and erase cache")}>
          <span>{t("Disconnect Hevy here and on your phone, and erase its workouts from this browser? Your Hevy account keeps everything.")}</span>
          <span className="actions">
            <Button variant="ink" disabled={step.busy} onClick={() => step.run(disconnectHevy)}>{step.busy ? t("Erasing…") : t("Disconnect")}</Button>
            <Button variant="plain" disabled={step.busy} onClick={() => setConfirming(false)}>{t("Cancel")}</Button>
          </span>
        </div>
      ) : (
        <div className="cn-card-actions">
          <Button disabled={busy} onClick={() => step.run(syncHevyNow)}>{hevy.syncing ? t("Syncing…") : t("Sync now")}</Button>
          <Button disabled={step.busy} onClick={() => { step.clear(); setConfirming(true); }}>{t("Disconnect and erase cache")}</Button>
        </div>
      )}
    </>
  );
}

/** Where the COROS sign-in stands, as the row says it. */
function hubStanding(session: HubSessionInfo | undefined): { standing: Standing; status: string } {
  if (session === undefined) return { standing: "quiet", status: t("Checking…") };
  if (session.state === "signedIn") return { standing: "ok", status: t("Connected") };
  if (session.state === "needsCode") return { standing: "warn", status: t("Enter the code") };
  if (session.state === "ended") return { standing: "warn", status: t("Sign in again") };
  return { standing: "off", status: t("Not connected") };
}

function HubRow({ session }: { session: HubSessionInfo | undefined }) {
  const { standing, status } = hubStanding(session);
  return (
    <ConnectRow id="coros" mono="CO" hue="coral" name={t("COROS account")} how={t("Sign in")} standing={standing} status={status}
      busy={session === undefined} openLabel={session?.state === "signedIn" ? t("Manage") : t("Sign in")}>
      {session === undefined ? null
        : session.state === "signedIn" ? <HubSignedIn session={session} />
        : session.state === "needsCode" ? <CodeForm session={session} />
        : <SignInForm key={session.state} session={session} />}
    </ConnectRow>
  );
}

function HevyRow({ hevy }: { hevy: HevyView }) {
  const connected = hevy.status?.connected === true;
  const pill = hevyPill({ connected, syncing: hevy.syncing, syncProblem: hevy.syncProblem });
  const standing: Standing = hevy.read === "checking" ? "quiet" : hevy.read === "failed" || pill.tone === "bad" ? "warn" : connected ? "ok" : "off";
  const status = hevy.read === "checking" ? t("Checking…") : hevy.read === "failed" ? t("Couldn’t check") : hevy.status?.mock ? t("Dev mock") : t(pill.text);
  return (
    <ConnectRow id="hevy" mono="HV" hue="blue" name="Hevy" how={t("API key")} standing={standing} status={status} busy={hevy.read === "checking" || hevy.syncing}>
      {hevy.read === "failed" ? (
        <>
          <Problem text={hevy.problem} />
          <div className="cn-card-actions"><Button onClick={() => { void openHevy(); }}>{t("Try again")}</Button></div>
        </>
      ) : hevy.read === "known" ? (connected ? <HevyConnected hevy={hevy} /> : <HevyConnectForm />) : null}
    </ConnectRow>
  );
}

// MARK: intervals.icu and Coach's AI

/** What a status read came to: not back yet, the status, or why it couldn't be read. */
type Read<T> = { state: "checking" } | { state: "known"; value: T } | { state: "failed"; problem: string };

function IntervalsRow({ read, onChange }: { read: Read<IntervalsStatus>; onChange: (next: IntervalsStatus) => void }) {
  const step = useStep();
  const status = read.state === "known" ? read.value : null;
  const standing: Standing = read.state === "checking" ? "quiet" : read.state === "failed" ? "warn" : status?.connected ? "ok" : "off";
  const words = read.state === "checking" ? t("Checking…") : read.state === "failed" ? t("Couldn’t check") : status?.connected ? t("Connected") : t("Not connected");
  return (
    <ConnectRow id="intervals" mono="IC" hue="pink" name="intervals.icu" how={t("API key")} standing={standing} status={words} busy={read.state === "checking"}
      action={status?.connected || read.state === "checking" ? null : { label: t("Set up"), href: "/activities/import" }}>
      {status?.connected ? (
        <>
          {status.athleteId ? <dl className="cn-rows"><div><dt>{t("Athlete")}</dt><dd>{status.athleteId}</dd></div></dl> : null}
          <Problem text={step.problem} />
          <div className="cn-card-actions">
            <LinkButton href="/activities/import">{t("Open import")}</LinkButton>
            <Button disabled={step.busy} onClick={() => step.run(() => disconnectIntervals().then(onChange))}>{t("Disconnect")}</Button>
          </div>
        </>
      ) : null}
    </ConnectRow>
  );
}

/** Coach's AI where the host app has no picker of its own: whether a key is behind Coach. */
function CoachKeyRow({ read }: { read: Read<CoachAccessInfo> }) {
  const access = read.state === "known" ? read.value : null;
  const standing: Standing = read.state === "checking" ? "quiet" : !access ? "warn" : coachKeyConnected(access.key) ? "ok" : "off";
  const status = read.state === "checking" ? t("Checking…") : access ? t(COACH_KEY_WORDS[access.key]) : t("Couldn’t check");
  return (
    <ConnectRow id="ai" mono="AI" hue="amber" name={access?.model || "AI"} how={t("Your pick")} standing={standing} status={status}
      action={access && platformSlots.aiSettingsHref ? { label: access.key === "own" ? t("Change") : t("Set up"), href: platformSlots.aiSettingsHref } : null} />
  );
}

// MARK: The page

const ICON = {
  training: "M3 12h4l3-8 4 16 3-8h4",
  health: "M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.5a4 4 0 0 1 7 2.5c0 5.5-7 10-7 10z",
  coach: "M12 3l1.8 4.6L18 9.4l-4.2 1.8L12 16l-1.8-4.8L6 9.4l4.2-1.8zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z",
};

export default function ConnectPage() {
  const session = useHubSession();
  const [intervals, setIntervals] = useState<Read<IntervalsStatus>>({ state: "checking" });
  const [coachKey, setCoachKey] = useState<Read<CoachAccessInfo>>({ state: "checking" });
  const hevy = useHevy();
  const CoachRows = platformSlots.connectCoach;

  // Once per visit, ask COROS whether the session still stands, so an ended one shows here and not mid-task.
  useEffect(() => { hubSession(true).catch(() => {}); }, []);
  // Hevy: whether a key is saved, what this browser has cached, and Hevy's changes when that is over 15 minutes old.
  useEffect(() => { void openHevy(); }, []);
  // The other two connections only say what this app's sealed store holds; neither read leaves this computer.
  useEffect(() => {
    let live = true;
    const readIntervals = () => intervalsStatus().then(
      (value) => { if (live) setIntervals({ state: "known", value }); },
      (error: unknown) => { if (live) setIntervals({ state: "failed", problem: said(error) }); },
    );
    void readIntervals();
    // Connected or disconnected in another browser: the sync pull that brought it says so.
    const changed = (event: Event) => { if ((event as CustomEvent<string[]>).detail?.includes("intervals")) void readIntervals(); };
    window.addEventListener("clink:connections", changed);
    if (!CoachRows) {
      loadCoachAccess().then(
        (value) => { if (live) setCoachKey({ state: "known", value }); },
        (error: unknown) => { if (live) setCoachKey({ state: "failed", problem: said(error) }); },
      );
    }
    return () => { live = false; window.removeEventListener("clink:connections", changed); };
  }, [CoachRows]);

  return (
    <main className="page cn-page">
      {platformSlots.connectProfile ? <platformSlots.connectProfile /> : null}

      <ConnectBoard>
        <div className="cn-heading">
          <h2>{t("Connections")}</h2>
          <ConnectFilters />
        </div>
        <ConnectJump />

        <div className="cn-areas">
          <ConnectArea id="training" title={t("Training data")} icon={ICON.training}>
            <HubRow session={session} />
            <HevyRow hevy={hevy} />
            <IntervalsRow read={intervals} onChange={(value) => setIntervals({ state: "known", value })} />
            {platformSlots.connectTraining ? <platformSlots.connectTraining /> : null}
          </ConnectArea>

          <ConnectArea id="health" title={t("Health")} icon={ICON.health}>
            {platformSlots.connectHealth ? <platformSlots.connectHealth /> : null}
            <ConnectRow id="apple-health" mono="AH" hue="pink" name="Apple Health" how={t("On your phone")} standing="quiet" status={t("In the C-LINK app")} />
          </ConnectArea>

          <ConnectArea id="coach" title={t("Coach AI")} icon={ICON.coach}
            action={platformSlots.aiSettingsHref ? <AreaLink href={platformSlots.aiSettingsHref}>{t("Coach settings")}</AreaLink> : undefined}>
            {CoachRows ? <CoachRows /> : <CoachKeyRow read={coachKey} />}
          </ConnectArea>

          {platformSlots.connectMore ? <platformSlots.connectMore /> : null}
        </div>
      </ConnectBoard>
    </main>
  );
}

