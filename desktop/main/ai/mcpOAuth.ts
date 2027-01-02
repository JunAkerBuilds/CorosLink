// Signing in to a hosted MCP server (Hevy, Freddy, …) with OAuth: the SDK finds the server's sign-in, registers
// C-LINK as a client, and we open the athlete's browser. A server may refuse that registration (Strava's does):
// `registrationRefused`. The answer comes back to a one-off listener on 127.0.0.1 on
// a free port (no fixed port to clash with another app). Tokens and the client registration stay in the vault, and
// the SDK refreshes the tokens on its own when they run out.
//
// Two things keep a server signed in: refreshes of the same token share one request (`sharingRefreshes`), and a
// connection made in the background (Coach, the COROS health run) never writes what a sign-in in the browser needs.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { InvalidClientMetadataError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { McpStore } from "./mcpStore";
import { t } from "@/lib/i18n";

const SIGN_IN_MS = 5 * 60_000;
/** How long a refresh's answer is handed to a refresh of the same token that comes just after. */
const REFRESH_KEEP_MS = 30_000;
/** Bounds a hung OAuth refresh so it can never deadlock an MCP server indefinitely. */
const REFRESH_TIMEOUT_MS = 20_000;

interface Answer { status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer }
/** Refreshes in flight or just answered, by token endpoint and refresh token. */
const refreshes = new Map<string, Promise<Answer>>();

function raceSignal<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}

/**
 * `fetch` for MCP servers and their sign-in: refreshes of the same refresh token share one request and its answer.
 * Two parts of the app finding the access token ran out at once (an answer and the event stream, or Coach and the
 * COROS health run) would otherwise both refresh with it. A server that hands out a new refresh token each time takes
 * the old one only once and refuses the second; the SDK then drops the stored tokens, the new ones the first refresh
 * had just saved included, and the server wants a sign-in again.
 */
export function sharingRefreshes(base: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const params = init?.body instanceof URLSearchParams ? init.body : null;
    const token = (init?.method ?? "GET").toUpperCase() === "POST" && params?.get("grant_type") === "refresh_token" ? params.get("refresh_token") : null;
    if (!token) return base(input, init);
    const key = `${input instanceof Request ? input.url : String(input)}\n${token}`;
    let answer = refreshes.get(key);
    if (!answer) {
      // Decouple the shared refresh from any individual caller's AbortSignal, but cap it so a stalled socket can't hang forever.
      const sharedInit: RequestInit = { ...init, signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) };
      const asked = base(input, sharedInit).then(async (r): Promise<Answer> => ({ status: r.status, statusText: r.statusText, headers: [...r.headers], body: await r.arrayBuffer() }));
      answer = asked;
      refreshes.set(key, asked);
      asked.then(
        // Only a refresh that worked is handed on: a passing 5xx shared for 30 s would fail refreshes the server now takes.
        (r) => {
          const forget = () => { if (refreshes.get(key) === asked) refreshes.delete(key); };
          if (r.status >= 200 && r.status < 300) setTimeout(forget, REFRESH_KEEP_MS).unref?.(); else forget();
        },
        () => { if (refreshes.get(key) === asked) refreshes.delete(key); },
      );
    }
    const r = await raceSignal(answer, init?.signal);
    return new Response(r.body.byteLength ? r.body.slice(0) : null, { status: r.status, statusText: r.statusText, headers: r.headers });
  };
}

/**
 * Whether a server won't take C-LINK as a client: it refused the registration (`invalid_client_metadata`, which only a
 * registration answers) or takes none. Nothing the athlete does, or C-LINK sends, changes that.
 */
export const registrationRefused = (error: unknown): boolean =>
  error instanceof InvalidClientMetadataError || (error instanceof Error && error.message.includes("does not support dynamic client registration"));

/** The vault-backed OAuth state of one server. Without `open` it never opens a browser: a server that needs one says so. */
export class VaultOAuth implements OAuthClientProvider {
  /** Set when the server wanted the athlete to sign in and no sign-in was running. */
  needsSignIn = false;
  private expected: string | null = null;

  constructor(
    private readonly store: McpStore,
    private readonly id: string,
    /** The listener's address while signing in; otherwise the one the client was registered with. */
    private readonly redirect: string,
    /** Opens the browser; absent outside a sign-in. */
    private readonly open?: (url: string) => void,
    private readonly scope?: string,
  ) {}

  get redirectUrl(): string { return this.redirect; }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "C-LINK Coach", redirect_uris: [this.redirect],
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none",
      ...(this.scope ? { scope: this.scope } : {}),
    };
  }

  state(): string { return (this.expected = randomBytes(16).toString("base64url")); }
  /** The state sent with the last sign-in, to check the answer against. */
  get sentState(): string | null { return this.expected; }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    const o = (await this.store.secrets(this.id)).oauth;
    // A registration is for one redirect address; a sign-in on another port registers again.
    if (this.open && o?.redirect !== this.redirect) return undefined;
    return o?.client;
  }
  async saveClientInformation(client: OAuthClientInformationMixed): Promise<void> {
    // Outside a sign-in the address stays the one stored: a sign-in running in the browser meanwhile registered with it.
    await this.store.setOAuth(this.id, this.open ? { client, redirect: this.redirect } : { client });
  }
  async tokens(): Promise<OAuthTokens | undefined> { return (await this.store.secrets(this.id)).oauth?.tokens; }
  async saveTokens(tokens: OAuthTokens): Promise<void> { await this.store.setOAuth(this.id, { tokens }); }
  async saveCodeVerifier(verifier: string): Promise<void> {
    // Only a sign-in uses it. A background connection writing one over it while the athlete signs in would make the
    // browser's answer fail ("the answer didn't match").
    if (this.open) await this.store.setOAuth(this.id, { verifier });
  }
  async codeVerifier(): Promise<string> {
    const v = (await this.store.secrets(this.id)).oauth?.verifier;
    if (!v) throw new Error(t("The sign-in was lost. Try again."));
    return v;
  }
  redirectToAuthorization(url: URL): void {
    if (!this.open) { this.needsSignIn = true; return; }
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) throw new Error(t("The server's sign-in page isn't https."));
    this.open(url.href);
  }
  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): Promise<void> {
    if (scope === "all") await this.store.setOAuth(this.id, null);
    else if (scope === "client") await this.store.setOAuth(this.id, { client: undefined, redirect: undefined });
    else if (scope === "tokens") await this.store.setOAuth(this.id, { tokens: undefined });
    else if (scope === "verifier") await this.store.setOAuth(this.id, { verifier: undefined });
  }
}

const PAGE = (title: string) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px -apple-system,system-ui,sans-serif;background:#101214;color:#eef;display:grid;place-items:center;height:100vh;margin:0"><p>${title}</p>`;

/** A listener for one sign-in's answer. `code` resolves with the code once the browser comes back with the right state. */
export async function openCallback(): Promise<{ redirect: string; code: (state: () => string | null) => Promise<string>; close: () => void }> {
  let deliver: (r: { code?: string; state?: string; error?: string }) => void = () => {};
  const arrived = new Promise<{ code?: string; state?: string; error?: string }>((resolve) => { deliver = resolve; });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") { res.writeHead(404).end(); return; }
    const error = url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? undefined;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(PAGE(error ? t("Sign-in didn't finish. Go back to C-LINK.") : t("Signed in. Go back to C-LINK.")));
    deliver({ code: url.searchParams.get("code") ?? undefined, state: url.searchParams.get("state") ?? undefined, error });
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
  const { port } = server.address() as AddressInfo;
  let timer: NodeJS.Timeout | undefined;
  return {
    redirect: `http://127.0.0.1:${port}/callback`,
    code: async (state) => {
      const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(t("Sign-in timed out."))), SIGN_IN_MS); });
      const got = await Promise.race([arrived, timeout]);
      if (got.error) throw new Error(t("Sign-in failed: {reason}", { reason: got.error.slice(0, 200) }));
      if (!got.code || !got.state || got.state !== state()) throw new Error(t("Sign-in failed: the answer didn't match."));
      return got.code;
    },
    close: () => { clearTimeout(timer); server.closeAllConnections(); server.close(); },
  };
}
