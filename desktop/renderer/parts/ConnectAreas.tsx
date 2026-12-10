// The desktop's rows and areas on Connections (src/app/(app)/connect): Coach's AI providers, MCP servers, Maps, the
// Media sign-ins, Studio's COROS account and the privacy switches. Each row reads what the main process holds; nothing
// secret comes back to the page.
import { useCallback, useEffect, useState } from "react";
import { AreaLink, ConnectArea, ConnectChips, ConnectRow, Problem } from "@/app/(app)/connect/parts";
import { Switch } from "@/components/ui";
import { useStore } from "@/data/local/store";
import { monogram, type MonoHue, type Standing } from "@/lib/connections";
import { msg, t } from "@/lib/i18n";
import { pickAI, readAI, type AIStatus, type ProviderGroup } from "../ai";
import { addMcp, MCP_PRESETS, readMcp, signInMcp, type McpServerView, type McpStatus } from "../mcp";
import { sourceStatus, type SourceName, type SourceStatus } from "../media";
import { hiddenTabsStore, tabStore } from "../mediaInput";
import { navigate } from "../router";
import { readSettings, setCrashReports, setUsage, type SettingsState } from "../settings";
import { copyAutomationConfig, corosAccount, readAutomation, setAutomation, type AccountStatus, type AutomationState } from "../studio";
import { CalendarArea } from "./CalendarConnections";
import { MapsArea } from "./MapsConnections";

const said = (e: unknown) => (e instanceof Error ? e.message : t("That didn't work."));
const COACH = "/coach/settings";

const ICON = {
  tools: "M8 4v5M16 4v5M6 9h12v3a6 6 0 0 1-12 0zM12 18v3",
  media: "M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0a3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0a3 3 0 0 1 6 0z",
  faces: "M8 3h8l1 4H7zM7 17h10l-1 4H8zM12 9v3l2 1M17 12a5 5 0 1 1-10 0a5 5 0 0 1 10 0z",
  privacy: "M12 3l7 3v6c0 4.5-3 7.5-7 9c-4-1.5-7-4.5-7-9V6z",
};

// MARK: Coach AI

const GROUP_WORDS: Record<ProviderGroup, string> = { account: msg("Sign in"), key: msg("API key"), computer: msg("On this computer") };
const HUES: readonly MonoHue[] = ["amber", "mint", "blue", "coral", "pink"];

/** Coach AI's rows: the provider Coach answers with, the others ready to use, then the rest as chips. */
export function CoachRows() {
  const [ai, setAI] = useState<AIStatus | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { readAI().then(setAI, (e: unknown) => setProblem(said(e))); }, []);
  const pick = (id: string) => {
    setBusy(true); setProblem(null);
    pickAI(id).then(setAI, (e: unknown) => setProblem(said(e))).finally(() => setBusy(false));
  };

  if (!ai) {
    return <ConnectRow id="ai" mono="AI" hue="amber" name="AI" how={t("Your pick")} standing={problem ? "warn" : "quiet"} status={problem ? t("Couldn’t check") : t("Checking…")} busy={!problem} />;
  }
  const ready = ai.providers.filter((p) => p.ready).sort((a, b) => Number(b.id === ai.picked) - Number(a.id === ai.picked));
  const rest = ai.providers.filter((p) => !p.ready);
  return (
    <>
      <Problem text={problem} />
      {ready.length === 0 ? (
        <ConnectRow id="none" mono="AI" hue="amber" name={t("No AI yet")} how={t("Your pick")} standing="off" status={t("Not set up")} action={{ label: t("Set up"), href: COACH }} />
      ) : null}
      {ready.map((p, i) => {
        const inUse = p.id === ai.picked;
        return (
          <ConnectRow key={p.id} id={p.id} mono={monogram(p.name)} hue={HUES[i % HUES.length]} name={p.name} how={t(GROUP_WORDS[p.group])}
            standing={p.problem ? "warn" : "ok"} status={p.problem ? t("Needs attention") : inUse ? t("In use") : t("Ready")}
            action={inUse || p.problem ? { label: inUse ? t("Change") : t("Fix"), href: `${COACH}?section=${encodeURIComponent(p.id)}` } : { label: t("Use"), run: () => pick(p.id), disabled: busy }} />
        );
      })}
      {(["account", "key", "computer"] as const).map((group) => (
        <ConnectChips key={group} label={t(GROUP_WORDS[group])}
          chips={rest.filter((p) => p.group === group).map((p) => ({ id: p.id, name: p.name, standing: "off" as Standing, href: `${COACH}?section=${encodeURIComponent(p.id)}` }))} />
      ))}
    </>
  );
}

// MARK: AI tools & MCP

function mcpStanding(s: McpServerView): { standing: Standing; status: string } {
  if (!s.enabled) return { standing: "quiet", status: t("Off") };
  if (s.state === "connected") return { standing: "ok", status: s.tools.length === 1 ? t("1 tool") : t("{n} tools", { n: s.tools.length }) };
  if (s.state === "connecting") return { standing: "quiet", status: t("Connecting…") };
  if (s.state === "signin" || (s.auth === "oauth" && !s.signedIn)) return { standing: "warn", status: t("Sign in needed") };
  if (s.state === "error") return { standing: "warn", status: t("Error") };
  return { standing: "off", status: t("Not connected") };
}

function ToolsArea() {
  const [mcp, setMcp] = useState<McpStatus | null>(null);
  const [face, setFace] = useState<AutomationState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    readMcp().then(setMcp, (e: unknown) => setProblem(said(e)));
    readAutomation().then(setFace, (e: unknown) => setProblem(said(e)));
  }, []);
  const run = <T,>(work: () => Promise<T>, done: (value: T) => void) => {
    setBusy(true); setProblem(null);
    work().then(done, (e: unknown) => setProblem(said(e))).finally(() => setBusy(false));
  };

  const taken = new Set(mcp?.servers.map((s) => s.target) ?? []);
  return (
    <ConnectArea id="mcp" title={t("AI tools & MCP")} icon={ICON.tools} action={<AreaLink href={`${COACH}?section=mcp`}>{t("Add server")}</AreaLink>}>
      <Problem text={problem ?? face?.problem} />
      {mcp?.servers.map((s) => {
        const { standing, status } = mcpStanding(s);
        return (
          <ConnectRow key={s.id} id={s.id} mono={monogram(s.name)} hue="coral" name={s.name}
            how={s.transport === "http" ? (s.auth === "oauth" ? t("Hosted · browser sign-in") : t("Hosted")) : t("Program on this computer")}
            standing={standing} status={status}
            action={standing === "warn" && s.auth === "oauth"
              ? { label: t("Sign in"), run: () => run(() => signInMcp(s.id), setMcp), disabled: busy }
              : { label: t("Manage"), href: `${COACH}?section=mcp` }} />
        );
      })}
      {mcp ? MCP_PRESETS.filter((p) => !taken.has(p.url)).map((p) => {
        // Hevy's own connection is in Training data; its MCP server is named apart from it.
        const name = p.name === "Hevy" ? "Hevy MCP" : p.name;
        return (
        <ConnectRow key={p.url} id={p.url} mono={monogram(name)} hue="blue" name={name} how={t("Preset")}
          standing="off" status={t("Not added")}
          action={{ label: t("Add"), run: () => run(() => addMcp({ name: p.name, transport: "http", url: p.url, auth: "oauth" }), setMcp), disabled: busy }} />
        );
      }) : <ConnectRow id="mcp-checking" mono="MC" hue="coral" name={t("MCP servers")} how={t("Coach settings")} standing="quiet" status={t("Checking…")} busy />}
      <ConnectRow id="watch-face-mcp" mono="WF" hue="mint" name={t("Watch-face MCP server")} how={t("Hosted here")}
        standing={face?.enabled ? "ok" : "quiet"} status={!face ? t("Checking…") : face.enabled ? t("On") : t("Off")} busy={!face}
        action={!face ? null : face.enabled
          ? { label: copied ? t("Copied") : t("Copy config"), run: () => run(copyAutomationConfig, () => setCopied(true)), disabled: busy }
          : { label: t("Turn on"), run: () => run(() => setAutomation(true), setFace), disabled: busy }} />
    </ConnectArea>
  );
}

// MARK: Media

const SOURCES: { id: SourceName; name: string; mono: string; hue: MonoHue; how: string }[] = [
  { id: "ytmusic", name: "YouTube Music", mono: "YM", hue: "pink", how: msg("Sign in") },
  { id: "spotify", name: "Spotify", mono: "SP", hue: "mint", how: msg("Your developer app") },
  { id: "apple", name: "Apple Music", mono: "AM", hue: "coral", how: msg("Sign in") },
];

function MediaArea() {
  const hidden = useStore(hiddenTabsStore, []);
  const [states, setStates] = useState<Partial<Record<SourceName, SourceStatus | "failed">>>({});
  useEffect(() => {
    for (const s of SOURCES) sourceStatus(s.id).then((v) => setStates((m) => ({ ...m, [s.id]: v })), () => setStates((m) => ({ ...m, [s.id]: "failed" })));
  }, []);
  const open = useCallback((id: SourceName) => { tabStore.set(id); navigate("/media"); }, []);
  const shown = SOURCES.filter((s) => !hidden.includes(s.id));
  if (!shown.length) return null;
  return (
    <ConnectArea id="media" title={t("Media")} icon={ICON.media}>
      {shown.map((s) => {
        const v = states[s.id];
        const half = s.id === "spotify" && v && v !== "failed" && !v.connected && !!v.clientId;
        const standing: Standing = !v ? "quiet" : v === "failed" || half ? "warn" : v.connected ? "ok" : "off";
        const status = !v ? t("Checking…") : v === "failed" ? t("Couldn’t check") : v.connected ? t("Connected") : half ? t("Finish sign-in") : t("Not connected");
        return (
          <ConnectRow key={s.id} id={s.id} mono={s.mono} hue={s.hue} name={s.name} how={t(s.how)} standing={standing} status={status} busy={!v}
            action={{ label: v && v !== "failed" && v.connected ? t("Open") : half ? t("Sign in") : t("Set up"), run: () => open(s.id) }} />
        );
      })}
    </ConnectArea>
  );
}

// MARK: Watch faces

function FacesArea() {
  // undefined while checking; null when Studio has no account state at all (signed out).
  const [account, setAccount] = useState<AccountStatus | null | undefined | "failed">(undefined);
  useEffect(() => { corosAccount().then(setAccount, () => setAccount("failed")); }, []);
  const known = account && account !== "failed" ? account : null;
  return (
    <ConnectArea id="faces" title={t("Watch faces")} icon={ICON.faces}>
      <ConnectRow id="studio-coros" mono="CS" hue="coral" name={t("COROS account for Studio")} how={t("Sign in")} busy={account === undefined}
        standing={account === undefined ? "quiet" : account === "failed" ? "warn" : known?.signedIn ? "ok" : "off"}
        status={account === undefined ? t("Checking…") : account === "failed" ? t("Couldn’t check") : known?.signedIn ? t("Signed in") : t("Not signed in")}
        action={{ label: known?.signedIn ? t("Open Studio") : t("Sign in"), href: "/studio" }} />
    </ConnectArea>
  );
}

// MARK: Privacy

function PrivacyArea() {
  const [settings, setSettings] = useState<SettingsState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { readSettings().then(setSettings, (e: unknown) => setProblem(said(e))); }, []);
  const turn = (work: Promise<SettingsState>) => { setProblem(null); work.then(setSettings, (e: unknown) => setProblem(said(e))); };
  // Both are optional and off until turned on, so neither counts for or against the page.
  return (
    <ConnectArea id="privacy" title={t("Privacy")} icon={ICON.privacy} action={<AreaLink href="/settings/privacy">{t("Privacy settings")}</AreaLink>}>
      <Problem text={problem} />
      <ConnectRow id="usage" mono="US" hue="grey" name={t("Usage counts")} how={t("Optional")} standing="quiet"
        status={!settings ? t("Checking…") : settings.usage ? t("On") : t("Off")}
        control={<Switch label={t("Usage counts")} checked={!!settings?.usage} disabled={!settings} onChange={(on) => turn(setUsage(on))} />} />
      <ConnectRow id="crash" mono="CR" hue="grey" name={t("Crash reports")} how={t("Optional")} standing="quiet"
        status={!settings ? t("Checking…") : settings.crashReports ? t("On") : t("Off")}
        control={<Switch label={t("Crash reports")} checked={!!settings?.crashReports} disabled={!settings} onChange={(on) => turn(setCrashReports(on))} />} />
    </ConnectArea>
  );
}

/** The areas after Coach AI. */
export function ConnectMore() {
  return (
    <>
      <CalendarArea />
      <ToolsArea />
      <MapsArea />
      <MediaArea />
      <FacesArea />
      <PrivacyArea />
    </>
  );
}
