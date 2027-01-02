// Watchmaker, the AI designer in Studio's inspector (CorosLink's WatchfaceAiPanel + electron/watchfaceAi*.ts). Like
// CorosLink, it runs a program the athlete installed, whatever Coach uses: their Codex CLI with its own harness
// (codex.ts), or their Claude Code with Watchmaker's tools only (claude.ts); the panel picks which. The program
// drives the open face through the editor broker, so every applied step is one undo step and the canvas changes as it
// works. Chats are saved per face. Routes under /api/desktop/studio/watchmaker: status, chats (list, read, delete),
// send (a stream of events, one JSON line each), stop.
import type { AssetStore } from "../automation/assets";
import type { EditorBroker } from "../automation/broker";
import { ChatStore, titleOf, type Chat, type ChatMessage } from "./chats";
import { claudeShell, runClaude } from "./claude";
import { codexAccount, findCodex, NOT_INSTALLED, runCodex } from "./codex";
import { WATCHMAKER_RULES, watchmakerRules } from "./rules";
import { compactDocument, watchmakerTools, type WatchmakerEvent, type WatchmakerTools } from "./tools";
import { t } from "@/lib/i18n";

/** One message for the engine: the rules, the whole prompt, its pictures, and the face's tools. */
export interface EngineJob {
  /** What the panel has shown about who may be billed (`note`). */
  noted?: string;
  instructions: string;
  prompt: string;
  pictures: { name: string; bytes: Buffer }[];
  tools: WatchmakerTools;
  emit(event: WatchmakerEvent): void;
  signal: AbortSignal;
  /** One of the engine's `models`; absent when it offers none (the program's own default then). */
  model?: string;
}

/** Who answers Watchmaker: Codex, Claude Code, or a stand-in in tests and the smoke. */
export interface WatchmakerEngine {
  /** What the panel picks it by. Absent on a stand-in. */
  id?: string;
  /** Shown if checking this engine's status throws. */
  label?: string;
  /** The rules it is given; Codex's when absent. */
  rules?: string;
  /** The models the panel may pick from; the first is the one used until the athlete picks. Absent when it has no choice to offer. */
  models?(): Promise<string[]>;
  /** `shell`: it works with a shell of its own in a temporary folder (the panel says so). `note`: who may be billed, when it isn't a plan. */
  status(): Promise<{ ready: boolean; label: string; account?: string; problem?: string; shell?: boolean; note?: string }>;
  run(job: EngineJob): Promise<{ text: string; edits: number; stopped: boolean }>;
}

/** The installed Codex CLI. Its sign-in and its models are asked at most once a minute, in one go. */
export function codexEngine(assets: AssetStore): WatchmakerEngine {
  let checked: { at: number; program: string; status: Promise<Awaited<ReturnType<typeof codexAccount>>> } | null = null;
  /** One check at a time: the status and the model list are asked for together. */
  const check = (found: string) => {
    const mine = checked;
    if (mine && mine.program === found && Date.now() - mine.at <= 60_000) return mine.status;
    const status = codexAccount(found);
    const entry = checked = { at: Date.now(), program: found, status };
    // One that isn't ready is asked again next time (the athlete may have just signed in).
    void status.then((s) => { if (!s.ready && checked === entry) checked = null; });
    return status;
  };
  const program = async () => {
    const found = await findCodex();
    if (!found) throw new Error(t(NOT_INSTALLED));
    return found;
  };
  return {
    id: "codex",
    label: "Codex CLI",
    async status() {
      const found = await findCodex();
      if (!found) return { ready: false, label: "Codex CLI", problem: t(NOT_INSTALLED) };
      const { models: _models, ...status } = await check(found);
      return { label: "Codex CLI", ...status };
    },
    // Codex's own default first, so that is the one picked to begin with.
    async models() {
      const found = await findCodex();
      return found ? (await check(found)).models ?? [] : [];
    },
    run: async (job) => runCodex({ ...job, program: await program(), assets }),
  };
}

/** What Watchmaker needs of Coach's Claude Code row (ai/claudeCode.ts): where the program is and whether it is signed in. */
export interface ClaudeAccount {
  anyStatus(): Promise<{ ready: boolean; program?: string; account?: string; problem?: string; note?: string }>;
  models(): Promise<string[]>;
}

const CLAUDE_FIRST = "sonnet";

/** The installed Claude Code, signed in to a Claude subscription or an Anthropic Console account. Its sign-in is checked at most once a minute. */
export function claudeEngine(assets: AssetStore, account: ClaudeAccount): WatchmakerEngine {
  const label = "Claude Code";
  let checked: { at: number; status: Awaited<ReturnType<ClaudeAccount["anyStatus"]>> } | null = null;
  const check = async () => {
    if (!checked || Date.now() - checked.at > 60_000 || !checked.status.ready) checked = { at: Date.now(), status: await account.anyStatus() };
    return checked.status;
  };
  return {
    id: "claude",
    label,
    rules: watchmakerRules("claude"),
    // Sonnet first, so it is the one picked to begin with: every Claude plan has it. No "account default" entry.
    models: async () => { const all = (await account.models()).filter(Boolean); return [...all.filter((m) => m === CLAUDE_FIRST), ...all.filter((m) => m !== CLAUDE_FIRST)]; },
    async status() {
      const { ready, program, account: who, problem, note } = await check();
      return { ready, label, ...(who ? { account: who } : {}), ...(problem ? { problem } : {}), ...(note ? { note } : {}), shell: !!program && (await claudeShell(program)) };
    },
    async run(job) {
      // Asked afresh: the athlete may have signed in to another account within the minute.
      checked = null;
      const { ready, program, problem, note } = await check();
      if (!ready || !program) throw new Error(problem ?? t("Not signed in to Claude Code."));
      // It changed since the message was let through: still nothing billed that the panel hasn't shown.
      if (note && job.noted !== note) throw new Error(note);
      // With a shell where Claude Code can sandbox it, and the rules that go with it.
      const shell = await claudeShell(program);
      return runClaude({ ...job, instructions: watchmakerRules(shell ? "claude-shell" : "claude"), program, assets, shell, console: !!note });
    },
  };
}

export interface WatchmakerDeps {
  broker: EditorBroker;
  assets: AssetStore;
  projectsDir: string;
  /** Who can answer, in the order they are offered. With none picked, the first one that is ready answers. */
  engine: WatchmakerEngine | WatchmakerEngine[];
}

type EngineStatus = Awaited<ReturnType<WatchmakerEngine["status"]>>;

const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_URL = 12 * 1024 * 1024;

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const uuid = () => crypto.randomUUID();

/** The earlier conversation as text (pictures by id): Codex starts fresh for every message. */
export function historyOf(messages: ChatMessage[]): string {
  return messages.map((m) => {
    if (m.role === "user") {
      const attached = m.attachments?.length ? `\n(Attached: ${m.attachments.map((a) => `${a.use === "reference" ? "design reference" : "screenshot"} ${a.assetId}`).join(", ")})` : "";
      return `Person: ${m.text}${attached}`;
    }
    const did = [
      m.edits ? `Applied ${m.edits} step${m.edits === 1 ? "" : "s"} to the face.` : "",
      m.pictures?.length ? `Pictures made: ${m.pictures.map((p) => `${p.why ?? "image"} ${p.assetId}`).join(", ")}.` : "",
      m.stopped ? "Stopped by the person." : "", m.error ? `Failed: ${m.error}` : "",
    ].filter(Boolean).join(" ");
    return `Watchmaker: ${[m.text, did ? `(${did})` : ""].filter(Boolean).join("\n") || "(No answer.)"}`;
  }).join("\n\n");
}

/** The design reference the person picked most recently, if any. */
export const latestReference = (messages: ChatMessage[]) => [...messages].reverse().flatMap((m) => m.attachments ?? []).find((a) => a.use === "reference");

export class Watchmaker {
  readonly chats: ChatStore;
  private readonly running = new Map<string, AbortController>();

  constructor(private readonly deps: WatchmakerDeps) {
    this.chats = new ChatStore(deps.projectsDir);
  }

  private async picture(assetId: string): Promise<{ name: string; bytes: Buffer } | null> {
    try {
      const a = await this.deps.assets.get(assetId);
      return { name: `${assetId}.${a.mime.split("/")[1]}`, bytes: a.bytes };
    } catch { return null; }
  }

  private get engines(): WatchmakerEngine[] {
    return Array.isArray(this.deps.engine) ? this.deps.engine : [this.deps.engine];
  }

  private async statusOf(e: WatchmakerEngine, i: number): Promise<EngineStatus & { id: string; models: string[] }> {
    const [models, status] = await Promise.all([
      e.models?.().catch(() => []) ?? Promise.resolve([]),
      e.status().catch((error: unknown): EngineStatus => ({
        ready: false,
        label: e.label ?? "Codex CLI",
        problem: error instanceof Error ? error.message : String(error),
      })),
    ]);
    return { id: e.id ?? String(i), models, ...status };
  }

  /** Every engine with how it stands, and the one that answers: `picked` when it is offered, else the first that is ready. */
  private async pick(picked?: unknown): Promise<{ engine: WatchmakerEngine; id: string; status: EngineStatus; models: string[]; all: (EngineStatus & { id: string; models: string[] })[] }> {
    const engines = this.engines;
    const all = await Promise.all(engines.map((e, i) => this.statusOf(e, i)));
    let at = typeof picked === "string" && picked ? all.findIndex((s) => s.id === picked) : -1;
    if (at < 0) at = Math.max(0, all.findIndex((s) => s.ready));
    const { id, models, ...status } = all[at];
    return { engine: engines[at], id, status, models, all };
  }

  /** `picked`: the engine the panel has chosen, if any. */
  async status(picked?: unknown) {
    const { id, status, models, all } = await this.pick(picked);
    return { ...status, ...(models.length > 1 ? { models } : {}), ...(all.length > 1 ? { id, engines: all.map(({ account: _account, ...rest }) => rest) } : {}), running: [...this.running.keys()] };
  }

  /** One message: saved, answered as a stream of events, and the answer saved. */
  async send(body: Record<string, unknown>): Promise<Response> {
    const projectId = typeof body.project === "string" ? body.project : "";
    const text = typeof body.text === "string" ? body.text.trim().slice(0, 20_000) : "";
    const raw = Array.isArray(body.attachments) ? body.attachments.slice(0, MAX_ATTACHMENTS) : [];
    if (!text && !raw.length) return reply({ error: "invalid", message: t("Say what to change.") }, 400);
    if (this.running.has(projectId)) return reply({ error: "busy", message: t("Watchmaker is still working on this face.") }, 409);
    // When the panel already picked an engine, check only that one so an unchosen CLI isn't spawned.
    const chosenIndex = typeof body.engine === "string" && body.engine ? this.engines.findIndex((e) => e.id === body.engine) : -1;
    let answering: WatchmakerEngine, engine: EngineStatus, models: string[];
    if (chosenIndex >= 0) {
      answering = this.engines[chosenIndex];
      const { id: _id, models: m, ...status } = await this.statusOf(answering, chosenIndex);
      engine = status;
      models = m;
    } else {
      ({ engine: answering, status: engine, models } = await this.pick(body.engine));
    }
    // Only a model the engine offers is passed on; anything else is its first.
    const model = typeof body.model === "string" && models.includes(body.model) ? body.model : models[0] ?? "";
    if (!engine.ready) return reply({ error: "not_ready", message: engine.problem ?? t(NOT_INSTALLED) }, 400);
    // Nothing that may be billed by use runs until the panel has shown so (`noted`).
    if (engine.note && body.noted !== engine.note) return reply({ error: "note", message: engine.note }, 409);

    let chat: Chat;
    try {
      chat = typeof body.chatId === "string" && body.chatId ? await this.chats.load(projectId, body.chatId) : this.chats.fresh(projectId);
    } catch (error) {
      return reply({ error: "invalid", message: error instanceof Error ? error.message : t("That chat couldn't be opened.") }, 400);
    }
    const attachments: NonNullable<ChatMessage["attachments"]> = [];
    for (const a of raw as { dataUrl?: unknown; use?: unknown }[]) {
      if (typeof a?.dataUrl !== "string" || a.dataUrl.length > MAX_ATTACHMENT_URL) return reply({ error: "invalid", message: t("Pictures go in as PNG, JPEG or WebP, up to 8 MB.") }, 400);
      try { attachments.push({ assetId: await this.deps.assets.putDataUrl(a.dataUrl), use: a.use === "screenshot" ? "screenshot" : "reference" }); } catch (error) {
        return reply({ error: "invalid", message: error instanceof Error ? error.message : t("That picture can't be read.") }, 400);
      }
    }
    const earlier = [...chat.messages];
    const asked: ChatMessage = { id: uuid(), role: "user", at: new Date().toISOString(), text, ...(attachments.length ? { attachments } : {}) };
    chat.messages.push(asked);
    if (earlier.length === 0) chat.title = titleOf(text, attachments.length);
    await this.chats.save(chat);

    const abort = new AbortController();
    this.running.set(projectId, abort);
    // Who answered, without the account's email.
    const by = model ? `${engine.label} · ${model}` : engine.label;
    const answer: ChatMessage = { id: uuid(), role: "assistant", at: new Date().toISOString(), text: "", steps: [], pictures: [], by };
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const send = (event: unknown) => { try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); } catch { /* the page went away; the work carries on and is saved */ } };
        send({ t: "start", chat: { id: chat.id, title: chat.title }, asked, answer: { id: answer.id, by: answer.by } });
        const stepAt = new Map<string, number>();
        const emit = (event: WatchmakerEvent) => {
          if (event.t === "step") { stepAt.set(event.id, answer.steps!.length); answer.steps!.push({ tool: event.tool, label: event.label, ok: true }); }
          if (event.t === "step-done") { const s = answer.steps![stepAt.get(event.id) ?? -1]; if (s) { s.ok = event.ok; if (event.message) s.message = event.message; } }
          if (event.t === "picture") answer.pictures!.push({ assetId: event.assetId, why: event.why });
          if (event.t === "plan") answer.plan = event.items;
          send(event);
        };
        try {
          const tools = watchmakerTools({ broker: this.deps.broker, assets: this.deps.assets, projectId });
          const doc = await tools.read(abort.signal);
          // With the message: the person's pictures, the design reference they picked earlier, and the face as it is now.
          const pictures: { name: string; bytes: Buffer }[] = [];
          const lines: string[] = [];
          for (const a of attachments) { const f = await this.picture(a.assetId); if (f) { pictures.push(f); lines.push(`${a.use === "reference" ? "Design reference" : "Screenshot"} ${a.assetId}`); } }
          const ref = attachments.some((a) => a.use === "reference") ? null : latestReference(earlier);
          if (ref) { const f = await this.picture(ref.assetId); if (f) { pictures.push(f); lines.push(`Design reference from earlier ${ref.assetId}`); } }
          const shot = await tools.run("render_preview", { resolution: (doc.capabilities as { placement?: { width?: number } })?.placement?.width }, abort.signal);
          const preview = shot.pictures?.[0];
          if (preview) { const f = await this.picture(preview.assetId); if (f) { pictures.push(f); lines.push(`The face now (${preview.assetId})`); } }
          const prompt = [
            earlier.length ? `The conversation so far:\n\n${historyOf(earlier)}` : "",
            `The open face:\n${JSON.stringify(compactDocument(doc))}`,
            `The person now asks:\n\n${text || "Use the attached picture."}`,
            lines.length ? `(Pictures with this message, in order: ${lines.join("; ")}.)` : "",
          ].filter(Boolean).join("\n\n");
          const outcome = await answering.run({ instructions: answering.rules ?? WATCHMAKER_RULES, prompt, pictures, tools, emit, signal: abort.signal, ...(model ? { model } : {}), ...(engine.note ? { noted: engine.note } : {}) });
          answer.text = outcome.text || (outcome.stopped ? "" : t("Done."));
          answer.edits = outcome.edits;
          if (outcome.stopped) answer.stopped = true;
        } catch (error) {
          if (abort.signal.aborted) answer.stopped = true;
          else answer.error = error instanceof Error ? error.message : t("Watchmaker couldn't finish.");
        } finally {
          this.running.delete(projectId);
          chat.messages.push(answer);
          await this.chats.save(chat).catch(() => undefined);
          send({ t: "done", message: answer, chat: { id: chat.id, title: chat.title } });
          try { controller.close(); } catch { /* closed */ }
        }
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
  }

  stop(projectId: string): boolean {
    const run = this.running.get(projectId);
    run?.abort();
    return !!run;
  }

  /** /api/desktop/studio/watchmaker[/…]. Null when the path isn't one of these. */
  async answer(request: Request): Promise<Response | null> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/desktop/studio/watchmaker")) return null;
    const route = url.pathname.slice("/api/desktop/studio/watchmaker".length) || "/";
    const get = request.method === "GET";
    if (!get && request.headers.get("x-clink-hub") !== "1") return reply({ error: "forbidden", message: t("Not from this app.") }, 403);
    const body = get ? {} : ((await request.json().catch(() => ({}))) as Record<string, unknown>);
    const project = get ? url.searchParams.get("project") ?? "" : typeof body.project === "string" ? body.project : "";
    try {
      if (get && route === "/") return reply(await this.status(url.searchParams.get("engine")));
      if (get && route === "/running") return reply({ running: [...this.running.keys()] });
      if (get && route === "/chats") return reply({ chats: await this.chats.list(project) });
      const m = /^\/chats\/([a-f0-9-]{36})(\/delete)?$/i.exec(route);
      if (get && m && !m[2]) return reply({ chat: await this.chats.load(project, m[1]) });
      if (!get && m?.[2]) { await this.chats.remove(project, m[1]); return reply({ chats: await this.chats.list(project) }); }
      if (!get && route === "/send") return await this.send(body);
      if (!get && route === "/stop") return reply({ stopped: this.stop(project) });
    } catch (error) {
      return reply({ error: "failed", message: error instanceof Error ? error.message : t("That didn't work.") }, 400);
    }
    return reply({ error: "notFound" }, 404);
  }
}
