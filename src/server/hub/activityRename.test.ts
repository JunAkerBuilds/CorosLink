// Renaming a recorded activity, and saving how it felt, against a fake COROS in memory. No request leaves the test.
import { describe, expect, it } from "vitest";
import { isCorosActivityId, rename, saveFeeling } from "./activities";
import { TrainingHub, type HubSession } from "./client";
import { HubExpired } from "./errors";

const session: HubSession = { accessToken: "t", userId: "u", regionId: "0", baseURL: "https://teamapi.coros.com" };

function fake(answer: object = { result: "0000", message: "OK" }) {
  const sent: { path: string; method: string; body: string }[] = [];
  const hub = new TrainingHub(async (input, init) => {
    const url = new URL(String(input));
    sent.push({ path: url.pathname, method: String(init?.method), body: String(init?.body ?? "") });
    return Response.json(answer);
  });
  return { hub, sent };
}

describe("renaming an activity", () => {
  it("sends what COROS's own activity page sends, the id as text", async () => {
    const { hub, sent } = fake();
    // Beyond a safe integer: as a number it would reach COROS as another activity's id.
    await rename(hub, session, "482267205581439077", "Long run by the river");
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe("/activity/update");
    expect(sent[0].method).toBe("POST");
    expect(sent[0].body).toContain('"labelId":"482267205581439077"');
    expect(JSON.parse(sent[0].body)).toEqual({ type: 1, labelId: "482267205581439077", name: "Long run by the river" });
  });

  it("says so when COROS has ended the session", async () => {
    const { hub } = fake({ result: "1019", message: "Login expired" });
    await expect(rename(hub, session, "482267205581439077", "Run")).rejects.toBeInstanceOf(HubExpired);
  });

  it("knows COROS's own ids from the watch's", () => {
    expect(isCorosActivityId("482267205581439077")).toBe(true);
    expect(isCorosActivityId("coros-1796000000-100")).toBe(false);
    expect(isCorosActivityId("")).toBe(false);
    expect(isCorosActivityId("12 34")).toBe(false);
  });
});

describe("saving how an activity felt", () => {
  it("sends the feeling and the note together, as COROS's page does", async () => {
    const { hub, sent } = fake();
    await saveFeeling(hub, session, "482267205581439077", 4, "Held back on the last rep.");
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe("/activity/update");
    expect(JSON.parse(sent[0].body)).toEqual({ labelId: "482267205581439077", feelType: 4, sportNote: "Held back on the last rep." });
  });

  it("takes both away with 0 and an empty note", async () => {
    const { hub, sent } = fake();
    await saveFeeling(hub, session, "482267205581439077", 0, "");
    expect(JSON.parse(sent[0].body)).toEqual({ labelId: "482267205581439077", feelType: 0, sportNote: "" });
  });
});
