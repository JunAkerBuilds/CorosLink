// AI on the desktop: the one place the athlete picks who answers Coach, the workout notes, meal estimates and chat
// titles. It answers the AI page (/api/desktop/ai/*) and is the web code's `hostAI`, so every AI route in src/ asks
// the picked provider. Keys and tokens stay in the vault; nothing here hands one to the page.
import { existsSync } from "node:fs";
import path from "node:path";
import type { CoachModel, ExtraTools } from "@/lib/coach/loop";
import { answerOnce, type HostAI, type HostModel } from "@/server/ai/host";
import { CoachModelError } from "@/server/coach/anthropic";
import { cleanInstructions, type CoachPrefs } from "@/lib/coach/prompt";
import { LOCAL_SERVERS, localBase, provider, PROVIDERS, type Provider, type ProviderId } from "./catalog";
import { checkReach, keyedModel, listModels } from "./keyed";
import { programNames } from "./cli";
import type { AIVault } from "./vault";
import { t } from "@/lib/i18n";

/** The power levels a model takes, lowest first, and the one it uses when none is picked. */
export interface EffortLevels { levels: string[]; default?: string }

/** A saved level is a plain name like "high" or "xhigh"; "" is the model's own default. */
const EFFORT = /^[a-z]{2,16}$/;
/** How long Test connection waits: an agent that unpacks itself on each start (Antigravity on Windows) takes a minute before it answers. */
const TEST_MS = 4 * 60_000;

/** A provider the athlete signs in to (ChatGPT, the CLIs), rather than pasting a key. */
export interface AccountProvider {
  /** False for a program's own sign-in (Claude Code, the CLIs): signing out there would sign every app out. */
  readonly canSignOut?: boolean;
  /** Starts a program for each answer that takes a while (Antigravity): short extras like chat titles skip it. */
  readonly slowStart?: boolean;
  /** The installed program it runs (`claude`, `gemini`, `opencode`), when the athlete may say where it is. */
  readonly programName?: string;
  /** Whether it can answer now, the account it is signed in as, and why not when it can't. */
  status(): Promise<{ ready: boolean; account?: string; problem?: string; program?: string; signingIn?: boolean; signInPage?: boolean; canCancelSignIn?: boolean; canForget?: boolean }>;
  /** Signs in, however the provider does it (a window, a browser). Resolves once signed in, or once started. */
  signIn(): Promise<void>;
  /** Stops a sign-in still under way (Antigravity). */
  cancelSignIn?(): Promise<void>;
  /** Opens the sign-in page again, for an athlete who closed it (Antigravity). */
  openSignInPage?(): Promise<void>;
  signOut(): Promise<void>;
  /** The account's models; "" is the account's own default. */
  models(): Promise<string[]>;
  /** Set by the service: the account calls it with the model its "" turned out to be, whenever it learns it. */
  seen?: (model: string) => void;
  /** The power levels this model takes; absent or null when it has none. */
  efforts?(model: string): Promise<EffortLevels | null>;
  model(model: string, effort?: string): CoachModel;
}

export interface ProviderView {
  id: ProviderId; name: string; group: Provider["group"];
  ready: boolean; model: string; account?: string; problem?: string; keyHint?: string; keyPage?: string;
  /** The saved power level; "" is the model's own default. */
  effort: string;
  /** Where the installed program was found (Claude Code, Gemini CLI, OpenCode). */
  program?: string;
  /** The program's name, when the athlete can say where it is. */
  programName?: string;
  /** A sign-in is open in the browser; the page checks again until it's done. */
  signingIn?: boolean;
  /** The sign-in's page can be opened again. */
  signInPage?: boolean;
  /** The sign-in under way can be cancelled. */
  canCancelSignIn?: boolean;
  /** Whether "Sign out" / "Forget" applies. */
  canForget: boolean;
  /** A sign-in account's own default model ("" picked), as last seen; absent until the account has said. */
  defaultModel?: string;
}

export interface AIStatus { picked: ProviderId | null; localUrl: string | null; providers: ProviderView[]; coach: CoachPrefs }

const said = (error: unknown): { code: string; message: string } =>
  error instanceof CoachModelError ? { code: error.code, message: error.message } : { code: "failed", message: error instanceof Error ? error.message : t("That didn't work.") };

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

type AccountStatus = Awaited<ReturnType<AccountProvider["status"]>>;
const STATUS_TTL_MS = 30_000;

export class AIService implements HostAI {
  /** The athlete's MCP servers' tools for Coach (mcp.ts), set by main.ts. */
  extraTools: () => Promise<ExtraTools | null> = async () => null;
  private readonly statusCache = new Map<ProviderId, { at: number; value: AccountStatus }>();
  private readonly statusPending = new Map<ProviderId, Promise<AccountStatus>>();
  private readonly statusGen = new Map<ProviderId, number>();

  constructor(private readonly vault: AIVault, private readonly accounts: Partial<Record<ProviderId, AccountProvider>> = {}) {
    for (const [id, account] of Object.entries(accounts) as [ProviderId, AccountProvider][]) {
      account.seen = (model) => {
        const name = model.trim().slice(0, 200);
        if (name && this.vault.current.defaults[id] !== name) this.vault.choose({ defaults: { [id]: name } });
      };
    }
  }

  /** HostAI: the tools the athlete turned on, for one answer. */
  tools(): Promise<ExtraTools | null> {
    return this.extraTools();
  }

  private modelOf(p: Provider): string {
    return this.vault.current.models[p.id] ?? p.preferred[0] ?? "";
  }

  private invalidate(id: ProviderId): void {
    this.statusGen.set(id, (this.statusGen.get(id) ?? 0) + 1);
    this.statusCache.delete(id);
    this.statusPending.delete(id);
  }

  private accountStatus(id: ProviderId, fresh = false): Promise<AccountStatus> {
    const account = this.accounts[id];
    if (!account) return Promise.resolve({ ready: false, problem: t("Not in this build yet.") });
    if (!fresh) {
      const hit = this.statusCache.get(id);
      if (hit && Date.now() - hit.at < STATUS_TTL_MS) return Promise.resolve(hit.value);
      const pending = this.statusPending.get(id);
      if (pending) return pending;
    }
    const gen = this.statusGen.get(id) ?? 0;
    const check = account.status()
      .catch((error: unknown): AccountStatus => ({ ready: false, problem: said(error).message }))
      .then((value) => {
        // Only cache settled ready states for the current generation — never cache active sign-in or stale probes.
        if ((this.statusGen.get(id) ?? 0) === gen && value.ready && !value.signingIn) {
          this.statusCache.set(id, { at: Date.now(), value });
        }
        return value;
      })
      .finally(() => { if (this.statusPending.get(id) === check) this.statusPending.delete(id); });
    this.statusPending.set(id, check);
    return check;
  }

  private async ready(p: Provider, fresh = false): Promise<boolean> {
    if (p.group === "account") return (await this.accountStatus(p.id, fresh)).ready;
    if (p.group === "computer") return this.vault.current.localUrl !== null;
    return this.vault.hasSecret(p.id);
  }

  /** One provider as the AI page shows it. */
  private async view(p: Provider, fresh = false): Promise<ProviderView> {
    const base = { id: p.id, name: t(p.name), group: p.group, model: this.modelOf(p), keyHint: p.keyHint, keyPage: p.keyPage, canForget: p.group !== "account" || this.accounts[p.id]?.canSignOut !== false, effort: this.vault.current.efforts[p.id] ?? "" };
    if (p.group !== "account") return { ...base, ready: await this.ready(p) };
    const account = this.accounts[p.id];
    if (!account) return { ...base, ready: false, problem: t("Not in this build yet.") };
    const s = await this.accountStatus(p.id, fresh);
    const { canForget, ...rest } = s;
    const defaultModel = this.vault.current.defaults[p.id];
    return { ...base, ...(account.programName ? { programName: account.programName } : {}), ...rest, ...(canForget !== undefined ? { canForget } : {}), ...(defaultModel ? { defaultModel } : {}) };
  }

  async status(): Promise<AIStatus> {
    const views = await Promise.all(PROVIDERS.map((p) => this.view(p)));
    const { picked, localUrl } = this.vault.current;
    return { picked, localUrl, providers: views, coach: this.prefs() };
  }

  /** What the athlete set for Coach itself, for the Coach route: it goes with every question, the phone's too. */
  prefs(): CoachPrefs {
    const { instructions, charts } = this.vault.current;
    return { instructions, charts };
  }

  /** The picked provider's model, for the web code's AI routes. */
  async model(): Promise<HostModel | null> {
    const p = provider(this.vault.current.picked);
    return p ? this.modelFor(p) : null;
  }

  /** A provider's Coach model with its chosen model, or null while it isn't set up. */
  private async modelFor(p: Provider): Promise<HostModel | null> {
    if (!(await this.ready(p))) return null;
    const model = this.modelOf(p);
    const label = model ? `${t(p.name)} · ${model}` : t(p.name);
    if (p.group === "account") {
      const account = this.accounts[p.id];
      if (!account) return null;
      // A saved level goes only to a model that takes it; another would refuse the request.
      const saved = this.vault.current.efforts[p.id];
      const levels = saved ? await this.effortsFor(p, model) : null;
      return { model: account.model(model, saved && levels?.levels.includes(saved) ? saved : undefined), label, ...(account.slowStart ? { slow: true } : {}) };
    }
    return { model: keyedModel(p, { key: await this.vault.secret(p.id), localUrl: this.vault.current.localUrl }, model), label };
  }

  private async effortsFor(p: Provider, model: string): Promise<EffortLevels | null> {
    if (p.group !== "account") return null;
    return (await this.accounts[p.id]?.efforts?.(model).catch(() => null)) ?? null;
  }

  private async models(p: Provider): Promise<string[]> {
    if (p.group === "account") return (await this.accounts[p.id]?.models()) ?? [];
    return listModels(p, { key: await this.vault.secret(p.id), localUrl: this.vault.current.localUrl });
  }

  /** /api/desktop/ai/*. */
  async answer(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const action = pathname.slice("/api/desktop/ai".length).replace(/^\//, "");
    const body = request.method === "POST" ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const p = provider(body.provider ?? searchParams.get("provider"));
    try {
      if (request.method === "GET" && action === "") return reply(await this.status());

      // Ollama's or LM Studio's own address, whichever answers on this computer.
      if (request.method === "POST" && action === "detect") {
        for (const url of LOCAL_SERVERS) {
          const found = await fetch(`${url}/models`, { signal: AbortSignal.timeout(1500) }).then((r) => { void r.body?.cancel().catch(() => {}); return r.ok; }, () => false);
          if (found) return reply({ url });
        }
        return reply({ error: "not_found", message: t("No Ollama or LM Studio is running on this computer.") }, 404);
      }
      // Coach's own settings: the athlete's instructions and charts on or off. Only what was sent changes.
      if (request.method === "POST" && action === "coach") {
        this.vault.choose({
          ...(typeof body.instructions === "string" ? { instructions: cleanInstructions(body.instructions) } : {}),
          ...(typeof body.charts === "boolean" ? { charts: body.charts } : {}),
        });
        return reply({ coach: this.prefs() });
      }
      if (!p) return reply({ error: "invalid", message: t("Pick a provider.") }, 400);

      // One provider again, without asking every other one (the page does this while a sign-in is open).
      if (request.method === "GET" && action === "provider") return reply({ provider: await this.view(p, true) });

      if (request.method === "GET" && action === "models") return reply({ models: await this.models(p), model: this.modelOf(p) });

      // The power levels a model takes (the provider's own model when none is named), and the saved one.
      if (request.method === "GET" && action === "efforts") {
        const model = searchParams.get("model") ?? this.modelOf(p);
        return reply({ ...((await this.effortsFor(p, model)) ?? { levels: [] }), effort: this.vault.current.efforts[p.id] ?? "" });
      }

      if (request.method === "POST" && action === "effort") {
        const effort = typeof body.effort === "string" ? body.effort : "";
        if (effort && !EFFORT.test(effort)) return reply({ error: "invalid", message: t("Pick a level.") }, 400);
        this.vault.choose({ efforts: { [p.id]: effort } });
        return reply(await this.status());
      }

      if (request.method === "POST" && action === "connect") {
        // A key or a local server: checked by asking it, then kept and picked.
        if (p.group === "account") return reply({ error: "invalid", message: t("Sign in instead.") }, 400);
        const key = typeof body.key === "string" ? body.key.trim() : "";
        let localUrl: string | null = null;
        if (p.group === "computer") {
          localUrl = localBase(body.url);
          if (!localUrl) return reply({ error: "invalid", message: t("Use an http address on this computer or network, or https.") }, 400);
        } else if (!/^[\x21-\x7e]{8,400}$/.test(key)) {
          return reply({ error: "invalid", message: t("That doesn't look like a key.") }, 400);
        }
        const wanted = typeof body.model === "string" && body.model ? body.model : null;
        const { model } = await checkReach(p, { key: key || (p.group === "computer" ? await this.vault.secret(p.id) : null), localUrl }, wanted);
        if (key) await this.vault.setSecret(p.id, key);
        this.vault.choose({ picked: p.id, models: { [p.id]: model }, ...(localUrl ? { localUrl } : {}) });
        return reply(await this.status());
      }

      if (request.method === "POST" && action === "pick") {
        if (!(await this.ready(p))) return reply({ error: "not_ready", message: t("Set up {name} first.", { name: p.name }) }, 400);
        const model = typeof body.model === "string" ? body.model.slice(0, 200) : this.modelOf(p);
        this.vault.choose({ picked: p.id, models: { [p.id]: model } });
        return reply(await this.status());
      }

      // A provider's model, without changing which provider Coach uses.
      if (request.method === "POST" && action === "model") {
        if (typeof body.model !== "string") return reply({ error: "invalid", message: t("Pick a model.") }, 400);
        this.vault.choose({ models: { [p.id]: body.model.slice(0, 200) } });
        return reply(await this.status());
      }

      // One short answer, to show the provider works as set up.
      if (request.method === "POST" && action === "test") {
        const host = await this.modelFor(p);
        if (!host) return reply({ error: "not_ready", message: t("Set up {name} first.", { name: p.name }) }, 400);
        const started = Date.now();
        await answerOnce(host.model, { instructions: "Reply with the single word OK.", prompt: "OK?", signal: AbortSignal.any([AbortSignal.timeout(TEST_MS), request.signal]) });
        return reply({ ok: true, ms: Date.now() - started, label: host.label });
      }

      // Where an installed program is, when C-LINK can't find it; "" goes back to looking for it.
      if (request.method === "POST" && action === "program") {
        const name = this.accounts[p.id]?.programName;
        if (!name) return reply({ error: "invalid", message: t("{name} doesn't run a program.", { name: p.name }) }, 400);
        const file = typeof body.program === "string" ? body.program.trim().replace(/^"(.*)"$/, "$1") : "";
        if (file) {
          // Only the program itself: the page can't point C-LINK at some other file to run.
          const base = file.split(/[\\/]/).pop()!.toLowerCase();
          if (!path.isAbsolute(file) || !programNames(name).includes(base)) {
            return reply({ error: "invalid", message: t("Give the full path to {files}.", { files: programNames(name).join(", ") }) }, 400);
          }
          if (!existsSync(file)) return reply({ error: "invalid", message: t("There's no {file} there.", { file: base }) }, 400);
        }
        this.vault.choose({ programs: { [p.id]: file || undefined } });
        this.invalidate(p.id);
        return reply(await this.status());
      }

      if (request.method === "POST" && action === "signin") {
        const account = this.accounts[p.id];
        if (!account) return reply({ error: "invalid", message: t("{name} isn't in this build yet.", { name: p.name }) }, 400);
        await account.signIn();
        this.invalidate(p.id);
        // Signing in picks it for Coach. A sign-in that finishes later in the browser (Claude Code) is picked by the
        // page once it's done.
        if (await this.ready(p, true)) this.vault.choose({ picked: p.id });
        return reply(await this.status());
      }

      if (request.method === "POST" && (action === "signin-cancel" || action === "signin-page")) {
        const account = this.accounts[p.id];
        if (action === "signin-cancel") await account?.cancelSignIn?.();
        else await account?.openSignInPage?.();
        this.invalidate(p.id);
        return reply(await this.status());
      }

      if (request.method === "POST" && action === "forget") {
        if (p.group === "account") await this.accounts[p.id]?.signOut();
        else if (p.group === "computer") { await this.vault.setSecret(p.id, null); this.vault.choose({ localUrl: null }); }
        else await this.vault.setSecret(p.id, null);
        this.invalidate(p.id);
        if (this.vault.current.picked === p.id) this.vault.choose({ picked: null });
        return reply(await this.status());
      }
    } catch (error) {
      const { code, message } = said(error);
      return reply({ error: code, message }, code === "bad_key" || code === "invalid" ? 400 : 502);
    }
    return reply({ error: "notFound" }, 404);
  }
}
