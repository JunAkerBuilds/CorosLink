// Leaving the sample athlete ("Just look around") when the athlete connects something of their own: signing in to
// COROS on Connections while sample view is on. The sign-in belongs to their own data, so it is saved there, not in
// the sample store, and the app goes back to their data (main.ts). Pairing a phone does the same (phones/sessions.ts).
import { SHARED_COLLECTION, SHARED_ID } from "@/server/hub/shared";
import type { LocalAccountServer } from "@/server/local/http";

const isBag = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a sync push is the COROS sign-in being saved (`hub.session` / `me` with a body, not a sign-out). */
export function isCorosSignIn(raw: string): boolean {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return false; }
  const changes = isBag(parsed) ? parsed.changes : null;
  return Array.isArray(changes) && changes.some((c) => isBag(c) && c.collection === SHARED_COLLECTION && c.id === SHARED_ID && c.deleted !== true && isBag(c.body));
}

interface Store extends LocalAccountServer { readonly token: string }

/**
 * The sample store as the app's server, but a COROS sign-in goes to the real store, with the real store's token,
 * and `leave` is called once it is saved there.
 */
export function sampleServer(sample: Store, real: Store, leave: () => void): LocalAccountServer {
  return {
    async handle(request) {
      const { pathname } = new URL(request.url);
      if (request.method !== "POST" || pathname !== "/api/v1/me/sync" || request.headers.get("authorization") !== `Bearer ${sample.token}`) return sample.handle(request);
      const raw = await request.text();
      const forward = (store: Store) => store.handle(new Request(request.url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${store.token}` }, body: raw }));
      if (!isCorosSignIn(raw)) return forward(sample);
      const answer = await forward(real);
      if (answer.ok) leave();
      return answer;
    },
  };
}
