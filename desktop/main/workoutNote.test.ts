import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { POST } from "@/app/api/ai/note/route";
import { setLocalAccountServer } from "@/server/local/http";
import { LocalStore } from "./localStore";

const write = vi.fn();
let store: LocalStore;
vi.mock("@/server/ai/caller", () => ({ callerOf: () => ({ token: store.token, limitKey: "test" }) }));
vi.mock("@/server/coach/access", () => ({ askAllowed: () => true }));
vi.mock("@/server/ai/writer", async (load) => ({
  ...await load<typeof import("@/server/ai/writer")>(), aiWriter: () => ({ label: "stub", write }),
}));

const id = "workout.demo.en";
const old = { kind: "workout", key: "demo", language: "en", text: "Old.", writer: "server", writtenAt: 100, fingerprint: "old" };
const ask = (again = false) => POST(new Request("http://local.invalid/api/ai/note", {
  method: "POST", body: JSON.stringify({ kind: "workout", key: "demo", language: "en", again }),
}) as NextRequest);

beforeEach(() => {
  write.mockReset();
  store = new LocalStore(":memory:");
  setLocalAccountServer(store);
  store.write([
    { collection: "activity", id: "demo", body: { id: "demo", sport: "poolSwim", distanceMeters: 2050, durationSeconds: 2742, elevationGain: 779 } },
    { collection: "ai.note", id, body: old },
    { collection: "activity.journal", id: "demo", body: { note: "My swim." } },
  ]);
});
afterEach(() => store.close());

it("never automatically rewrites a legacy summary and retains it after the writer fails", async () => {
  expect(await (await ask()).json()).toMatchObject({ written: false, note: old });
  expect(write).not.toHaveBeenCalled();
  write.mockRejectedValueOnce(new Error("offline"));
  expect((await ask(true)).status).toBe(502);
  expect(store.get("ai.note", id)).toEqual(old);
  expect(store.get("activity.journal", "demo")).toEqual({ note: "My swim." });
});

it("saves revised facts through a concurrent legacy push and returns a newer phone winner on conflict", async () => {
  write.mockImplementationOnce(() => {
    store.write([{ collection: "ai.note", id, body: { ...old, writtenAt: 101 } }]);
    return { text: "Corrected." };
  });
  expect(await (await ask(true)).json()).toMatchObject({ written: true, saved: true, note: { factsVersion: 1, text: "Corrected." } });
  expect(write.mock.calls[0][0].prompt).not.toContain("779 m");
  const phone = { ...old, writer: "phone", text: "New phone summary.", factsVersion: 1, writtenAt: Number(store.get("ai.note", id)?.writtenAt) + 2 };
  write.mockImplementationOnce(() => {
    store.write([{ collection: "ai.note", id, body: phone }]);
    return { text: "Second draft." };
  });
  expect(await (await ask(true)).json()).toMatchObject({ written: false, note: phone });
  expect(store.get("ai.note", id)).toEqual(phone);
  expect(store.get("activity.journal", "demo")).toEqual({ note: "My swim." });
});
