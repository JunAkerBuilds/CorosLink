// The top of Connections on the desktop: this computer, which keeps everything, then its phones, watch and Reach from
// anywhere as three tiles.
// Pairing shows a code C-LINK scans (Settings → Computers), valid once for ten minutes.
import { useCallback, useEffect, useState } from "react";
import { Button, LinkButton } from "@/components/ui";
// It sits in the Connections page's profile card and uses that page's styles; it brings them where it is reused.
import "@/app/(app)/connect/connect.css";
import "./thisComputer.css";
import { language, locale, t } from "@/lib/i18n";
import { FirewallNote, type FirewallState } from "./FirewallNote";
import { ReachAnywhere } from "./ReachAnywhere";
import { readWatchLink, type WatchStatus } from "../watchLink";

interface Phone { id: string; label: string; createdAt: string; lastUsedAt: string }
/** A phone this computer doesn't know, asking through Reach from anywhere. */
interface PhoneRequest { id: string; requestedAt: string }
interface Status { name: string; listening: boolean; addresses: string[]; items: number; pairing: boolean; phones: Phone[]; requests?: PhoneRequest[]; firewall?: FirewallState }
interface Pairing { link: string; qr: string; expiresAt: string; /** When the code was asked for, on this computer's clock. */ startedAt: number }

const ago = (iso: string): string => {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return t("just now");
  if (minutes < 60) return t("{n} min ago", { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("{n} h ago", { n: hours });
  return new Date(iso).toLocaleDateString(language() === "en" ? undefined : locale(), { day: "numeric", month: "short" });
};

async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.method && init.method.toUpperCase() !== "GET") headers.set("X-Clink-Hub", "1");
  const answer = await fetch(path, { cache: "no-store", ...init, headers });
  const body = (await answer.json()) as T & { error?: { message: string } };
  if (!answer.ok) throw new Error(body.error?.message ?? t("That didn't work."));
  return body;
}

export function ThisComputer() {
  const [status, setStatus] = useState<Status | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const read = useCallback(() => ask<Status>("/api/desktop/phones").then(setStatus, (e: unknown) => setProblem(String(e))), []);
  useEffect(() => { void read(); }, [read]);
  // While a code is up: watch for the phone to pair, and count the code down. Otherwise a slower look, so a phone
  // asking through Reach from anywhere shows up here.
  useEffect(() => {
    const timer = setInterval(() => { setNow(Date.now()); void read(); }, pairing ? 2000 : 5000);
    return () => clearInterval(timer);
  }, [pairing, read]);
  // A phone paired since the code went up (a new one, or the same phone pairing again): the code has done its job.
  if (pairing && status?.phones.some((p) => Date.parse(p.createdAt) >= pairing.startedAt)) setPairing(null);

  const left = pairing ? Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;
  if (pairing && left === 0) setPairing(null);

  const pair = () => {
    setProblem(null);
    const startedAt = Date.now();
    ask<Omit<Pairing, "startedAt">>("/api/desktop/phones/pair", { method: "POST" }).then((p) => { setNow(Date.now()); setPairing({ ...p, startedAt }); }, (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  };
  const remove = (id: string) => { void ask(`/api/desktop/phones?id=${encodeURIComponent(id)}`, { method: "DELETE" }).then(read); };
  const answer = (id: string, allow: boolean) => {
    void ask("/api/desktop/phones/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, allow }) }).then(read, (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  };

  return (
    <section className="card cn-hero tc" aria-label={t("This computer")}>
      <div className="cn-hero-top">
        <span aria-hidden="true" className="cn-avatar tc-mark">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M3 5h18v11H3zM8 20h8M12 16v4" /></svg>
        </span>
        <div className="cn-who">
          <h1>{status?.name ?? t("This computer")}</h1>
          <span className="cn-who-line">
            <span className="cn-pill" data-tone="ok">{t("Stored here")}</span>
            {status ? <span>{status.items === 1 ? t("1 item") : t("{n} items", { n: status.items.toLocaleString(locale("en-GB")) })}</span> : null}
          </span>
        </div>
        <div className="cn-profile-actions">
          <Button variant="primary" onClick={pair} disabled={!!pairing}>{t("Pair a phone")}</Button>
        </div>
      </div>

      {problem ? <p role="alert" className="cn-problem">{problem}</p> : null}

      {status?.requests?.map((request) => (
        <div key={request.id} className="tc-request" role="alertdialog" aria-label={t("A phone wants to connect")}>
          <div>
            <h2>{t("A phone wants to connect")}</h2>
            <p className="muted">{t("A phone signed in to your coroslink.com account asked to reach this computer {when}. Allow it only if it's yours and you just tried to connect.", { when: ago(request.requestedAt) })}</p>
          </div>
          <div className="tc-actions">
            <Button variant="primary" onClick={() => answer(request.id, true)}>{t("Allow")}</Button>
            <Button variant="plain" onClick={() => answer(request.id, false)}>{t("Deny")}</Button>
          </div>
        </div>
      ))}

      {pairing ? (
        <div className="tc-pair" role="dialog" aria-label={t("Pair a phone")}>
          <div className="tc-qr" dangerouslySetInnerHTML={{ __html: pairing.qr }} />
          <div className="tc-steps">
            <h2>{t("Scan this with C-LINK")}</h2>
            <ol>
              <li>{t("Point your phone's camera at this code, or in C-LINK open Settings → Computers → Pair a computer.")}</li>
              <li>{t("Tap Pair on the phone.")}</li>
              <li>{t("Keep the phone on the same Wi-Fi as this computer.")}</li>
            </ol>
            <FirewallNote state={status?.firewall} />
            <span className="muted">{t("Works once · {time} left", { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` })}</span>
            <div className="tc-actions">
              <Button onClick={() => void navigator.clipboard.writeText(pairing.link)}>{t("Copy code")}</Button>
              <Button variant="plain" onClick={() => setPairing(null)}>{t("Cancel")}</Button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="cn-tiles">
        <div className="cn-tile" role="group" aria-label={t("Phones")}>
          <div className="cn-tile-head">
            <span>{t("Phones")}</span>
            {status && status.phones.length > 0 ? <span className="cn-pill" data-tone={status.listening ? "ok" : "bad"}>{status.listening ? t("Online") : t("Can't be reached")}</span> : null}
          </div>
          {status && status.phones.length === 0 ? <span className="cn-tile-name">{t("No phone yet")}</span> : null}
          {status?.phones.length ? (
            <ul>
              {status.phones.map((phone) => (
                <li key={phone.id}>
                  <span><b className="cn-tile-name">{phone.label}</b><small>{t("Synced {when}", { when: ago(phone.lastUsedAt) })}</small></span>
                  <button type="button" className="tc-remove" onClick={() => remove(phone.id)} aria-label={t("Remove {name}", { name: phone.label })}>{t("Remove")}</button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <WatchTile />
        <ReachAnywhere />
      </div>
    </section>
  );
}

/** The watch this computer knows: its name, whether it's connected or its key is saved, and the way to Watch. */
function WatchTile() {
  const [watch, setWatch] = useState<WatchStatus | null>(null);
  useEffect(() => { readWatchLink().then(setWatch, () => {}); }, []);
  const name = watch?.connected?.display ?? watch?.paired?.display ?? null;
  const pill = !watch ? null : watch.connected ? { tone: "ok", text: t("Connected") } : watch.keySaved ? { tone: "ok", text: t("Key saved") } : { tone: undefined, text: t("Not set up") };
  return (
    <div className="cn-tile" role="group" aria-label={t("Watch")}>
      <div className="cn-tile-head">
        <span>{t("Watch")}</span>
        {pill ? <span className="cn-pill" data-tone={pill.tone}>{pill.text}</span> : null}
      </div>
      <span className="cn-tile-name">{name ?? t("Your watch")}</span>
      <div className="cn-tile-actions"><LinkButton href="/watch">{t("Watch settings")}</LinkButton></div>
      {watch?.keychain === false ? <p className="cn-small">{t("This computer has no keychain, so sign-ins and keys last until you quit C-LINK.")}</p> : null}
    </div>
  );
}
