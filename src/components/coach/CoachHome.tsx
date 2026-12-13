"use client";
// The Coach page with no conversation open, and its list (Restructure canvas section 10, desktop boards CKD10Home,
// CKD10NewChat, CKD10Away, CKD10List): Coach's day, what waits for the athlete, four ways in with live labels; the
// new chat's opener; the "can't reach" state; and the conversation list doing See all's job (pins, search, a menu).
import Link from "next/link";
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { isNaming, latestCard, namingSnapshot, onCardChanged, onNamingChanged, type CoachBlock, type CoachData, type Conversation } from "@/data/coach";
import { PINS_EMPTY, pinStore, setPinned } from "@/data/local/coach";
import { useStore } from "@/data/local/store";
import { shownWeekday } from "@/lib/coach/items";
import { msg, t } from "@/lib/i18n";
import { Icon } from "./CardShell";

const I = {
  gauge: "M12 14l4-4M3.34 19a10 10 0 1 1 17.32 0",
  run: "M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z",
  pulse: "M22 12h-4l-3 9L9 3l-3 9H2",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  calendar: "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  lift: "M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12",
  fuel: "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7",
  swap: "M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4",
  shirt: "M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z",
  pin: "M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  pencil: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3",
  plus: "M12 5v14M5 12h14",
  x: "M18 6 6 18M6 6l12 12",
};

/* ───────────── Reading a conversation ───────────── */

/** The card in a conversation still waiting for the athlete: a change not applied, a workout not added, a question. */
export function waitingIn(c: Conversation): string | null {
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i];
    if (m.from !== "coach") continue;
    for (const given of m.blocks) {
      const b = latestCard(given as CoachBlock);
      if (b.kind === "plan" && !b.applied && !b.kept && b.ops?.length) return b.title;
      if (b.kind === "workout" && !b.added && !b.declined && (b.workout || b.hub)) return b.title;
      if (b.kind === "question" && !b.answered) return b.title;
    }
    return null;
  }
  return null;
}

/** The start of Coach's last answer (else the question), for the list's two lines. */
export function previewOf(c: Conversation): string {
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i];
    if (m.from === "coach") {
      const text = m.blocks.find((b) => b.kind === "text") as { text: string } | undefined;
      if (text?.text) return text.text;
      const card = m.blocks.find((b) => b.kind !== "text") as { title?: string } | undefined;
      if (card?.title) return card.title;
    } else if (m.text) return m.text;
  }
  return "";
}

/* ───────────── Coach's day ───────────── */

/** The Dashboard's readiness bands, in the app's readiness colours (85+ green, 65–84 yellow, 50–64 orange, under 50 red). */
const readinessHue = (score: number) => (score >= 85 ? "var(--h-mint)" : score >= 65 ? "var(--h-yellow)" : score >= 50 ? "var(--h-orange)" : "var(--h-rose)");
const readinessInk = (score: number) => (score >= 85 ? "var(--h-mint-ink)" : score >= 65 ? "var(--h-yellow-ink)" : score >= 50 ? "var(--h-orange-ink)" : "var(--h-rose-ink)");
const DAY_WORDS = [msg("Running low"), msg("Take it steady"), msg("Good to go"), msg("Primed")];
const dayWord = (score: number) => t(DAY_WORDS[score >= 80 ? 3 : score >= 65 ? 2 : score >= 50 ? 1 : 0]);
/** The bands this computer's readiness names itself by: keys, not words. A phone's own word is shown as it is. */
const BAND_KEYS = new Set(["primed", "ready", "steady", "low"]);

const RING = 2 * Math.PI * 62;

/** Coach's ring: the level's progress as a gold arc with its knob, the Level badge under it. Only with a level. */
function LooksRing({ level, mood }: { level: CoachData["level"]; mood: "idle" | "tired" }) {
  const f = Math.max(0.02, Math.min(1, level?.fraction ?? 0));
  const a = -Math.PI / 2 + f * 2 * Math.PI;
  return (
    <div className="ch-ring" data-plain={level ? undefined : ""}>
      {level ? (
        <svg role="img" aria-label={t("Progress to Coach’s next look: {n} percent", { n: Math.round(f * 100) })} width="140" height="140" viewBox="0 0 140 140">
          <circle cx="70" cy="70" r="62" fill="none" className="ch-track" />
          <circle cx="70" cy="70" r="62" fill="none" className="ch-arc" transform="rotate(-90 70 70)" style={{ strokeDasharray: `${(f * RING).toFixed(1)} ${RING.toFixed(1)}` }} />
          <circle cx={70 + 62 * Math.cos(a)} cy={70 + 62 * Math.sin(a)} r="4.5" className="ch-knob" />
        </svg>
      ) : null}
      <span className="ch-well">
        <picture aria-hidden="true">
          <source srcSet="/img/coach-head.webp" media="(prefers-reduced-motion: reduce)" />
          <img src={mood === "tired" ? "/img/coach-mood-tired.webp" : "/img/coach-mood-idle.webp"} alt="" width={84} height={84} />
        </picture>
      </span>
      {level ? <span className="ch-level"><Icon d={I.shirt} size={11} width={2.4} />{t("Level {n}", { n: level.number })}</span> : null}
    </div>
  );
}

/** Coach's day: the ring, how today looks in one or two words, and one pill with the number behind it. */
export function DayHero({ data, title, line, children }: { data: CoachData; title?: string; line?: string; children?: ReactNode }) {
  const r = data.readiness;
  const rough = !!r && r.score < 50;
  return (
    <div className="ch-hero">
      <LooksRing level={data.level} mood={rough || title ? "tired" : "idle"} />
      <h2>{title ?? (r ? (r.status && !BAND_KEYS.has(r.status) ? r.status : dayWord(r.score)) : t("What are we working on?"))}</h2>
      {line ? <p>{line}</p> : r && !title ? (
        <span className="ch-pill" style={{ color: readinessInk(r.score), background: `color-mix(in srgb, ${readinessHue(r.score)} 14%, transparent)` }}>
          <Icon d={I.gauge} size={13} width={2.4} />{t("Readiness {n}", { n: r.score })}
        </span>
      ) : null}
      {children}
    </div>
  );
}

/** What waits for the athlete, opened with Review. */
export function WaitingRow({ title, onReview }: { title: string; onReview: () => void }) {
  return (
    <div className="ch-wait">
      <span aria-hidden="true" className="ch-wait-ic"><Icon d={I.swap} size={17} width={2.3} /></span>
      <span className="ch-wait-t"><small>{t("Waiting for you")}</small><b>{title}</b></span>
      <button type="button" className="btn btn-glass co-sm" onClick={onReview}>{t("Review")}</button>
    </div>
  );
}

/** The newest conversation with something waiting, as the home's Waiting for you row. */
export function HomeWaiting({ conversations, onReview }: { conversations: readonly Conversation[]; onReview: (id: string) => void }) {
  for (const c of conversations) {
    const title = waitingIn(c);
    if (title) return <WaitingRow title={title} onReview={() => onReview(c.id)} />;
  }
  return null;
}

interface Starter { hue: string; icon: string; label: string; ask: string }

/** Four ways in, each with what it reads now. */
export function Starters({ data, onAsk, disabled }: { data: CoachData; onAsk: (text: string) => void; disabled?: boolean }) {
  const r = data.readiness, last = data.lastActivity;
  const list: Starter[] = [
    { hue: "mint", icon: I.gauge, label: r ? t("Readiness {n}", { n: r.score }) : t("Today"), ask: t("How should I train today?") },
    { hue: "cyan", icon: I.pulse, label: last ? `${shownWeekday(last.day)} · ${last.name}` : t("Last workout"), ask: t("How did my last workout go?") },
    { hue: "blue", icon: I.list, label: t("This week"), ask: t("How did my week go?") },
    { hue: "violet", icon: I.calendar, label: t("Calendar"), ask: t("Plan the rest of my week") },
  ];
  return (
    <div className="ch-starters">
      {list.map((s) => (
        <button key={s.ask} type="button" className="ch-starter" disabled={disabled} onClick={() => onAsk(s.ask)}
          style={{ "--st": `var(--h-${s.hue})`, "--st-ink": `var(--h-${s.hue}-ink)` } as CSSProperties}>
          <small><Icon d={s.icon} size={12} width={2.4} /><span>{s.label}</span></small>
          <b>{s.ask}</b>
        </button>
      ))}
    </div>
  );
}

/** A new chat: Coach, one question, and four things it can do now. */
export function NewChatOpener({ data, onAsk, disabled }: { data: CoachData; onAsk: (text: string) => void; disabled?: boolean }) {
  const r = data.readiness;
  const cards: { hue: string; icon: string; title: string; why?: string; ask: string }[] = [
    r && r.score < 50
      ? { hue: "mint", icon: I.run, title: t("Ease off today"), why: t("Readiness {n}", { n: r.score }), ask: t("My readiness is low. What should I do today instead?") }
      : { hue: "mint", icon: I.run, title: t("Make today count"), why: r ? t("Readiness {n}", { n: r.score }) : undefined, ask: t("How should I train today?") },
    { hue: "violet", icon: I.moon, title: t("Sleep better this week"), ask: t("How can I sleep better this week?") },
    { hue: "pink", icon: I.lift, title: t("Build a strength session"), ask: t("Build me a strength session for what's rested") },
    { hue: "honey", icon: I.fuel, title: t("Fuel my next long run"), ask: t("How should I fuel my next long run?") },
  ];
  return (
    <div className="ch-new">
      <img aria-hidden="true" src="/img/coach-head.webp" alt="" width={64} height={64} />
      <h2>{t("What’s on your mind?")}</h2>
      <div className="ch-acts">
        {cards.map((c) => (
          <button key={c.title} type="button" className="ch-act" disabled={disabled} onClick={() => onAsk(c.ask)}>
            <span aria-hidden="true" style={{ background: `color-mix(in srgb, var(--h-${c.hue}) 16%, transparent)`, color: `var(--h-${c.hue}-ink)` }}><Icon d={c.icon} size={16} width={2.2} /></span>
            <b>{c.title}</b>
            {c.why ? <small>{c.why}</small> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Coach's AI didn't answer the last question: what it said, Try now and Coach settings. */
export function AwayHero({ data, who, problem, onRetry, settingsHref }: { data: CoachData; who?: string; problem: string; onRetry: () => void; settingsHref?: string }) {
  return (
    <DayHero data={data} title={who ? t("Can’t reach {who}", { who }) : t("Can’t reach Coach’s AI")} line={problem}>
      <div className="ch-away">
        <button type="button" className="btn btn-primary co-sm" onClick={onRetry}>{t("Try now")}</button>
        {settingsHref ? <Link href={settingsHref} className="btn btn-glass co-sm">{t("Coach settings")}</Link> : null}
      </div>
    </DayHero>
  );
}

/* ───────────── The list ───────────── */

/** Each match of `query` in `text` marked. */
function Marked({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const out: ReactNode[] = [];
  const low = text.toLowerCase(), q = query.toLowerCase();
  let at = 0;
  for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, at)) {
    if (i > at) out.push(text.slice(at, i));
    out.push(<mark key={i}>{text.slice(i, i + q.length)}</mark>);
    at = i + q.length;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

export interface ListProps {
  conversations: readonly Conversation[];
  groups: readonly string[];
  current: string;
  fresh: string | null;
  busyId: string | null;
  real: boolean;
  onChoose: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
}

/** The list column: Search and +, Pinned, then the groups; each conversation a glass card with two lines of its answer. */
export const ConversationList = memo(function ConversationList({ conversations, groups, current, fresh, busyId, real, onChoose, onNew, onDelete, onRename }: ListProps) {
  // Streamed deltas don't change this column. Title and card decisions can change independently.
  useSyncExternalStore(onNamingChanged, namingSnapshot, namingSnapshot);
  const [, refreshCards] = useState(0);
  useEffect(() => onCardChanged(() => refreshCards((n) => n + 1)), []);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(40);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const pins = useStore(pinStore, PINS_EMPTY).ids;
  const q = search.trim();
  const needle = q.toLowerCase();
  const shown = conversations.filter((c) => !q || c.title.toLowerCase().includes(needle) || previewOf(c).toLowerCase().includes(needle));
  const byId = new Map(shown.map((c) => [c.id, c]));
  const pinIds = new Set(pins);
  const pinned = pins.map((id) => byId.get(id)).filter((c): c is Conversation => !!c);
  const rest = shown.filter((c) => !pinIds.has(c.id));
  // Retain the selected conversation even when reached directly via an old link.
  const visible = new Set([...pinned, ...rest].slice(0, limit).map((c) => c.id));
  if (current && byId.has(current)) visible.add(current);
  const top = pinned.filter((c) => visible.has(c.id));
  useLayoutEffect(() => {
    const node = menuRef.current;
    if (!menu || !node) return;
    const fit = () => {
      node.style.left = Math.max(8, Math.min(menu.x, window.innerWidth - node.offsetWidth - 8)) + "px";
      node.style.top = Math.max(8, Math.min(menu.y, window.innerHeight - node.offsetHeight - 8)) + "px";
    };
    fit();
    node.querySelector("button")?.focus({ preventScroll: true });
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(null); trigger.current?.focus(); } };
    window.addEventListener("click", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("click", close); window.removeEventListener("blur", close); window.removeEventListener("keydown", key); };
  }, [menu]);

  const card = (c: Conversation) => {
    const waits = waitingIn(c), isPinned = pinIds.has(c.id);
    const open = (e: MouseEvent) => { e.preventDefault(); if (busyId === c.id) return; trigger.current = e.currentTarget.querySelector("button"); setMenu({ id: c.id, x: e.clientX, y: e.clientY }); };
    return (
      <div key={c.id} className="ch-row" onContextMenu={real ? open : undefined}>
        {renaming === c.id ? (
          <RenameField title={c.title} onDone={(title) => { setRenaming(null); if (title && title !== c.title) onRename(c.id, title); }} />
        ) : (
          <button type="button" className="ch-conv" aria-current={c.id === current ? "true" : undefined} onClick={() => onChoose(c.id)}>
            <span className="ch-conv-top">
              <b className="co-conv-title" data-naming={isNaming(c.id) || undefined}><Marked text={c.title} query={q} /></b>
              {waits ? <span className="ch-needs">{t("Needs you")}</span> : <span className="ch-when">{c.stamp}</span>}
            </span>
            <span className="ch-prev"><Marked text={previewOf(c)} query={q} /></span>
          </button>
        )}
        {real && renaming !== c.id && busyId !== c.id ? (
          <span className="ch-hover">
            <button type="button" aria-label={isPinned ? t("Unpin “{title}”", { title: c.title }) : t("Pin “{title}”", { title: c.title })} title={isPinned ? t("Unpin") : t("Pin")} onClick={() => setPinned(c.id, !isPinned)}><Icon d={I.pin} size={14} width={2.1} /></button>
            <button type="button" data-danger="" aria-label={t("Delete “{title}”", { title: c.title })} title={t("Delete")} onClick={() => onDelete(c.id)}><Icon d={I.trash} size={14} width={2.1} /></button>
          </span>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <div className="co-find">
        <label className="co-search">
          <Icon d={I.search} size={15} width={2.2} />
          <input type="search" placeholder={t("Search")} aria-label={t("Search conversations")} value={search} onChange={(e) => { setSearch(e.target.value); setLimit(40); }} />
        </label>
        <button type="button" className="co-plus" aria-label={t("New conversation")} title={t("New conversation")} onClick={onNew}><Icon d={I.plus} size={17} width={2.4} /></button>
      </div>
      <nav aria-label={t("Conversations")} className="co-convs ch-list">
        {q ? <span className="co-group">{shown.length === 1 ? t("1 conversation") : t("{n} conversations", { n: shown.length })}</span> : null}
        {fresh && !conversations.some((c) => c.id === fresh) && !q ? (
          <div className="ch-row">
            <button type="button" className="ch-conv" aria-current={fresh === current ? "true" : undefined} onClick={() => onChoose(fresh)}>
              <span className="ch-conv-top"><b>{t("New chat")}</b><span className="ch-when">{t("Now")}</span></span>
            </button>
          </div>
        ) : null}
        {top.length ? <><span className="co-group">{t("Pinned")}</span>{top.map(card)}</> : null}
        {groups.map((g) => {
          const items = rest.filter((c) => c.group === g && visible.has(c.id));
          return items.length ? <div key={g} style={{ display: "contents" }}><span className="co-group">{t(g)}</span>{items.map(card)}</div> : null;
        })}
        {visible.size < shown.length ? <button type="button" className="cc-quiet" onClick={() => setLimit((n) => n + 40)}>{t("Earlier")}</button> : null}
      </nav>
      {menu && menu.id !== busyId ? (
        <div ref={menuRef} role="menu" className="ch-menu" style={{ left: menu.x, top: menu.y }} onClick={(e) => e.stopPropagation()}>
          <button type="button" role="menuitem" onClick={() => { setPinned(menu.id, !pins.includes(menu.id)); setMenu(null); }}><Icon d={I.pin} size={15} width={2.1} />{pins.includes(menu.id) ? t("Unpin") : t("Pin")}</button>
          <button type="button" role="menuitem" onClick={() => { setRenaming(menu.id); setMenu(null); }}><Icon d={I.pencil} size={15} width={2.1} />{t("Rename")}</button>
          <button type="button" role="menuitem" data-danger="" onClick={() => { onDelete(menu.id); setMenu(null); }}><Icon d={I.trash} size={15} width={2.1} />{t("Delete")}</button>
        </div>
      ) : null}
    </>
  );
});

function RenameField({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(title);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => { box.current?.select(); }, []);
  return (
    <form className="ch-rename" onSubmit={(e) => { e.preventDefault(); onDone(value.trim() || null); }}>
      <input ref={box} aria-label={t("Conversation title")} value={value} maxLength={120} onChange={(e) => setValue(e.target.value)}
        onBlur={() => onDone(value.trim() || null)} onKeyDown={(e) => { if (e.key === "Escape") onDone(null); }} />
    </form>
  );
}
