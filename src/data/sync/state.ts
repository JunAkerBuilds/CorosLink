// The browser's copy of the person's synced items and the rules for changing it (docs/sync-contract.md
// section 3). Pure: the engine in ./engine.ts adds the network, the timers and IndexedDB around it.
import { byteLength, MAX_ITEM_BYTES, readBody, wireBody } from "./size";
import { canonical } from "./canonical";

export interface StoredItem { collection: string; id: string; version: number; body: unknown; lastReadableBody?: unknown }

/**
 * An edit made here that the server has not confirmed yet. `body` absent means a delete. `base` is the version
 * the server said the item had when it refused the edit as out of date.
 */
export interface Unsent { collection: string; id: string; body?: unknown; deleted?: true; at: number; base?: number }

export interface SyncState {
  /** The highest version pulled. */
  cursor: number;
  /** Live items as the server has them, by `collection/id`. */
  items: Record<string, StoredItem>;
  /** Edits waiting to be sent, by `collection/id`. They are laid over `items` when reading. */
  unsent: Record<string, Unsent>;
  /** Raw unreadable records stay at their real versions, invisible and protected until repaired. */
  invalid?: Record<string, true>;
}

export interface ServerItem { collection: string; id: string; version: number; deleted?: boolean; body?: unknown }
/**
 * `hub`: this pull changed the shared Training Hub sign-in (the server kept the session itself).
 * `connections`: it changed these shared connections (Hevy, intervals.icu), whose keys the server kept too.
 */
export interface PullPage { items: ServerItem[]; cursor: number; more: boolean; hub?: "session" | "signedOut"; connections?: string[] }
/** `conflict`: the item had changed on the server since this browser read it, so the edit was not written. */
export interface PushResult { collection: string; id: string; version: number; changed?: boolean; conflict?: boolean }

export const emptyState = (): SyncState => ({ cursor: 0, items: {}, unsent: {} });
export const keyOf = (collection: string, id: string): string => `${collection}/${id}`;

const isBag = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a: unknown, b: unknown): boolean => canonical(a ?? null) === canonical(b ?? null);

/**
 * Two edits of one item brought together, field by field (docs/sync-contract.md section 3): a field only one
 * side changed since `base` keeps that side's value; a field both changed keeps `mine`, unless both hold
 * objects, which are merged the same way. Lists are one value. Without a `base` every differing field is `mine`.
 */
export function merge3(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (!isBag(mine) || !isBag(theirs)) return mine;
  const from = isBag(base) ? base : {};
  const out: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const m = mine[key], t = theirs[key], b = from[key];
    const value = same(m, b) ? t : same(t, b) ? m : isBag(m) && isBag(t) ? merge3(b, m, t) : m;
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * One pulled page applied. Nothing typed here is dropped for a change made elsewhere:
 * - an unsent edit and a remote change to the same item are merged field by field (`merge3`), and what still
 *   differs from the server stays unsent;
 * - an edit wins over a deletion, whichever side made which: an item edited here and deleted elsewhere is
 *   sent again, and an item deleted here and edited elsewhere stays.
 * Returns the new state and whether anything a screen reads changed.
 */
export function applyPull(state: SyncState, page: PullPage): { state: SyncState; changed: boolean; collections: Set<string>; invalid: boolean } {
  const items = { ...state.items }, unsent = { ...state.unsent };
  const blocked = { ...state.invalid };
  const collections = new Set<string>();
  for (const raw of page.items) {
    const key = keyOf(raw.collection, raw.id), had = items[key], edit = unsent[key];
    const wasBlocked = blocked[key];
    if (wasBlocked) delete blocked[key];
    let item: ServerItem;
    try { item = { ...raw, body: readBody(raw.collection, raw.body) }; }
    catch {
      // An offline edit must still merge against its last good base after a damaged row
      // is repaired, even if more damaged versions arrive or the app restarts first.
      items[key] = { collection: raw.collection, id: raw.id, version: raw.version, body: raw.body,
        ...(edit && had ? { lastReadableBody: wasBlocked ? had.lastReadableBody : had.body } : {}) };
      blocked[key] = true;
      collections.add(raw.collection);
      continue;
    }
    if (item.deleted) {
      if (had) { delete items[key]; collections.add(raw.collection); }
      // Deleted on both sides: done. Edited here: the edit stands and is sent again.
      if (edit?.deleted) { delete unsent[key]; collections.add(raw.collection); }
      continue;
    }
    const base = wasBlocked ? had?.lastReadableBody : had?.body;
    const moved = !had || ((wasBlocked || had.version !== item.version) && !same(base, item.body));
    items[key] = { collection: item.collection, id: item.id, version: item.version, body: item.body };
    if (wasBlocked || moved) collections.add(raw.collection);
    if (!edit) continue;
    if (edit.deleted) {
      // Edited elsewhere since: the item stays.
      if (moved) delete unsent[key];
      continue;
    }
    if (same(edit.body, item.body)) { delete unsent[key]; continue; }
    if (!moved) continue;
    const merged = merge3(base, edit.body, item.body);
    if (same(merged, item.body)) delete unsent[key];
    else unsent[key] = { collection: edit.collection, id: edit.id, body: merged, at: edit.at + 1e-6 };
  }
  const invalid = Object.keys(blocked).length > 0;
  return { state: { cursor: Math.max(state.cursor, page.cursor), items, unsent, ...(invalid ? { invalid: blocked } : {}) }, changed: collections.size > 0, collections, invalid };
}

/** An edit made here, kept until the server takes it. */
export function applyEdit(state: SyncState, edit: Unsent): SyncState {
  const key = keyOf(edit.collection, edit.id), had = state.items[key];
  const unsent = { ...state.unsent };
  // Nothing to send when the edit puts back exactly what the server has, or deletes what it never had.
  if ((edit.deleted && !had) || (!edit.deleted && had && canonical(had.body) === canonical(edit.body))) delete unsent[key];
  else unsent[key] = edit;
  return { ...state, unsent };
}

/** The version an edit is sent against: what the server last told this browser the item had. */
export function baseOf(state: SyncState, edit: Unsent): number {
  return Math.max(state.items[keyOf(edit.collection, edit.id)]?.version ?? 0, edit.base ?? 0);
}

/**
 * The server's answer to a push. An edit that was changed again while the request was in flight stays unsent,
 * and so does one the server refused as out of date (`conflict`): the next pull brings the newer item, the two
 * are merged, and it is sent again. Versions above the cursor do not move it: the next pull re-reads those
 * items and finds them identical.
 */
export function applyPushed(state: SyncState, sent: Unsent[], results: PushResult[]): SyncState {
  const items = { ...state.items }, unsent = { ...state.unsent };
  const answers = new Map(results.map((r) => [keyOf(r.collection, r.id), r]));
  for (const edit of sent) {
    const key = keyOf(edit.collection, edit.id), answer = answers.get(key);
    if (!answer) continue;
    const version = answer.version;
    if (answer.conflict) {
      if (unsent[key]) unsent[key] = { ...unsent[key], base: Math.max(unsent[key].base ?? 0, version) };
      continue;
    }
    if (edit.deleted) delete items[key];
    else items[key] = { collection: edit.collection, id: edit.id, version, body: prepared.get(edit)?.original.body ?? edit.body };
    if (unsent[key] && unsent[key].at === edit.at) delete unsent[key];
  }
  return { ...state, items, unsent };
}

const itemsByCollection = new WeakMap<Record<string, StoredItem>, Map<string, [string, StoredItem][]>>();

function bucketOf(items: Record<string, StoredItem>): Map<string, [string, StoredItem][]> {
  let map = itemsByCollection.get(items);
  if (map) return map;
  map = new Map();
  for (const key in items) {
    const item = items[key];
    let list = map.get(item.collection);
    if (!list) { list = []; map.set(item.collection, list); }
    list.push([key, item]);
  }
  itemsByCollection.set(items, map);
  return map;
}

/** What a screen sees: the server's items with the unsent edits laid over them. */
export function visible(state: SyncState, collection: string): StoredItem[] {
  const out: StoredItem[] = [];
  const entries = bucketOf(state.items).get(collection);
  if (entries) {
    for (let i = 0; i < entries.length; i++) {
      const [key, item] = entries[i];
      const edit = state.unsent[key];
      if (state.invalid?.[key] || edit?.deleted) continue;
      out.push(edit ? { ...item, body: edit.body } : item);
    }
  }
  for (const key in state.unsent) {
    const edit = state.unsent[key];
    if (edit.collection === collection && !edit.deleted && !state.items[key]) out.push({ collection, id: edit.id, version: 0, body: edit.body });
  }
  return out;
}

export function visibleOne(state: SyncState, collection: string, id: string): StoredItem | undefined {
  const key = keyOf(collection, id), edit = state.unsent[key], had = state.items[key];
  if (state.invalid?.[key]) return undefined;
  if (edit) return edit.deleted ? undefined : { collection, id, version: had?.version ?? 0, body: edit.body };
  return had;
}

// An immutable edit stays the same object until it is changed, acknowledged or merged. Retrying
// an offline push must not recompress a large reply. Keep wire-only data out of the local cache.
interface Prepared { original: Unsent; wire: Unsent; bytes: number }
const prepared = new WeakMap<Unsent, Prepared>();
export function preparePush(edit: Unsent): Prepared {
  const cached = prepared.get(edit);
  if (cached) return cached;
  const raw = byteLength(JSON.stringify(edit.body ?? null));
  const body = wireBody(edit.collection, edit.body, raw);
  const wire = body === edit.body ? edit : { ...edit, body };
  const value = { original: edit, wire, bytes: wire === edit ? raw : byteLength(JSON.stringify(body)) };
  prepared.set(edit, value);
  prepared.set(wire, value);
  return value;
}

/** Unsent edits cut into requests the server takes: at most 200 changes and about 900 KB each. */
export function batches(unsent: Unsent[], maxChanges = 200, maxBytes = 900_000): Unsent[][] {
  const out: Unsent[][] = [];
  let batch: Unsent[] = [], bytes = 0;
  for (const edit of unsent) {
    const entry = preparePush(edit);
    const size = entry.bytes + 256;
    // Isolate unrepresentable legacy edits. The engine keeps them pending and can still send every other batch.
    if (entry.bytes > MAX_ITEM_BYTES) {
      if (batch.length) out.push(batch);
      out.push([edit]);
      batch = []; bytes = 0;
      continue;
    }
    if (batch.length && (batch.length >= maxChanges || bytes + size > maxBytes)) { out.push(batch); batch = []; bytes = 0; }
    batch.push(entry.wire);
    bytes += size;
  }
  if (batch.length) out.push(batch);
  return out;
}
