// Sleep and daily health from COROS's MCP server (desktop/main/activities/corosHealth.ts): a row on Connections and a
// card in Setup that connect it (add COROS's server for the account's region and open COROS's sign-in) and say how
// reading went, and a pointer to it where Health and Sleep have nothing yet.
import { useEffect, useState } from "react";
import { Button, Card, LinkButton, Segmented } from "@/components/ui";
import { ConnectRow, Problem } from "@/app/(app)/connect/parts";
import type { Standing } from "@/lib/connections";
import { lastSyncedText } from "@/lib/hevy";
import { t } from "@/lib/i18n";

type Region = "us" | "eu" | "cn";
type State = "idle" | "running" | "localMode" | "noServer" | "off" | "signin" | "failed";
interface Status { state: State; lastRun?: string; nights: number; days: number; region?: Region; problem?: string }

const REGIONS: { value: Region; label: string }[] = [
  { value: "us", label: "US" }, { value: "eu", label: "EU" }, { value: "cn", label: "CN" },
];

async function call(body?: object): Promise<Status> {
  const response = await fetch("/api/desktop/coros-health", body
    ? { method: "POST", headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" }, body: JSON.stringify(body), cache: "no-store" }
    : { cache: "no-store" });
  const answer = (await response.json().catch(() => null)) as (Status & { error?: { message?: string } }) | null;
  if (!response.ok || !answer || answer.error) throw new Error(answer?.error?.message ?? t("That didn't work."));
  return answer;
}

/** The status, read again every few seconds while a run is going. */
function useStatus(): [Status | null, (s: Status) => void] {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => call().then((s) => {
      if (!live) return;
      setStatus(s);
      if (s.state === "running") timer = setTimeout(read, 3000);
    }, () => {});
    void read();
    return () => { live = false; clearTimeout(timer); };
  }, []);
  return [status, setStatus];
}

const connectable = (s: Status) => s.state === "noServer" || s.state === "off" || s.state === "signin";

/** Connections → Training: COROS health. */
export function CorosHealthCard() {
  const [status, setStatus] = useStatus();
  const [region, setRegion] = useState<Region>("us");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (body: object) => {
    setBusy(true);
    setProblem(null);
    call(body).then(setStatus, (e: unknown) => setProblem(e instanceof Error ? e.message : t("That didn't work."))).finally(() => setBusy(false));
  };
  if (!status) return null;
  const ok = status.state === "idle" || status.state === "running";
  const pill = ok ? <span className="cn-pill" data-tone="ok">{t("Connected")}</span>
    : status.state === "signin" || status.state === "failed" ? <span className="cn-pill" data-tone="bad">{status.state === "signin" ? t("Sign in needed") : t("Error")}</span>
    : <span className="cn-pill">{t("Not connected")}</span>;
  return (
    <Card className="cn-card" aria-label={t("COROS health")} aria-busy={busy || status.state === "running"}>
      <div className="cn-card-head">
        <span aria-hidden="true" className="cn-mono" data-hue="mint">MCP</span>
        <div className="cn-card-name"><h4>{t("COROS health")}</h4><span>{t("Sleep, HRV, resting heart rate and steps from COROS MCP")}</span></div>
        {pill}
      </div>
      {status.state === "localMode" ? <p className="cn-note">{t("Not in Local mode: the watch syncs here itself.")}</p> : null}
      {status.state === "noServer" ? (
        <>
          <p className="cn-note">{t("For when you use the COROS app and no C-LINK phone. Sign in with your COROS account.")}</p>
          <Segmented small label={t("Region")} options={REGIONS} value={region} onChange={setRegion} />
        </>
      ) : null}
      {ok || status.state === "failed" ? (
        <dl className="cn-rows">
          <div><dt>{t("Last read")}</dt><dd>{status.state === "running" ? t("Reading…") : lastSyncedText(status.lastRun ? Date.parse(status.lastRun) : null, new Date())}</dd></div>
          {status.lastRun ? <div><dt>{t("Nights and days")}</dt><dd>{t("{nights} nights, {days} days", { nights: status.nights, days: status.days })}</dd></div> : null}
        </dl>
      ) : null}
      {problem ?? status.problem ? <p role="alert" className="cn-problem">{problem ?? status.problem}</p> : null}
      <div className="cn-card-actions">
        {connectable(status) ? (
          <Button variant="primary" disabled={busy} onClick={() => run({ action: "connect", region })}>
            {status.state === "off" ? t("Turn on COROS MCP") : status.state === "signin" ? t("Sign in to COROS MCP") : t("Connect COROS MCP")}
          </Button>
        ) : null}
        {ok || status.state === "failed" ? <Button disabled={busy || status.state === "running"} onClick={() => run({ action: "run" })}>{t("Read now")}</Button> : null}
      </div>
    </Card>
  );
}

/** Health and Sleep with nothing yet: where COROS MCP can bring nights and days in. */
export function CorosHealthEmpty() {
  const [status] = useStatus();
  if (!status || !connectable(status)) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginTop: 12 }}>
      <span className="muted">{t("Use the COROS app? Read your sleep and daily health from COROS MCP.")}</span>
      <LinkButton href="/connect">{t("Connect COROS MCP")}</LinkButton>
    </div>
  );
}

/** Connections → Health: COROS health as one row, its region and sign-in or its last read inside. */
export function CorosHealthRow() {
  const [status, setStatus] = useStatus();
  const [region, setRegion] = useState<Region>("us");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (body: object) => {
    setBusy(true);
    setProblem(null);
    call(body).then(setStatus, (e: unknown) => setProblem(e instanceof Error ? e.message : t("That didn't work."))).finally(() => setBusy(false));
  };
  const ok = status?.state === "idle" || status?.state === "running";
  const standing: Standing = !status || status.state === "localMode" ? "quiet"
    : ok ? "ok" : status.state === "signin" || status.state === "failed" ? "warn" : "off";
  const words = !status ? t("Checking…") : status.state === "localMode" ? t("Not in Local mode")
    : ok ? t("Connected") : status.state === "signin" ? t("Sign in needed") : status.state === "failed" ? t("Error") : t("Not connected");
  return (
    <ConnectRow id="coros-mcp" mono="MCP" hue="mint" name={t("COROS health")} how={t("COROS MCP")} standing={standing} status={words}
      busy={!status || busy || status.state === "running"} openLabel={status && connectable(status) ? t("Connect") : undefined}>
      {!status || status.state === "localMode" ? null : (
        <>
          {status.state === "noServer" ? <Segmented small label={t("Region")} options={REGIONS} value={region} onChange={setRegion} /> : null}
          {ok || status.state === "failed" ? (
            <dl className="cn-rows">
              <div><dt>{t("Last read")}</dt><dd>{status.state === "running" ? t("Reading…") : lastSyncedText(status.lastRun ? Date.parse(status.lastRun) : null, new Date())}</dd></div>
              {status.lastRun ? <div><dt>{t("Nights and days")}</dt><dd>{t("{nights} nights, {days} days", { nights: status.nights, days: status.days })}</dd></div> : null}
            </dl>
          ) : null}
          <Problem text={problem ?? status.problem} />
          <div className="cn-card-actions">
            {connectable(status) ? (
              <Button variant="primary" disabled={busy} onClick={() => run({ action: "connect", region })}>
                {status.state === "off" ? t("Turn on COROS MCP") : status.state === "signin" ? t("Sign in to COROS MCP") : t("Connect COROS MCP")}
              </Button>
            ) : null}
            {ok || status.state === "failed" ? <Button disabled={busy || status.state === "running"} onClick={() => run({ action: "run" })}>{t("Read now")}</Button> : null}
          </div>
        </>
      )}
    </ConnectRow>
  );
}
