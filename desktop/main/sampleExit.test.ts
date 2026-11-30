import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LocalStore } from "./localStore";
import { isCorosSignIn, sampleServer } from "./sampleExit";

const store = () => new LocalStore(path.join(mkdtempSync(path.join(tmpdir(), "clink-sample-exit-")), "s.db"));
const session = { accessToken: "a", userId: "1", regionId: "2", baseURL: "https://teameuapi.coros.com" };
const push = (token: string, changes: unknown[]) => new Request("http://local.invalid/api/v1/me/sync", {
  method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ changes }),
});

describe("leaving sample view on a COROS sign-in", () => {
  it("knows the COROS sign-in from other pushes and from signing out", () => {
    expect(isCorosSignIn(JSON.stringify({ changes: [{ collection: "hub.session", id: "me", body: session }] }))).toBe(true);
    expect(isCorosSignIn(JSON.stringify({ changes: [{ collection: "hub.session", id: "me", deleted: true }] }))).toBe(false);
    expect(isCorosSignIn(JSON.stringify({ changes: [{ collection: "plan", id: "me", body: {} }] }))).toBe(false);
    expect(isCorosSignIn("not json")).toBe(false);
  });

  it("saves the sign-in with the athlete's own data, not the sample's, and only then leaves", async () => {
    const sample = store(), real = store();
    let left = 0;
    const server = sampleServer(sample, real, () => { left++; });
    expect((await server.handle(push(sample.token, [{ collection: "plan", id: "p1", body: { title: "x" } }]))).ok).toBe(true);
    expect(left).toBe(0);
    expect(sample.get("plan", "p1")).toBeTruthy();
    expect((await server.handle(push(sample.token, [{ collection: "hub.session", id: "me", body: session }]))).ok).toBe(true);
    expect(left).toBe(1);
    expect(real.get("hub.session", "me")).toBeTruthy();
    expect(sample.get("hub.session", "me")).toBeFalsy();
  });

  it("passes on a push without the sample's token untouched", async () => {
    const sample = store(), real = store();
    let left = 0;
    const answer = await sampleServer(sample, real, () => { left++; }).handle(push("wrong", [{ collection: "hub.session", id: "me", body: session }]));
    expect(answer.status).toBe(401);
    expect(left).toBe(0);
    expect(real.get("hub.session", "me")).toBeFalsy();
  });
});
