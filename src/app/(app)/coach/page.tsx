"use client";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Button, LinkButton, OriginBadge } from "@/components/ui";
import { Composer, type Attached } from "@/components/coach/Composer";
import { CoachBlockView } from "@/components/coach/CoachBlockView";
import { PanelResize, usePanelWidth, type PanelWidth } from "@/components/coach/PanelResize";
import { latestCard, type CoachMessage } from "@/data/coach";
import { splitContext } from "@/lib/coach/context";

/** Your words. Data the phone sent along (its `<context>` block) shows as a chip with its label, not as text. */
function YouSaid({ text }: { text: string }) {
  const { text: asked, context } = splitContext(text);
  const chip = context?.label.trim();
  return (
    <>
      {context && chip ? <ul className="co-you-files" aria-label={t("Files sent")}><li title={context.content}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M20.5 11.5l-8.1 8.1a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.7-7.7" /></svg>{chip}</li></ul> : null}
      {asked ? <p className="co-you">{asked}</p> : null}
    </>
  );
}

/** An answer picked on Coach's question card shows on the card, not again as a bubble. */
const answeredOnCard = (before: CoachMessage | undefined, text: string): boolean =>
  before?.from === "coach" && before.blocks.some((b) => b.kind === "question" && (latestCard(b) as typeof b).answered?.text === text);
import { ThreadContext, type ThreadApi } from "@/components/coach/thread";
import { useNotWired } from "@/components/shell/useNotWired";
import {
  CoachError, deleteConversation, loadCoach, loadCoachAccess, newConversationId, sendToCoach,
  type CoachAccessInfo, type CoachBlock, type CoachData, type Conversation, type LookingKey, type WorkingCard,
  isNaming, namingSnapshot, onNamingChanged,
} from "@/data/coach";
import { useLoaded, type Origin } from "@/data/core";
import { NEW_TITLE } from "@/data/local/coach";
import { COACH_KEY_WORDS } from "@/lib/connections";
import { platformSlots } from "@/lib/platform";
import "./coach.css";
import { msg, t } from "@/lib/i18n";

const GROUPS = [msg("Today"), msg("This week"), msg("Earlier")] as const;
const LEVEL_C = 2 * Math.PI * 70;
const STARTER_TILES = [
  { text: msg("How does today look?"), hue: "mint", tint: "rgba(83,203,161,0.16)", icon: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></> },
  { text: msg("How did my last workout go?"), hue: "orange", tint: "rgba(255,169,77,0.16)", icon: <path d="M3 12h4l3-8 4 16 3-8h4" /> },
  { text: msg("How did I sleep this week?"), hue: "violet", tint: "rgba(165,148,255,0.18)", icon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /> },
  { text: msg("Create a run for tomorrow"), hue: "cyan", tint: "rgba(92,207,230,0.16)", icon: <path d="M12 5v14M5 12h14" /> },
];
/** What Coach can be asked once it has an AI, shown on the setup screen (each answered by one of its cards). */
const SETUP_ASKS = [
  { text: msg("How did Tuesday’s intervals go?"), hue: "rose", icon: <path d="M3 18h3V8h4v10h3V8h4v10h4" /> },
  { text: msg("Am I running my easy days too hard?"), hue: "violet", icon: <path d="M5 20V12M10 20V5M15 20v-7M20 20V9" /> },
  { text: msg("Am I building fitness or overdoing it?"), hue: "cyan", icon: <path d="M4 18l5-6 4 3 7-9M15 6h5v5" /> },
  { text: msg("How are my lifts coming along?"), hue: "pink", icon: <path d="M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12" /> },
];
const KEY_WORDS = COACH_KEY_WORDS;
/** How wide the conversation list and the side panel may be dragged, on windows wide enough to show all three. */
const LIST_WIDTH: PanelWidth = { key: "coach.listWidth", min: 200, max: 440, start: 260 };
const SIDE_WIDTH: PanelWidth = { key: "coach.sideWidth", min: 260, max: 460, start: 300 };

/** Each kind of "What Coach is looking at" row: its colour, icon, and the page that holds it ("settings": Coach's memory). */
const LOOKS: Record<LookingKey, { hue: string; href: string | null; icon: ReactNode }> = {
  activities: { hue: "pink", href: "/activities", icon: <path d="M3 12h4l3-8 4 16 3-8h4" /> },
  load: { hue: "cyan", href: null, icon: <path d="M4 18l5-6 4 3 7-9M15 6h5v5" /> },
  sleep: { hue: "violet", href: "/health/sleep", icon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /> },
  gym: { hue: "orange", href: "/strength", icon: <path d="M4 9v6M7.5 6.5v11M16.5 6.5v11M20 9v6M7.5 12h9" /> },
  food: { hue: "gold", href: "/fuel", icon: <path d="M12 3c1 4 5 5.5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z" /> },
  memory: { hue: "mint", href: "settings", icon: <path d="M7 4h10v16l-5-4-5 4z" /> },
};

/** "Fitness / fatigue / form" with three values becomes three tiles; the other rows stay as they are. */
function splitLoad<R extends { label: string; value: string }>(looking: R[]) {
  const i = looking.findIndex((s) => s.label.split(" / ").length === 3 && s.value.split(" / ").length === 3);
  if (i < 0) return { load: null, rest: looking };
  const labels = looking[i].label.split(" / "), values = looking[i].value.split(" / ");
  const formTone = /^[−-]/.test(values[2]) ? "low" : "high";
  const load = labels.map((l, k) => ({ label: l.charAt(0).toUpperCase() + l.slice(1), value: values[k], tone: k === 0 ? "fit" : k === 1 ? "tired" : formTone }));
  return { load, rest: looking.filter((_, k) => k !== i) };
}

/** An answer on its way: what has streamed so far. `replyId` is set once it is saved, until the thread shows it. */
interface Live {
  conversationId: string;
  text: string;
  blocks: CoachBlock[];
  working: WorkingCard | null;
  replyId?: string;
}

export default function CoachPage() {
  return <Suspense fallback={<main className="page"><div className="skeleton" style={{ minHeight: 480 }} /></main>}><CoachLoaded /></Suspense>;
}

function CoachLoaded() {
  // `?ask=` (from "Ask Coach" elsewhere, such as a night on the Sleep page) opens a new conversation with the question typed in.
  const ask = useSearchParams().get("ask");
  const loaded = useLoaded(loadCoach);
  if (loaded.status === "loading") return <main className="page" aria-busy="true" aria-label={t("Coach")}><div className="skeleton" style={{ minHeight: 480 }} /></main>;
  if (loaded.status === "error") return <main className="page"><p className="notice" role="alert">{loaded.error.message}</p></main>;
  return <CoachScreen key={ask ?? ""} data={loaded.data} origin={loaded.origin} ask={ask} />;
}

function CoachScreen({ data, origin, ask: asked }: { data: CoachData; origin: Origin; ask: string | null }) {
  const real = origin === "synced";
  // A conversation started here has no messages yet, so it is not in the account until its first question.
  const [opening] = useState(() => (asked?.trim() ? { id: newConversationId(), text: asked.trim().slice(0, 2000) } : null));
  const [fresh, setFresh] = useState<string | null>(opening?.id ?? null);
  const [chosen, setChosen] = useState<string | null>(opening?.id ?? null);
  const [drafts, setDrafts] = useState<Record<string, string>>(opening ? { [opening.id]: opening.text } : {});
  const [attached, setAttached] = useState<Record<string, Attached[]>>({});
  const [live, setLive] = useState<Live | null>(null);
  const [access, setAccess] = useState<CoachAccessInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { notes, run } = useNotWired();
  const heading = useRef<HTMLHeadingElement>(null);
  const abort = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const deltaBuf = useRef("");
  const flushRaf = useRef<number | null>(null);
  const scrollRaf = useRef<number | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (flushRaf.current !== null) cancelAnimationFrame(flushRaf.current);
      if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
    };
  }, []);

  useEffect(() => {
    if (!real) return;
    let on = true;
    loadCoachAccess().then((a) => { if (on) setAccess(a); }, () => {});
    return () => { on = false; };
  }, [real]);

  const current: Conversation | undefined = data.conversations.find((c) => c.id === chosen) ?? (chosen === null && !fresh ? data.conversations[0] : undefined);
  const id = current?.id ?? chosen ?? fresh ?? "";
  const title = current?.title ?? t(NEW_TITLE);
  // The AI writes a new conversation's title after the first answer, in the background: it shows coming, then fades in.
  useSyncExternalStore(onNamingChanged, namingSnapshot, namingSnapshot);
  const naming = !!current && isNaming(current.id);
  const [listWidth, setListWidth] = usePanelWidth(LIST_WIDTH);
  const [sideWidth, setSideWidth] = usePanelWidth(SIDE_WIDTH);
  const draft = drafts[id] ?? "";
  const files = attached[id] ?? [];
  const replyLanded = !!(live?.replyId && current?.messages.some((m) => m.id === live.replyId));
  // The saved reply takes over from the streamed one as soon as the thread holds it.
  const streaming = live && live.conversationId === id && !replyLanded ? live : null;
  const busy = !!live && !live.replyId;
  const needsKey = real && access?.key === "none";

  useEffect(() => {
    if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
    scrollRaf.current = requestAnimationFrame(() => {
      scrollRaf.current = null;
      bottom.current?.scrollIntoView({ block: "nearest" });
    });
  }, [streaming?.text, streaming?.blocks.length, current?.messages.length]);

  const choose = (next: string) => {
    setChosen(next);
    setProblem(null);
    if (live?.replyId) setLive(null);
    heading.current?.focus();
  };
  const startNew = () => {
    const next = fresh && !data.conversations.some((c) => c.id === fresh) ? fresh : newConversationId();
    setFresh(next);
    choose(next);
  };

  const ask = (text: string, retry = false) => {
    const body = text.trim();
    const target = id || newConversationId();
    const sending = retry ? [] : (attached[id] ?? []);
    if ((!body && !sending.length && !retry) || busy || inFlight.current) return;
    inFlight.current = true;
    if (!id) { setFresh(target); setChosen(target); }
    setProblem(null);
    setDrafts((d) => ({ ...d, [target]: "" }));
    setAttached((a) => ({ ...a, [id]: [], [target]: [] }));
    const controller = new AbortController();
    abort.current = controller;
    deltaBuf.current = "";
    if (flushRaf.current !== null) { cancelAnimationFrame(flushRaf.current); flushRaf.current = null; }
    setLive({ conversationId: target, text: "", blocks: [], working: { kind: "working", id: "working", title: t("Coach is on it"), steps: [{ text: t("Reading your question"), done: false }] } });
    const update = (change: (l: Live) => Live) => {
      if (!mounted.current) return;
      setLive((l) => (l && l.conversationId === target && !l.replyId ? change(l) : l));
    };
    const flushText = () => {
      if (flushRaf.current !== null) { cancelAnimationFrame(flushRaf.current); flushRaf.current = null; }
      const chunk = deltaBuf.current;
      if (!chunk) return;
      deltaBuf.current = "";
      update((l) => ({ ...l, text: l.text + chunk }));
    };
    sendToCoach(target, body, {
      retry, signal: controller.signal, files: sending.map((a) => a.file),
      onEvent: (event) => {
        if (!mounted.current || abort.current !== controller) return;
        if (event.t === "text") {
          deltaBuf.current += event.delta;
          if (flushRaf.current === null) {
            flushRaf.current = requestAnimationFrame(() => {
              flushRaf.current = null;
              if (!mounted.current || abort.current !== controller) return;
              flushText();
            });
          }
        } else if (event.t === "reset") {
          deltaBuf.current = "";
          if (flushRaf.current !== null) { cancelAnimationFrame(flushRaf.current); flushRaf.current = null; }
          update((l) => ({ ...l, text: "" }));
        } else if (event.t === "working") {
          update((l) => ({ ...l, working: event.card }));
        } else if (event.t === "block") {
          const pending = deltaBuf.current;
          deltaBuf.current = "";
          if (flushRaf.current !== null) { cancelAnimationFrame(flushRaf.current); flushRaf.current = null; }
          update((l) => {
            const combined = l.text + pending;
            const b = event.block, at = b.kind === "text" ? -1 : l.blocks.findIndex((x) => x.kind !== "text" && x.id === b.id);
            if (at >= 0) return { ...l, text: combined, blocks: l.blocks.map((x, i) => (i === at ? b : x)) };
            return { ...l, blocks: [...l.blocks, ...(combined.trim() ? [{ kind: "text" as const, text: combined.trim() }] : []), b], text: "" };
          });
        }
      },
    }).then(
      (reply) => {
        if (abort.current !== controller) return;
        inFlight.current = false;
        if (!mounted.current) return;
        flushText();
        setLive((l) => (l && l.conversationId === target ? { ...l, replyId: reply.id } : l));
      },
      (e: unknown) => {
        if (abort.current !== controller) return;
        deltaBuf.current = "";
        if (flushRaf.current !== null) { cancelAnimationFrame(flushRaf.current); flushRaf.current = null; }
        inFlight.current = false;
        if (!mounted.current) return;
        setLive(null);
        if (e instanceof CoachError && e.code === "no_key") setAccess((a) => (a ? { ...a, key: "none" } : a));
        else setProblem(e instanceof Error ? e.message : t("Coach couldn’t answer."));
      },
    );
  };

  const latestAsk = useRef(ask);
  useEffect(() => { latestAsk.current = ask; });

  const thread: ThreadApi = useMemo(() => ({
    conversationId: real ? id : "", busy,
    send: (text) => latestAsk.current(text),
    retry: () => latestAsk.current("", true),
    stop: () => abort.current?.abort(),
  }), [real, id, busy]);

  const suggestions = busy ? [] : current ? current.suggestions : [];

  const CoachAI = platformSlots.coachAI;
  const CoachSetup = platformSlots.coachSetup;
  return (
    <ThreadContext.Provider value={thread}>
      <main className="co-wrap" style={{ "--co-list-w": `${listWidth}px`, "--co-side-w": `${sideWidth}px` } as CSSProperties}>
        {/* With no AI there are no conversations to list or start: the setup screen takes the room. */}
        {needsKey ? null : <aside className="co-list">
          <Button className="co-new" onClick={startNew}>{t("New conversation")}</Button>
          <nav aria-label={t("Conversations")} className="co-convs">
            {fresh && !data.conversations.some((c) => c.id === fresh) ? (
              <button type="button" className="co-conv" aria-current={fresh === id ? "true" : undefined} onClick={() => choose(fresh)}>
                <span>{t(NEW_TITLE)}</span><span>{t("Now")}</span>
              </button>
            ) : null}
            {GROUPS.map((g) => {
              const items = data.conversations.filter((c) => c.group === g);
              if (!items.length) return null;
              return (
                <div key={g} style={{ display: "contents" }}>
                  <span className="co-group">{t(g)}</span>
                  {items.map((c) => (
                    <div key={c.id} className="co-conv-row">
                      <button type="button" className="co-conv" aria-current={c.id === id ? "true" : undefined} onClick={() => choose(c.id)}>
                        <span key={c.title} className="co-conv-title" data-naming={isNaming(c.id) || undefined}>{c.title}</span><span>{c.stamp}</span>
                      </button>
                      {/* Shown on hover or focus: deletes this conversation, the same as Delete in its header. Not while it's answering. */}
                      {real && !(busy && live?.conversationId === c.id) ? (
                        <button type="button" className="co-conv-delete" aria-label={t("Delete “{title}”", { title: c.title })} title={t("Delete")}
                          onClick={() => run("delete", () => deleteConversation(c.id), () => { if (c.id === id) setChosen(null); })}>
                          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              );
            })}
          </nav>
        </aside>}
        {needsKey ? null : <PanelResize label={t("Conversation list width")} panel={LIST_WIDTH} width={listWidth} set={setListWidth} grows="right" />}

        <section id="thread" aria-label={t("Conversation")} className="co-thread">
          <div className="co-head" hidden={needsKey}>
            <h1 ref={heading} tabIndex={-1} aria-busy={naming || undefined}>
              <span key={title} className="co-conv-title" data-naming={naming || undefined}>{title}</span>
              {naming ? <span className="co-naming">{t("Naming…")}</span> : null}
            </h1>
            <div className="co-badges">
              <OriginBadge origin={origin} />
              {real && current && !busy ? (
                <button type="button" className="cc-quiet" onClick={() => run("delete", () => deleteConversation(current.id), () => setChosen(null))}>{t("Delete")}</button>
              ) : null}
            </div>
          </div>

          <div className="co-col">
            {current?.messages.map((m, i, all) =>
              m.from === "you" && answeredOnCard(all[i - 1], m.text) ? null : m.from === "you" ? (
                <div key={m.id} className="co-you-wrap">
                  {m.files?.length ? (
                    <ul className="co-you-files" aria-label={t("Files sent")}>
                      {m.files.map((f) => <li key={f}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M20.5 11.5l-8.1 8.1a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.7-7.7" /></svg>{f}</li>)}
                    </ul>
                  ) : null}
                  <YouSaid text={m.text} />
                </div>
              ) : (
                <div key={m.id} className="co-coach">
                  <Image aria-hidden="true" className="co-avatar" src="/img/coach-head.webp" alt="" width={36} height={36} />
                  <div className="co-blocks">
                    <span className="sr-only">{t("Coach")}</span>
                    {m.blocks.map((b, i) => <CoachBlockView key={b.kind === "text" ? i : b.id} block={b} />)}
                  </div>
                </div>
              ),
            )}
            {streaming ? (
              <div className="co-coach" aria-live="polite">
                <Image aria-hidden="true" className="co-avatar" src="/img/coach-head.webp" alt="" width={36} height={36} />
                <div className="co-blocks">
                  <span className="sr-only">{t("Coach")}</span>
                  {streaming.blocks.map((b, i) => <CoachBlockView key={b.kind === "text" ? `t${i}` : b.id} block={b} />)}
                  {streaming.text ? <p>{streaming.text}</p> : null}
                  {!streaming.text && !streaming.replyId && streaming.working ? <CoachBlockView block={streaming.working} /> : null}
                </div>
              </div>
            ) : null}
            {!current && !streaming && !needsKey ? (
              real ? (
                <div className="co-start">
                  <Image aria-hidden="true" src="/img/coach-head.webp" alt="" width={56} height={56} />
                  <h2>{t("What are we working on?")}</h2>
                  <p>{t("Coach reads what your phone has synced: training, sleep, food and your plan. Attach a photo, a PDF or a file to ask about it.")}</p>
                  <div className="co-starters">
                    {STARTER_TILES.map((s) => (
                      <button key={s.text} type="button" className="co-starter" onClick={() => ask(t(s.text))} disabled={busy}>
                        <span aria-hidden="true" className="co-starter-icon" style={{ background: s.tint, color: `var(--h-${s.hue}-ink)` }}>
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}>{s.icon}</svg>
                        </span>
                        <span className="co-starter-text">{t(s.text)}</span>
                        <svg aria-hidden="true" className="co-starter-go" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                      </button>
                    ))}
                  </div>
                </div>
              ) : <p className="co-empty">{t("This sample conversation has no messages.")}</p>
            ) : null}
            {problem ? <p className="notice" role="alert">{problem}</p> : null}
            {notes.delete ? <p className="notice" role="alert">{notes.delete}</p> : null}

            {needsKey ? (
              <div className="co-setup">
                <Image aria-hidden="true" src="/img/coach-head.webp" alt="" width={56} height={56} />
                <h1>{t("Choose an AI for Coach")}</h1>
                <p>{t("C-LINK is free and open source, and has no AI of its own. Coach talks through one you choose and reads your training here, on this computer. You can switch any time in Coach settings.")}</p>
                {CoachSetup ? <CoachSetup /> : platformSlots.aiSettingsHref ? (
                  <div><LinkButton href={platformSlots.aiSettingsHref} variant="primary">{t("Set up AI")}</LinkButton></div>
                ) : null}
                <div className="co-setup-asks">
                  <h3>{t("Then ask things like")}</h3>
                  <ul>
                    {SETUP_ASKS.map((a) => (
                      <li key={a.text}>
                        <span aria-hidden="true" style={{ background: `color-mix(in srgb, var(--h-${a.hue}) 16%, transparent)`, color: `var(--h-${a.hue}-ink)` }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}>{a.icon}</svg>
                        </span>
                        {t(a.text)}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}

            {needsKey ? null : <div className="co-bottom" ref={bottom}>
              {suggestions.length && !needsKey ? (
                <div className="co-chips">
                  {suggestions.map((s) => <Button key={s} className="co-chip" onClick={() => ask(s)}>{s}</Button>)}
                </div>
              ) : null}
              <Composer
                value={draft} files={files} busy={busy} disabled={needsKey}
                onChange={(text) => setDrafts((d) => ({ ...d, [id]: text }))}
                onFiles={(next) => setAttached((a) => ({ ...a, [id]: next }))}
                onSend={() => ask(draft)}
                onStop={() => abort.current?.abort()}
                tools={CoachAI ? <CoachAI /> : real && access ? (platformSlots.aiSettingsHref
                  ? <Link href={platformSlots.aiSettingsHref} className="co-model" title={t("Change Coach’s AI")}><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg><span>{access.model || t(KEY_WORDS.none)}</span><svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M6 9l6 6 6-6" /></svg></Link>
                  : <span className="co-model" title={t("Coach’s AI")}><svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></svg><span>{access.model || t(KEY_WORDS[access.key])}</span></span>) : null}
              />
            </div>}
          </div>
        </section>

        <PanelResize label={t("Side panel width")} panel={SIDE_WIDTH} width={sideWidth} set={setSideWidth} grows="left" />
        <aside aria-label={t("What Coach is looking at")} className="co-side">
          {data.level ? (
            <div className="co-hero">
              <div className="co-level">
                <svg role="img" aria-label={t("Progress to Coach’s next look: {n} percent", { n: Math.round(data.level.fraction * 100) })} className="no-wipe" width="156" height="156" viewBox="0 0 156 156">
                  <circle cx="78" cy="78" r="70" fill="none" style={{ stroke: "rgba(var(--fg-rgb), 0.08)", strokeWidth: 8 }} />
                  <circle className="cl-ring" cx="78" cy="78" r="70" fill="none" transform="rotate(-90 78 78)"
                    style={{ stroke: "var(--h-mint)", strokeWidth: 8, strokeLinecap: "round", strokeDasharray: `${(data.level.fraction * LEVEL_C).toFixed(1)} ${LEVEL_C.toFixed(1)}` }} />
                </svg>
                <span aria-hidden="true" className="coach-strip" data-pose="wave"><Image src="/img/coach-wave.webp" alt="" width={2688} height={112} unoptimized /></span>
                <span className="co-level-chip">{t("Level {n}", { n: data.level.number })}</span>
              </div>
              <span>{data.level.line}</span><span>{data.level.next}</span>
            </div>
          ) : (
            <div className="co-hello">
              <span aria-hidden="true" className="coach-strip" data-pose="wave"><Image src="/img/coach-wave.webp" alt="" width={2688} height={112} unoptimized /></span>
              <div><strong>{t("Coach")}</strong><span>{t("Reads your training, sleep, gym and food")}</span></div>
            </div>
          )}
          <section className="co-look" aria-labelledby="co-looking-title">
            <h2 id="co-looking-title">{t("What Coach is looking at")}</h2>
            {data.looking.length ? (() => {
              const { load, rest } = splitLoad(data.looking);
              return (
                <>
                  {load ? (
                    <div className="co-load-card">
                      <dl className="co-load">
                        {load.map((p) => <div key={p.label} data-tone={p.tone}><dt>{p.label}</dt><dd className="num">{p.value}</dd></div>)}
                      </dl>
                      <p>{t("Form is fitness minus fatigue.")}</p>
                    </div>
                  ) : null}
                  {rest.length ? (
                    <ul className="co-looks">
                      {rest.map((s) => {
                        const look = s.key ? LOOKS[s.key] : null;
                        const href = look?.href === "settings" ? (platformSlots.aiSettingsHref ? `${platformSlots.aiSettingsHref}?section=memory` : null) : look?.href ?? null;
                        const inner = (
                          <>
                            <span aria-hidden="true" className="co-look-icon" style={look ? { background: `color-mix(in srgb, var(--h-${look.hue}) 15%, transparent)`, color: `var(--h-${look.hue}-ink)` } : undefined}>
                              {look ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}>{look.icon}</svg> : <i />}
                            </span>
                            <span className="co-look-label">{s.label}</span>
                            <span className="co-look-value num">{s.value}</span>
                          </>
                        );
                        return <li key={s.label}>{href ? <Link href={href} className="co-look-row">{inner}</Link> : <div className="co-look-row">{inner}</div>}</li>;
                      })}
                    </ul>
                  ) : null}
                </>
              );
            })() : <p className="co-empty">{t("Nothing from your phone yet")}</p>}
          </section>
          {data.goal ? (
            <section className="co-box">
              <h3>{t("Goal")}</h3>
              <span>{data.goal.title}</span>
              <span>{data.goal.detail}</span>
            </section>
          ) : null}
          {current?.sources.length ? (
            <section className="co-box">
              <h3>{t("Used in this answer")}</h3>
              {current.sources.map((s) => (
                <Link key={`${s.title}-${s.detail}`} href={s.href} className="co-source"><span>{s.title}</span><span>{s.detail}</span></Link>
              ))}
            </section>
          ) : null}
          {platformSlots.aiSettingsHref ? (
            <Link href={platformSlots.aiSettingsHref} className="co-settings">
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></svg>
              <span>{t("Coach settings")}</span>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" }}><path d="M9 6l6 6-6 6" /></svg>
            </Link>
          ) : null}
        </aside>
      </main>
    </ThreadContext.Provider>
  );
}
