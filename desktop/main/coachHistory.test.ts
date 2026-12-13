import { describe, expect, it, vi } from "vitest";
import { setLocalAccountServer } from "@/server/local/http";
import { coachHistory } from "@/server/coach/history";
import { applyPull, applyPushed, batches, emptyState, visible, visibleOne, type Unsent } from "@/data/sync/state";
import { byteLength, MAX_ITEM_BYTES } from "@/data/sync/size";
import { LocalStore } from "./localStore";

describe("Coach history", () => {
  it("reads past page 80, then consumes only changes, deletes and resets on restore", async () => {
    const store = new LocalStore(":memory:");
    try {
      setLocalAccountServer(store);
      const handle = vi.spyOn(store, "handle");
      store.seed(Array.from({ length: 40_000 }, (_, n) => ({ collection: "activity.journal", id: String(n), body: { note: "old" } })));
      store.write([{ collection: "activity", id: "latest", body: { name: "New run" } }]);
      expect(await coachHistory(store.token)).toMatchObject([{ id: "latest", body: { name: "New run" } }]);
      expect(handle).toHaveBeenCalledTimes(81);
      store.write([{ collection: "activity", id: "latest", body: { name: "Edited" } }]);
      expect(await coachHistory(store.token)).toMatchObject([{ id: "latest", body: { name: "Edited" } }]);
      expect(handle).toHaveBeenCalledTimes(82);
      store.write([{ collection: "activity", id: "latest", deleted: true }]);
      expect(await coachHistory(store.token)).toEqual([]);
      store.replaceWith([{ collection: "activity", id: "backup", body: { name: "Restored" } }]);
      expect(await coachHistory(store.token)).toMatchObject([{ id: "backup" }]);
      expect(await coachHistory("wrong")).toMatchObject({ status: 401 });
    } finally { store.close(); }
  }, 20000);

  it("yields between large recordings and keeps an individual row larger than a compact page", async () => {
    const store = new LocalStore(":memory:");
    try {
      setLocalAccountServer(store);
      const handle = vi.spyOn(store, "handle");
      store.seed([110, 110, 230].map((size, i) => ({
        collection: "activity.detail", id: String(i), body: { data: "a".repeat(size * 1024) },
      })));
      expect(await coachHistory(store.token)).toHaveLength(3);
      expect(handle).toHaveBeenCalledTimes(3);
      const normal = await store.handle(new Request("http://local.invalid/api/v1/me/sync", {
        headers: { Authorization: "Bearer " + store.token },
      }));
      expect((await normal.json()).items).toHaveLength(3);
    } finally { store.close(); }
  });

  it("refuses to answer from incomplete data when the store stops advancing", async () => {
    setLocalAccountServer({ handle: async () => Response.json({ items: [], cursor: 0, more: true }) });
    expect(await coachHistory("stalled")).toMatchObject({ status: 502 });
  });
});

describe("large Coach replies", () => {
  const entries = Array.from({ length: 160 }, (_, i) => ({
    id: String(i), name: "Entraînement " + i, text: "跑步".repeat(340),
  }));
  const blocks = [{ kind: "text", text: "Your plan" }, { kind: "planDraft", id: "draft", draft: { name: "32 weeks", entries } }];
  const plan = { id: "plan", entries, phases: [], weekCount: 32, name: "32 weeks" };
  const message = { conversationId: "a", n: 1, at: 2, message: { id: "r", from: "coach", blocks } };
  const journal = { collection: "activity.journal", id: "j", body: { note: "Unrelated" }, at: 3 };
  const edits: Unsent[] = [{ collection: "coach.message", id: "a.0001", body: message, at: 1 },
    { collection: "training.plan", id: "plan", body: plan, at: 2 }, journal];
  it("retains native previews and restores the full plan and card after push, pull and backup", async () => {
    expect(byteLength(JSON.stringify(message))).toBeGreaterThan(MAX_ITEM_BYTES);
    const store = new LocalStore(":memory:");
    try {
      const [changes] = batches(edits);
      expect(changes).toHaveLength(3);
      const reply = await store.handle(new Request("http://local.invalid/api/v1/me/sync", {
        method: "POST", headers: { Authorization: "Bearer " + store.token }, body: JSON.stringify({ changes }),
      }));
      expect(reply.status).toBe(200);
      const state = applyPushed(emptyState(), changes, (await reply.json()).results);
      expect(state.items["coach.message/a.0001"].body).toEqual(message);
      expect(state.items["training.plan/plan"].body).toEqual(plan);
      expect(store.get("coach.message", "a.0001")).toMatchObject({ message: { blocks: [blocks[0], { kind: "planDraft", title: "32 weeks" }] } });
      const preview = store.get("coach.message", "a.0001")!;
      const echo = JSON.parse(JSON.stringify(preview));
      delete echo.message.packedBlocks;
      store.write([{ collection: "coach.message", id: "a.0001", body: echo }]);
      expect(store.get("coach.message", "a.0001")).toEqual(preview);
      store.replaceWith(store.items());
      const pull = await store.handle(new Request("http://local.invalid/api/v1/me/sync", { headers: { Authorization: "Bearer " + store.token } }));
      const after = applyPull(emptyState(), await pull.json());
      expect(after.state.items["training.plan/plan"].body).toEqual(plan);
      expect(after.state.items["coach.message/a.0001"].body).toEqual(message);
      expect(after.state.items["activity.journal/j"].body).toEqual(journal.body);
    } finally { store.close(); }
  });
  it("isolates oversize multibyte changes and a malformed packed item", () => {
    const huge = { ...journal, id: "large", body: { note: "界".repeat(90_000) } };
    expect(batches([huge, journal])).toEqual([[huge], [journal]]);
    const result = applyPull(emptyState(), { cursor: 2, more: false, items: [
      { collection: "training.plan", id: "bad", version: 1, body: { entries: { deflateV1: "?", bytes: 24 } } },
      { ...journal, version: 2 },
    ] });
    expect(result.invalid).toBe(true);
    expect(result.state.items["training.plan/bad"].version).toBe(1);
    expect(visibleOne(result.state, "training.plan", "bad")).toBeUndefined();
    expect(visible(result.state, "training.plan")).toEqual([]);
    expect(applyPull(result.state, { cursor: 2, more: false, items: [] }).invalid).toBe(true);
    const fixed = applyPull(result.state, { cursor: 3, more: false, items: [
      { collection: "training.plan", id: "bad", version: 3, body: { entries: [] } },
    ] });
    expect(fixed.invalid).toBe(false);
    expect(visibleOne(fixed.state, "training.plan", "bad")?.version).toBe(3);
    expect(result.state.items["activity.journal/j"].body).toEqual(journal.body);
  });
});
