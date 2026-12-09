import { gzipSync } from "node:zlib";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HubSession } from "@/server/hub/client";
import { HubInvalid, HubNotWired } from "@/server/hub/errors";
import { MAX_ACTIVITY_FILE, sha256Hex } from "@/server/hub/upload";

let currentSession: HubSession = { accessToken: "tok", userId: "u1", regionId: "0", baseURL: "https://teamapi.coros.com" };
const uploaded: { session: HubSession; name: string; bytes: Uint8Array; timezone: number; signal?: AbortSignal }[] = [];

vi.mock("@/server/hub/http", () => ({
  hubRoute: (_opts: unknown, work: (req: NextRequest) => Promise<unknown>) => async (req: NextRequest) => {
    try {
      return Response.json(await work(req));
    } catch (error) {
      if (error instanceof HubInvalid) return Response.json({ error: { code: "invalid", message: error.message } }, { status: 400 });
      if (error instanceof HubNotWired) return Response.json({ error: { code: "not_wired", message: error.message } }, { status: 501 });
      throw error;
    }
  },
  withSession: async <T>(work: (session: HubSession) => Promise<T>) => work(currentSession),
}));

vi.mock("@/server/hub/upload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/hub/upload")>();
  return {
    ...actual,
    uploadActivityFile: async (session: HubSession, file: { name: string; bytes: Uint8Array }, options: { timezone: number; signal?: AbortSignal }) => {
      uploaded.push({ session, name: file.name, bytes: file.bytes, timezone: options.timezone, signal: options.signal });
      return { importId: "imp-42" };
    },
  };
});

import { POST } from "./route";

const fitBytes = () => {
  const b = new Uint8Array(16);
  b[8] = 0x2e; b[9] = 0x46; b[10] = 0x49; b[11] = 0x54; // .FIT
  return b;
};

const req = (query: string, body: Uint8Array | string, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost/api/hub/activities/import${query}`, { method: "POST", body: body as BodyInit, headers });

afterEach(() => {
  uploaded.length = 0;
  currentSession = { accessToken: "tok", userId: "u1", regionId: "0", baseURL: "https://teamapi.coros.com" };
});

describe("POST /api/hub/activities/import", () => {
  it("uploads a FIT file, a gzipped FIT, and a TCX file with a deterministic content-hashed name", async () => {
    const fit = fitBytes();
    const res = await POST(req("?timezone=-20", fit));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ importId: "imp-42" });
    expect(uploaded[0]).toMatchObject({ name: `clink-file-${sha256Hex(fit).slice(0, 16)}.fit`, timezone: -20 });

    const gzRes = await POST(req("?timezone=8", new Uint8Array(gzipSync(fit))));
    expect(gzRes.status).toBe(200);
    expect(uploaded[1].name).toBe(`clink-file-${sha256Hex(fit).slice(0, 16)}.fit`);
    expect(uploaded[1].timezone).toBe(8);

    const tcx = '<?xml version="1.0"?><TrainingCenterDatabase></TrainingCenterDatabase>';
    const tcxRes = await POST(req("?timezone=0", tcx));
    expect(tcxRes.status).toBe(200);
    expect(uploaded[2].name).toMatch(/^clink-file-[0-9a-f]{16}\.tcx$/);
  });

  it("refuses invalid time zones, empty files, oversized files, and non-FIT/TCX files", async () => {
    expect((await POST(req("", fitBytes()))).status).toBe(400);
    expect((await POST(req("?timezone=99", fitBytes()))).status).toBe(400);
    expect((await POST(req("?timezone=0", new Uint8Array(0)))).status).toBe(400);
    expect((await POST(req("?timezone=0", fitBytes(), { "content-length": String(MAX_ACTIVITY_FILE + 1) }))).status).toBe(400);
    expect((await POST(req("?timezone=0", '<?xml version="1.0"?><gpx></gpx>'))).status).toBe(400);
    expect(uploaded).toHaveLength(0);
  });

  it("refuses regions where COROS uploads aren't connected before uploading", async () => {
    currentSession = { ...currentSession, baseURL: "https://teamcnapi.coros.com" };
    const res = await POST(req("?timezone=32", fitBytes()));
    expect(res.status).toBe(501);
    expect((await res.json()) as { error: { code: string } }).toMatchObject({ error: { code: "not_wired" } });
    expect(uploaded).toHaveLength(0);
  });

  it("stops reading a streamed body past MAX_ACTIVITY_FILE and forwards request.signal", async () => {
    let chunksPulled = 0;
    const huge = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled++;
        controller.enqueue(new Uint8Array(4 * 1024 * 1024));
      },
    });
    const streamReq = new NextRequest("http://localhost/api/hub/activities/import?timezone=0", { method: "POST", body: huge, duplex: "half" } as ConstructorParameters<typeof NextRequest>[1]);
    expect((await POST(streamReq)).status).toBe(400);
    expect(chunksPulled).toBeLessThanOrEqual(6);
    expect(uploaded).toHaveLength(0);

    const ac = new AbortController();
    const okReq = new NextRequest("http://localhost/api/hub/activities/import?timezone=0", { method: "POST", body: fitBytes(), signal: ac.signal });
    expect((await POST(okReq)).status).toBe(200);
    expect(uploaded[0].signal).toBeInstanceOf(AbortSignal);
  });
});
