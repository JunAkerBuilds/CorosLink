// Coach's first screen on the desktop while no AI is set up: the three ways to give it one. Each opens Coach settings
// at the first provider of that kind, where the sign-in or the key actually happens.
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { readAI, type ProviderView } from "../ai";
import { msg, t } from "@/lib/i18n";
import "./coachSetup.css";

type Group = ProviderView["group"];

const WAYS: readonly { group: Group; fallback: string; title: string; line: string; hue: string; icon: ReactNode }[] = [
  {
    group: "account", fallback: "chatgpt", hue: "mint",
    title: msg("Sign in with an account you have"), line: msg("No key to copy."),
    icon: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" />,
  },
  {
    group: "key", fallback: "openai", hue: "blue",
    title: msg("Use an API key"), line: msg("Encrypted on this computer and sent only to that provider."),
    icon: <path d="M8 15a4 4 0 1 1 3.5-6H21v3h-2v3h-3v-3h-4.5A4 4 0 0 1 8 15z" />,
  },
  {
    group: "computer", fallback: "local", hue: "violet",
    title: msg("Run a model on this computer"), line: msg("Coach answers with a model running on this computer."),
    icon: <path d="M4 5h16v11H4zM8 20h8M12 16v4" />,
  },
];

export function CoachSetup() {
  const [providers, setProviders] = useState<ProviderView[] | null>(null);
  useEffect(() => {
    let on = true;
    readAI().then((s) => { if (on) setProviders(s.providers); }, () => {});
    return () => { on = false; };
  }, []);

  return (
    <ul className="cset" aria-label={t("Ways to set up Coach")}>
      {WAYS.map((w) => {
        const mine = providers?.filter((p) => p.group === w.group) ?? [];
        // A local model is one provider whose name only says where it runs; the other kinds list who they are.
        const names = w.group === "computer" ? "" : mine.map((p) => p.name).join(" · ");
        const section = mine[0]?.id ?? w.fallback;
        return (
          <li key={w.group}>
            <Link href={`/coach/settings?section=${encodeURIComponent(section)}`} className="cset-way">
              <span aria-hidden="true" className="cset-tile" style={{ background: `color-mix(in srgb, var(--h-${w.hue}) 16%, transparent)`, color: `var(--h-${w.hue}-ink)` }}>
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }}>{w.icon}</svg>
              </span>
              <span className="cset-text">
                <strong>{t(w.title)}</strong>
                <span>{t(w.line)}</span>
                {names ? <span className="cset-names">{names}</span> : null}
              </span>
              <svg aria-hidden="true" className="cset-go" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M9 6l6 6-6 6" /></svg>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
