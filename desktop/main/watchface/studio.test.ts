import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { encodePng } from "../../watchface/compiler/png";
import { readZip } from "../../watchface/zipRead";
import { createStoreZip } from "../../watchface/zipStore";
import { describeTemplate, inspectTemplate, templateAssets, templateConfigTexts } from "../../watchface/archive/template";
import { buildWatchfaceArchive } from "../../watchface/archive/build";
import { duplicateName, portablePreviewAnimation, templatesFor, WatchfaceStudio, type ProjectSummary, type StoredProject } from "./studio";
import { getWatchfaceTarget } from "../../watchface/watchfaceTargets";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { PhoneSend } from "./phoneSend";
import { compiledFixture } from "../../watchface/archive/testFixtures";

const png = (w: number, h: number, rgba: [number, number, number, number] = [255, 255, 255, 255]) =>
  encodePng({ width: w, height: h, data: new Uint8Array(w * h * 4).map((_, i) => rgba[i % 4]) });
const dataUrl = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`;

/** A small editable template with PACE Pro's 416 layout and the 800 master, separate hour and minute digits. */
function template(): Buffer {
  const files: { name: string; data: Buffer }[] = [
    { name: "info.json", data: Buffer.from('{"m_name":"SIMPLE","m_app":"watchface_800x800","m_preview":"watchface_customize.png","o_wf_ver":0,"o_template_id":478947569257513340,"o_diy_version":1}') },
    { name: "watchface_customize.png", data: png(40, 40, [9, 9, 9, 255]) },
  ];
  for (const size of [416, 800]) {
    const dir = `watchface_${size}x${size}`, s = size / 416;
    files.push({ name: `${dir}/background.png`, data: png(size / 8, size / 8, [0, 0, 0, 255]) });
    files.push({ name: `${dir}/thmb.png`, data: png(Math.round(size * 315 / 416), Math.round(size * 315 / 416), [0, 0, 0, 255]) });
    for (let d = 0; d < 10; d++) files.push({ name: `${dir}/01/${String(d).padStart(2, "0")}.png`, data: png(Math.round(20 * s), Math.round(30 * s)) });
    files.push({ name: `${dir}/config.txt`, data: Buffer.from([
      "[watchface_id]=0x00000026", "[background_icon_pos]={0,0}", "[background_icon]=background.png", "[bg_color]=0x000000",
      `[time_hour_high_pos]={${Math.round(100 * s)},${Math.round(150 * s)}}`, "[time_hour_high_font]=01",
      `[time_hour_low_pos]={${Math.round(120 * s)},${Math.round(150 * s)}}`, "[time_hour_low_font]=01",
      `[time_minute_high_pos]={${Math.round(220 * s)},${Math.round(150 * s)}}`, "[time_minute_high_font]=01",
      `[time_minute_low_pos]={${Math.round(240 * s)},${Math.round(150 * s)}}`, "[time_minute_low_font]=01", "",
    ].join("\r\n")) });
  }
  return createStoreZip(files);
}

const PACE_PRO = getWatchfaceTarget("pace-pro")!;
const TEMPLATE_ID = templatesFor(PACE_PRO).themes[0].id!;

function studio(extra: { pickFolder?: () => Promise<string | null>; phone?: PhoneSend; log?: (line: string) => void } = {}) {
  const starter = template();
  const fetched: string[] = [];
  const root = mkdtempSync(path.join(tmpdir(), "studio-"));
  const s = new WatchfaceStudio(root, {
    ...extra,
    fetch: (async (url: string) => { fetched.push(String(url)); return new Response(new Uint8Array(starter)); }) as typeof fetch,
    archiveWorker: "/nowhere/watchfaceArchive.cjs", compilerWorker: "/nowhere/watchfaceCompiler.cjs",
  });
  return { s, fetched, starter, root };
}
const call = async (s: WatchfaceStudio, method: string, route: string, body?: unknown, hub = true) =>
  s.answer(new Request(`clink://app/api/desktop/studio${route}`, {
    method, ...(body !== undefined ? { body: body instanceof Uint8Array ? new Blob([new Uint8Array(body)]) : JSON.stringify(body) } : {}),
    headers: { "Content-Type": "application/json", ...(hub ? { "X-Clink-Hub": "1" } : {}) },
  }));
const jsonOf = async <T>(r: Response) => (await r.json()) as T;
const design = (extra: Record<string, unknown> = {}) => ({ version: 1, digitColor: "#ffffff", ...extra });

describe("template archives", () => {
  it("inspects and describes a starter with digits, layouts and the 800 master", () => {
    const zip = template();
    const info = inspectTemplate(zip);
    expect(info.sourceTemplateId).toBe("478947569257513340");
    expect(info.resolutionProfile).toBe("amoled-416-800");
    const details = describeTemplate(zip, "x");
    expect(details.resolutions.map((r) => r.width).sort()).toEqual([416, 800]);
    const master = details.resolutions.find((r) => r.width === 800)!;
    expect(master.config.time_minute_low_pos).toBe("{462,288}");
    expect(master.spriteFolders[0]).toMatchObject({ folder: "01", kind: "digits" });
    expect(master.spriteFolders[0].files[0]).toMatchObject({ width: 38, height: 58 });
    expect(templateConfigTexts(zip).map((f) => f.path)).toEqual(["watchface_416x416/config.txt", "watchface_800x800/config.txt"]);
    const [asset] = templateAssets(zip, ["watchface_800x800/01/00.png"]);
    expect(asset).toMatchObject({ width: 38, height: 58 });
    expect(asset.dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(() => templateAssets(zip, ["watchface_800x800/config.txt"])).toThrow(/PNG/);
    expect(templateAssets(zip, ["watchface_800x800/missing.png"], true)).toEqual([]);
  });

  it("builds the final archive: overrides, a new Studio sprite, artwork at each size, an untouched template elsewhere", () => {
    const zip = template();
    const out = buildWatchfaceArchive(zip, {
      backgroundDataUrl: dataUrl(png(800, 800, [200, 0, 0, 255])),
      configOverrides: [{ path: "watchface_800x800/config.txt", values: { time_minute_high_pos: "{300,300}", time_minute_high_font: "studio\\minutes" } }],
      assetReplacements: Array.from({ length: 10 }, (_, d) => ({ path: `watchface_800x800/studio/minutes/${String(d).padStart(2, "0")}.png`, dataUrl: dataUrl(png(38, 58, [255, 0, 0, 255])), create: true })),
    });
    const files = new Map(readZip(out).map((e) => [e.path, e]));
    const config = files.get("watchface_800x800/config.txt")!.read().toString();
    expect(config).toContain("[time_minute_high_pos]={300,300}");
    expect(config).toContain("[time_hour_high_pos]={192,288}");
    expect(config.includes("\r\n")).toBe(true);
    expect(files.has("watchface_800x800/studio/minutes/09.png")).toBe(true);
    const bg = files.get("watchface_416x416/background.png")!.read();
    expect([bg.readUInt32BE(16), bg.readUInt32BE(20)]).toEqual([52, 52]);
    expect(files.get("info.json")!.read().toString()).toContain("478947569257513340");
    expect(() => buildWatchfaceArchive(zip, { backgroundDataUrl: dataUrl(png(8, 8)), configOverrides: [{ path: "watchface_800x800/config.txt", values: { not_a_key: "1" } }] })).toThrow(/does not define: not_a_key/);
    expect(() => buildWatchfaceArchive(zip, { backgroundDataUrl: dataUrl(png(8, 8)), assetReplacements: [{ path: "watchface_800x800/01/00.png", dataUrl: dataUrl(png(5, 5)) }] })).toThrow(/38×58/);
  });
});

describe("template asset paths", () => {
  it("writes a template's forward-slash asset paths with backslashes, so the watch keeps its background and battery ring", () => {
    // IKON's Tachymeter Chronograph names chrono/bg.png and chrono/battery; COROS reads only "\" paths, so the face
    // reached the watch with no background or battery ring.
    const slashed = readZip(template()).filter((e) => !e.directory).map((e) => {
      if (!/\/config\.txt$/.test(e.path)) return { name: e.path, data: e.read() };
      const text = e.read().toString().replace("[background_icon]=background.png", "[background_icon]=chrono/bg.png")
        .replace("[time_hour_high_font]=01", "[time_hour_high_font]=chrono/clock/") + "[weather_unit]=a/b\r\n";
      return { name: e.path, data: Buffer.from(text) };
    });
    for (const size of [416, 800]) {
      slashed.push({ name: `watchface_${size}x${size}/chrono/bg.png`, data: png(size / 8, size / 8, [0, 0, 0, 255]) });
      for (let d = 0; d < 10; d++) slashed.push({ name: `watchface_${size}x${size}/chrono/clock/0${d}.png`, data: png(Math.round(20 * size / 416), Math.round(30 * size / 416)) });
    }
    const out = buildWatchfaceArchive(createStoreZip(slashed), { backgroundDataUrl: dataUrl(png(800, 800)) });
    for (const size of [416, 800]) {
      const config = readZip(out).find((e) => e.path === `watchface_${size}x${size}/config.txt`)!.read().toString();
      expect(config).toContain("[background_icon]=chrono\\bg.png\r\n");
      expect(config).toContain("[time_hour_high_font]=chrono\\clock\r\n");
      expect(config).toContain("[time_hour_low_font]=01\r\n");
      // Not a file or folder of the template: left alone.
      expect(config).toContain("[weather_unit]=a/b");
    }
  });

  it("accepts Studio's default selectable-slot icons under icon/coroslink_*.png on non-AOD MIP faces (e.g. APEX 4)", () => {
    const files: { name: string; data: Buffer }[] = [
      { name: "info.json", data: Buffer.from('{"m_name":"MIP","m_app":"watchface_800x800","m_preview":"watchface_customize.png","o_wf_ver":0,"o_template_id":478947569257513340,"o_diy_version":1}') },
      { name: "watchface_customize.png", data: png(40, 40, [9, 9, 9, 255]) },
    ];
    for (const size of [240, 260, 280, 800]) {
      const dir = `watchface_${size}x${size}`;
      files.push({ name: `${dir}/background.png`, data: png(size / 8, size / 8, [0, 0, 0, 255]) });
      files.push({ name: `${dir}/thmb.png`, data: png(Math.round(size * 0.75), Math.round(size * 0.75), [0, 0, 0, 255]) });
      files.push({ name: `${dir}/icon/step.png`, data: png(16, 16, [255, 255, 255, 255]) });
      for (let d = 0; d < 10; d++) files.push({ name: `${dir}/01/${String(d).padStart(2, "0")}.png`, data: png(12, 18) });
      files.push({ name: `${dir}/config.txt`, data: Buffer.from([
        "[watchface_id]=0x00000026", "[background_icon_pos]={0,0}", "[background_icon]=background.png", "[bg_color]=0x000000",
        "[time_hour_high_pos]={40,60}", "[time_hour_high_font]=01",
        "[rect_control1_pos]={80,160}", "[control_step_icon]=icon\\step.png", "[control_step_font]=01", "[control_step_rect]={20,0,80,20,0}", "",
      ].join("\r\n")) });
    }
    const mip = createStoreZip(files);
    const out = buildWatchfaceArchive(mip, {
      backgroundDataUrl: dataUrl(png(800, 800)),
      watchModel: "apex-4",
      firmwareType: "COROS W541",
      configOverrides: [240, 260, 280, 800].map((size) => ({
        path: `watchface_${size}x${size}/config.txt`,
        values: {
          control_elevation_icon: "icon\\coroslink_control_elevation.png",
          control_colon_icon: "icon\\coroslink_control_colon.png",
          control_barometer_icon: "icon\\coroslink_barometer.png",
          control_barometer_icon_pos: "{0,0}",
          control_barometer_rect: "{20,0,80,20,0}",
          control_barometer_font: "01",
          control_barometer_font_color: "0xffffff",
          control_point_icon: "icon\\coroslink_control_point.png",
        },
      })),
      assetReplacements: [240, 260, 280, 800].flatMap((size) => [
        { path: `watchface_${size}x${size}/icon/coroslink_control_elevation.png`, dataUrl: dataUrl(png(16, 16)), create: true },
        { path: `watchface_${size}x${size}/icon/coroslink_control_colon.png`, dataUrl: dataUrl(png(6, 16)), create: true },
        { path: `watchface_${size}x${size}/icon/coroslink_barometer.png`, dataUrl: dataUrl(png(16, 16)), create: true },
        { path: `watchface_${size}x${size}/icon/coroslink_control_point.png`, dataUrl: dataUrl(png(6, 16)), create: true },
        // Unreferenced Studio icon is pruned on export without touching the template's own icon/step.png.
        { path: `watchface_${size}x${size}/icon/coroslink_control_hr.png`, dataUrl: dataUrl(png(16, 16)), create: true },
      ]),
    });
    const outPaths = new Set(readZip(out).map((e) => e.path));
    for (const size of [240, 260, 280, 800]) {
      expect(outPaths.has(`watchface_${size}x${size}/icon/coroslink_control_elevation.png`)).toBe(true);
      expect(outPaths.has(`watchface_${size}x${size}/icon/coroslink_control_colon.png`)).toBe(true);
      expect(outPaths.has(`watchface_${size}x${size}/icon/coroslink_barometer.png`)).toBe(true);
      expect(outPaths.has(`watchface_${size}x${size}/icon/coroslink_control_point.png`)).toBe(true);
      expect(outPaths.has(`watchface_${size}x${size}/icon/step.png`)).toBe(true);
      expect(outPaths.has(`watchface_${size}x${size}/icon/coroslink_control_hr.png`)).toBe(false);
    }
    // Non-Studio icon paths are still rejected when created.
    expect(() => buildWatchfaceArchive(mip, {
      backgroundDataUrl: dataUrl(png(800, 800)),
      assetReplacements: [{ path: "watchface_260x260/icon/other.png", dataUrl: dataUrl(png(16, 16)), create: true }],
    })).toThrow(/New sprites must use a watchface resolution studio folder\. Refused: "watchface_260x260\/icon\/other\.png"/);
  });
});

describe("Studio projects", () => {
  it("lists the bundled templates for a watch without signing in", async () => {
    const { s } = studio();
    const { templates } = await jsonOf<{ templates: { id: string; name: string }[] }>(await call(s, "GET", "/templates?watch=pace-pro"));
    expect(templates.length).toBeGreaterThan(5);
    expect(templates.every((t) => /^\d+$/.test(t.id))).toBe(true);
    expect(JSON.stringify(templates)).not.toContain("https://");
  });

  it("makes a project from a template, saves, reopens, duplicates, exports and imports it in CorosLink's format", async () => {
    const { s, fetched } = studio();
    expect((await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, design: design() }, false)).status).toBe(403);
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, design: design() }))).project;
    expect(made.firmwareType).toBe("COROS W332");
    expect(made.startedFrom).toBe("template");
    expect(made.sourceTemplateId).toBe("478947569257513340");
    // A second project from the same template comes from the cache.
    await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, blank: true, design: design() });
    expect(fetched).toHaveLength(1);

    const details = (await jsonOf<{ details: { resolutions: unknown[] } }>(await call(s, "GET", `/projects/${made.projectId}/template`))).details;
    expect(details.resolutions).toHaveLength(2);

    const edited = design({ separateAutoTime: true, timeStyles: { minutes: { color: "#ff4c6e", scale: 1 } } });
    const preview = dataUrl(png(20, 20));
    const saved = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", `/projects/${made.projectId}`, { name: "Mine", design: edited, previewDataUrl: preview }))).project;
    expect(saved.name).toBe("Mine");
    expect(saved.startedFrom).toBeUndefined();
    const reopened = await jsonOf<{ project: StoredProject; template: { resolutionProfile: string } }>(await call(s, "GET", `/projects/${made.projectId}`));
    expect(reopened.project.design).toEqual(edited);
    expect(reopened.template.resolutionProfile).toBe("amoled-416-800");
    expect((await call(s, "GET", `/projects/${made.projectId}/preview`)).headers.get("content-type")).toBe("image/png");

    const copy = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", `/projects/${made.projectId}/duplicate`))).project;
    expect(copy.name).toBe("Mine copy");
    const list = (await jsonOf<{ projects: ProjectSummary[] }>(await call(s, "GET", "/projects"))).projects;
    expect(list[0].projectId).toBe(copy.projectId);
    expect(list).toHaveLength(3);

    const exported = await call(s, "POST", `/projects/${made.projectId}/export/project`, { name: "Mine", design: edited });
    const zip = Buffer.from(await exported.arrayBuffer());
    expect(readZip(zip).map((e) => e.path)).toEqual(["coroslink-project.json", "starter.dat", "preview.png"]);
    const manifest = JSON.parse(readZip(zip)[0].read().toString());
    expect(manifest).toMatchObject({ format: "coroslink-watchface-project", version: 1, name: "Mine", sourceTemplateId: "478947569257513340" });
    // The face gallery's export stamp: the SHA-256 of every file beside the manifest.
    const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
    expect(manifest.exportedBy).toEqual({
      app: "C-LINK desktop",
      sha256: { "starter.dat": sha(readZip(zip)[1].read()), "preview.png": sha(readZip(zip)[2].read()) },
    });

    const imported = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects/import?name=Mine.zip", new Uint8Array(zip)))).project;
    expect(imported.startedFrom).toBeUndefined();
    expect((await jsonOf<{ project: StoredProject }>(await call(s, "GET", `/projects/${imported.projectId}`))).project.design).toEqual(edited);
    const plain = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects/import?name=face.dat&watch=pace-pro", new Uint8Array(template())))).project;
    expect(plain).toMatchObject({ name: "SIMPLE", startedFrom: "template", firmwareType: "COROS W332" });
    expect((await jsonOf<{ error: { message: string } }>(await call(s, "POST", "/projects/import?name=x.bin", new Uint8Array(Buffer.from("614Aabcdefgh"))))).error.message).toMatch(/can't be opened|cannot be opened/);
    // A real BIN is recovered into an editable project (sources.test.ts covers it end to end).

    await call(s, "POST", `/projects/${copy.projectId}/delete`);
    expect((await call(s, "GET", `/projects/${copy.projectId}`)).status).toBe(404);
  });

  it("writes the website's preview animation into the editable project, lined up with preview.png", async () => {
    const { s } = studio();
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, design: design() }))).project;
    const frame = dataUrl(png(10, 6, [255, 220, 0, 255]));
    const previewAnimation = {
      version: 1, size: 64, x: 4, y: 40, width: 10, height: 6, delays: [90, 90], frames: [frame, frame],
      under: dataUrl(png(64, 64, [0, 0, 0, 255])), over: dataUrl(png(64, 64, [0, 0, 0, 0])), watch: "pace-pro",
    };
    const manifestOf = async (body: Record<string, unknown>) => {
      const zip = Buffer.from(await (await call(s, "POST", `/projects/${made.projectId}/export/project`, { name: "Arcade", design: design(), ...body })).arrayBuffer());
      return JSON.parse(readZip(zip)[0].read().toString()) as { previewAnimation?: unknown };
    };
    expect((await manifestOf({ previewDataUrl: dataUrl(png(64, 64)), previewAnimation })).previewAnimation).toEqual(previewAnimation);
    // Laid out for another preview size: left out, and the export still goes ahead.
    expect((await manifestOf({ previewDataUrl: dataUrl(png(32, 32)), previewAnimation })).previewAnimation).toBeUndefined();
    expect((await manifestOf({ previewDataUrl: dataUrl(png(64, 64)) })).previewAnimation).toBeUndefined();
  });

  it("leaves out a preview animation that is malformed", () => {
    const preview = png(64, 64);
    const frame = dataUrl(png(10, 6));
    const good = { version: 1, size: 64, x: 0, y: 0, width: 10, height: 6, delays: [90], frames: [frame], under: frame, over: frame };
    expect(portablePreviewAnimation(good, preview)).toEqual(good);
    expect(portablePreviewAnimation({ ...good, version: 2 }, preview)).toBeUndefined();
    expect(portablePreviewAnimation({ ...good, delays: [90, 90] }, preview)).toBeUndefined();
    expect(portablePreviewAnimation({ ...good, delays: [0] }, preview)).toBeUndefined();
    expect(portablePreviewAnimation({ ...good, frames: [] , delays: [] }, preview)).toBeUndefined();
    expect(portablePreviewAnimation({ ...good, frames: Array(45).fill(frame), delays: Array(45).fill(90) }, preview)).toBeUndefined();
    expect(portablePreviewAnimation({ ...good, over: "data:image/gif;base64,R0lGOA==" }, preview)).toBeUndefined();
    expect(portablePreviewAnimation({ ...good, watch: "Pace Pro" }, preview)).toBeUndefined();
    expect(portablePreviewAnimation("nope", preview)).toBeUndefined();
  });

  it("builds the Final watch ZIP and a BIN that passes compile.ts's checks", async () => {
    const { s } = studio();
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, design: design() }))).project;
    const input = {
      backgroundDataUrl: dataUrl(png(800, 800, [0, 40, 80, 255])),
      configOverrides: [{ path: "watchface_416x416/config.txt", values: { time_minute_high_pos: "{230,160}" } }],
    };
    const final = await call(s, "POST", `/projects/${made.projectId}/export/final`, input);
    expect(final.headers.get("content-type")).toBe("application/zip");
    const config = readZip(Buffer.from(await final.arrayBuffer())).find((e) => e.path === "watchface_416x416/config.txt")!.read().toString();
    expect(config).toContain("[time_minute_high_pos]={230,160}");
    const bin = await call(s, "POST", `/projects/${made.projectId}/export/bin`, input);
    expect(bin.status).toBe(200);
    const bytes = Buffer.from(await bin.arrayBuffer());
    expect(bytes.toString("latin1", 0, 4)).toBe("614A");
    expect(JSON.parse(decodeURIComponent(bin.headers.get("x-clink-warnings")!))).toBeInstanceOf(Array);
  });

  it("a refused sprite is named in the answer, and Error logs say what was being built", async () => {
    const lines: string[] = [];
    const { s } = studio({ log: (line) => lines.push(line) });
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, name: "GYAKUSOU", design: design() }))).project;
    const refused = await call(s, "POST", `/projects/${made.projectId}/export/final`, {
      backgroundDataUrl: dataUrl(png(800, 800)),
      assetReplacements: [
        { path: "watchface_416x416/studio/ok/00.png", dataUrl: dataUrl(png(8, 8)), create: true },
        { path: "watchface_416x416/icon/other.png", dataUrl: dataUrl(png(8, 8)), create: true },
      ],
      configOverrides: [{ path: "watchface_416x416/config.txt", values: { time_minute_high_pos: "{230,160}" } }],
    });
    expect(refused.ok).toBe(false);
    expect((await jsonOf<{ error: { message: string } }>(refused)).error.message).toContain("Refused: \"watchface_416x416/icon/other.png\"");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("Studio: building \"" + made.name + "\" for PACE Pro");
    expect(lines[0]).toContain("Refused: \"watchface_416x416/icon/other.png\"");
    expect(lines[0]).toMatch(/Template \d+ \(\w+\); 2 sprites/);
    expect(lines[0]).toContain("2 sprites, 2 new in ");
    expect(lines[0]).toContain("icon ×1");
    expect(lines[0]).toContain("1 layout files");
    // A build that works writes nothing.
    const fine = await call(s, "POST", `/projects/${made.projectId}/export/final`, { backgroundDataUrl: dataUrl(png(800, 800)) });
    expect(fine.ok).toBe(true);
    expect(lines).toHaveLength(1);
  });

  it("sends from one prepared build: compiled BIN, iPhone code, folders, no install without a watch", async () => {
    const folder = mkdtempSync(path.join(tmpdir(), "studio-out-"));
    const phone = new PhoneSend({ hosts: () => ["192.168.1.20"] });
    const { s } = studio({ pickFolder: async () => folder, phone });
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, design: design() }))).project;
    const { prepared } = await jsonOf<{ prepared: { id: string; watch: string; details: { resolutions: { directory: string }[] } } }>(
      await call(s, "POST", `/projects/${made.projectId}/send/prepare`, { backgroundDataUrl: dataUrl(png(800, 800, [0, 40, 80, 255])) }));
    expect(prepared.watch).toBe("pace-pro");
    expect(prepared.details.resolutions.map((r) => r.directory)).toContain("watchface_416x416");
    const assets = await jsonOf<{ assets: { path: string }[] }>(await call(s, "POST", `/prepared/${prepared.id}/assets`, { paths: ["watchface_416x416/background.png", "watchface_416x416/gone.png"] }));
    expect(assets.assets.map((a) => a.path)).toEqual(["watchface_416x416/background.png"]);

    const bin = await call(s, "POST", `/prepared/${prepared.id}/bin`, { name: "Mint", fullColor: true });
    expect(Buffer.from(await bin.arrayBuffer()).toString("latin1", 0, 4)).toBe("614A");
    expect(bin.headers.get("content-disposition")).toContain("Mint.bin");

    const sent = await jsonOf<{ send: { link: string } }>(await call(s, "POST", `/prepared/${prepared.id}/phone`, { name: "Mint" }));
    expect(sent.send.link).toMatch(/^coroslink:\/\/face\/1\?a=192\.168\.1\.20&p=\d+&k=/);
    expect(sent.send.link).not.toContain("&ph=");
    // With the design, the Editable project goes too, at /project/<token>.
    const both = await jsonOf<{ send: { link: string } }>(await call(s, "POST", `/prepared/${prepared.id}/phone`,
      { name: "Mint", design: design(), previewDataUrl: dataUrl(png(800, 800, [0, 40, 80, 255])) }));
    const items = new URL(both.send.link.replace("coroslink://face/1", "http://x/")).searchParams;
    const served = await fetch(`http://127.0.0.1:${items.get("p")}/project/${items.get("k")}`);
    const project = Buffer.from(await served.arrayBuffer());
    expect(project.length).toBe(Number(items.get("ps")));
    expect(createHash("sha256").update(project).digest("base64url")).toBe(items.get("ph"));
    expect(readZip(project).map((e) => e.path).sort()).toEqual(["coroslink-project.json", "preview.png", "starter.dat"]);
    expect((await jsonOf<{ status: { active: boolean } }>(await call(s, "GET", "/phone"))).status.active).toBe(true);
    expect((await jsonOf<{ status: { active: boolean } }>(await call(s, "POST", "/phone/stop"))).status.active).toBe(false);

    const install = await call(s, "POST", `/prepared/${prepared.id}/install`, {});
    expect(install.status).toBe(409);
    expect((await jsonOf<{ watch: { connected: boolean } }>(await call(s, "GET", "/watch"))).watch.connected).toBe(false);
    // The COROS app needs the account (corosShare.test.ts covers the upload).
    expect((await call(s, "POST", `/prepared/${prepared.id}/coros`, { name: "Mint" })).status).toBe(401);

    const { folder: picked } = await jsonOf<{ folder: { id: string; label: string } }>(await call(s, "POST", "/folders/pick"));
    expect(picked.label).toBe(path.basename(folder));
    await call(s, "POST", `/prepared/${prepared.id}/folder`, { folderId: picked.id, name: "Mint (PACE Pro)" });
    await call(s, "POST", `/prepared/${prepared.id}/folder`, { folderId: picked.id, name: "Mint", unpacked: true });
    expect(readdirSync(folder).sort()).toEqual(["Mint", "Mint (PACE Pro).zip"]);
    expect(readFileSync(path.join(folder, "Mint", "watchface_416x416", "config.txt"), "utf8")).toContain("background_icon");
    expect((await call(s, "POST", `/prepared/${prepared.id}/folder`, { folderId: folder, name: "x" })).status).toBe(400);
    expect((await call(s, "POST", "/prepared/00000000-0000-0000-0000-000000000000/bin", {})).status).toBe(410);
    expect((await call(s, "POST", `/prepared/${prepared.id}/bin`, {}, false)).status).toBe(403);
  });

  it("lists projects from their small summaries, and from project.json when a summary is missing or out of date", async () => {
    const { s, root } = studio();
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, name: "First", design: design() }))).project;
    const dir = path.join(root, "studio", "projects", made.projectId);
    const names = async () => (await jsonOf<{ projects: ProjectSummary[] }>(await call(s, "GET", "/projects"))).projects.map((p) => p.name);
    expect(JSON.parse(readFileSync(path.join(dir, "summary.json"), "utf8")).project).not.toHaveProperty("design");
    // The list doesn't open project.json while the summary matches it.
    const summary = JSON.parse(readFileSync(path.join(dir, "summary.json"), "utf8"));
    writeFileSync(path.join(dir, "summary.json"), JSON.stringify({ ...summary, project: { ...summary.project, name: "From summary" } }));
    expect(await names()).toEqual(["From summary"]);
    // project.json changed behind its back: the summary no longer matches and is made again.
    const stored = JSON.parse(readFileSync(path.join(dir, "project.json"), "utf8"));
    writeFileSync(path.join(dir, "project.json"), JSON.stringify({ ...stored, name: "Changed elsewhere" }));
    expect(await names()).toEqual(["Changed elsewhere"]);
    // Projects saved before summaries existed get one on first listing.
    rmSync(path.join(dir, "summary.json"));
    expect(await names()).toEqual(["Changed elsewhere"]);
    expect(existsSync(path.join(dir, "summary.json"))).toBe(true);
  });

  it("converts to another watch as a new project and keeps scratch copies out of the list", async () => {
    const { s } = studio();
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, design: design() }))).project;
    const converted = await jsonOf<{ project: ProjectSummary; result: { rebuilt: boolean; noCorosTemplate: boolean } }>(await call(s, "POST", `/projects/${made.projectId}/convert`, { watch: "apex-4", design: design({ digitColor: "#53cba1" }) }));
    const apex = converted.project;
    expect(converted.result.rebuilt).toBe(false);
    // The bundled catalog's packages here are PACE Pro's, so APEX 4 gets a local carrier.
    expect(converted.result.noCorosTemplate).toBe(true);
    expect(apex.name).toBe(`${made.name} (APEX 4)`);
    expect(apex.firmwareType).toBe("COROS W541");
    const opened = await jsonOf<{ project: StoredProject; template: { resolutionDirectories: string[] } }>(await call(s, "GET", `/projects/${apex.projectId}`));
    expect(opened.template.resolutionDirectories).toEqual(expect.arrayContaining(["watchface_240x240", "watchface_260x260", "watchface_280x280", "watchface_800x800"]));
    expect(opened.project.design.digitColor).toBe("#53cba1");
    // The source stays as it was.
    expect((await jsonOf<{ template: { resolutionDirectories: string[] } }>(await call(s, "GET", `/projects/${made.projectId}`))).template.resolutionDirectories).toEqual(["watchface_416x416", "watchface_800x800"]);
    const scratch = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", `/projects/${made.projectId}/convert`, { watch: "pace-4", design: design(), scratch: true }))).project;
    const listed = (await jsonOf<{ projects: ProjectSummary[] }>(await call(s, "GET", "/projects"))).projects.map((p) => p.projectId);
    expect(listed).toContain(apex.projectId);
    expect(listed).not.toContain(scratch.projectId);
    expect((await call(s, "POST", `/projects/${made.projectId}/convert`, { watch: "nope" })).status).toBe(400);
  });

  it("sends a face recovered from a BIN, builds it for every watch, and converts it by rebuilding", async () => {
    const { s } = studio();
    const imported = await call(s, "POST", "/projects/import?name=Recovered", new Uint8Array(compiledFixture()));
    const made = (await jsonOf<{ project: ProjectSummary }>(imported)).project;
    expect(made.firmwareType).toBe("COROS W332");
    const input = { backgroundDataUrl: dataUrl(png(800, 800, [0, 40, 80, 255])) };
    const sizes = (zip: Buffer) => readZip(zip).flatMap((e) => e.path.match(/^watchface_(\d+)x\1\/config\.txt$/)?.[1] ?? []).map(Number).sort((a, b) => a - b);

    // Its own watch: built from its 416 layout with PACE Pro's carrier (the catalog's template).
    const own = await call(s, "POST", `/projects/${made.projectId}/export/final`, input);
    expect(own.status, await own.clone().text()).toBe(200);
    const ownZip = Buffer.from(await own.arrayBuffer());
    expect(sizes(ownZip)).toEqual([416, 800]);
    expect(readZip(ownZip).find((e) => e.path === "info.json")!.read().toString()).toMatch(/"o_template_id":478947569257513340\b/);

    // All watches: another watch straight from the same composition.
    const { prepared } = await jsonOf<{ prepared: { watch: string } }>(await call(s, "POST", `/projects/${made.projectId}/send/prepare`, { ...input, watch: "nomad" }));
    expect(prepared.watch).toBe("nomad");
    expect((await call(s, "POST", `/projects/${made.projectId}/send/prepare`, { ...input, watch: "nope" })).status).toBe(400);

    // Convert needs the composition, and opens the rebuilt face as a new starter.
    expect((await call(s, "POST", `/projects/${made.projectId}/convert`, { watch: "pace-4" })).status).toBe(400);
    const converted = await jsonOf<{ project: ProjectSummary; result: { rebuilt: boolean } }>(
      await call(s, "POST", `/projects/${made.projectId}/convert`, { watch: "pace-4", build: input, design: design() }));
    expect(converted.result.rebuilt).toBe(true);
    expect(converted.project).toMatchObject({ name: "Recovered (PACE 4)", firmwareType: "COROS W336", startedFrom: "template" });
    const opened = await jsonOf<{ project: StoredProject; template: { resolutionDirectories: string[]; recoveredFromCompiled?: boolean } }>(await call(s, "GET", `/projects/${converted.project.projectId}`));
    expect(opened.template.resolutionDirectories.sort()).toEqual(["watchface_390x390", "watchface_800x800"]);
    expect(opened.template.recoveredFromCompiled).toBeUndefined();
    expect(opened.project.design).toEqual({ version: 1 });
    // From there it converts like any face with an 800 master.
    const again = await jsonOf<{ result: { rebuilt: boolean } }>(await call(s, "POST", `/projects/${converted.project.projectId}/convert`, { watch: "pace-pro", design: design() }));
    expect(again.result.rebuilt).toBe(false);
  });

  it("exports a face with no 800 master built for its watch, so the website takes its starter", async () => {
    const { s } = studio();
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects/import?name=Recovered", new Uint8Array(compiledFixture())))).project;
    const build = { backgroundDataUrl: dataUrl(png(800, 800, [0, 40, 80, 255])) };
    const preview = dataUrl(png(80, 80));
    const partsOf = (zip: Buffer) => {
      const entries = readZip(zip);
      const manifest = JSON.parse(entries.find((e) => e.path === "coroslink-project.json")!.read().toString("utf8"));
      const starter = entries.find((e) => e.path === "starter.dat")!.read();
      return { manifest, starter, roots: inspectTemplate(starter).resolutionDirectories.sort() };
    };

    // Without the composition (the iPhone's copy) the starter goes as it is.
    const plain = partsOf(Buffer.from(await (await call(s, "POST", `/projects/${made.projectId}/export/project`, { design: design(), previewDataUrl: preview })).arrayBuffer()));
    expect(plain.roots).toEqual(["watchface_416x416"]);
    expect(plain.manifest.openAsTemplate).toBeUndefined();

    // With it: built for PACE Pro, so the starter has the 800 px master (COROS_DAT_MASTER_REQUIRED) and the edits are in it.
    const answer = await call(s, "POST", `/projects/${made.projectId}/export/project`, { design: design({ accentColor: "#ff0000" }), previewDataUrl: preview, build });
    expect(answer.status, await answer.clone().text()).toBe(200);
    const zip = Buffer.from(await answer.arrayBuffer());
    const built = partsOf(zip);
    expect(built.roots).toEqual(["watchface_416x416", "watchface_800x800"]);
    expect(built.manifest).toMatchObject({ format: "coroslink-watchface-project", firmwareType: "COROS W332", design: { version: 1 }, openAsTemplate: true });
    expect(built.manifest.sourceTemplateId).toBe(inspectTemplate(built.starter).sourceTemplateId);
    // Only the website's entries: info.json, the face picker picture, and each layout's json/png/txt.
    expect(readZip(built.starter).filter((e) => !e.directory).map((e) => e.path)
      .filter((p) => p !== "info.json" && p !== "watchface_customize.png" && !/^watchface_\d+x\d+\/.+\.(?:json|png|txt)$/.test(p))).toEqual([]);

    // It opens again as a face with a master, started from its template.
    const reopened = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects/import", new Uint8Array(zip)))).project;
    expect(reopened).toMatchObject({ firmwareType: "COROS W332", startedFrom: "template" });
    const opened = await jsonOf<{ project: StoredProject; template: { resolutionDirectories: string[] } }>(await call(s, "GET", `/projects/${reopened.projectId}`));
    expect(opened.template.resolutionDirectories.sort()).toEqual(["watchface_416x416", "watchface_800x800"]);
    expect(opened.project.design).toEqual({ version: 1 });
  });

  it("exports a face that has an 800 master with its template and design as they are, composition or not", async () => {
    const { s, starter } = studio();
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, design: design() }))).project;
    const zip = Buffer.from(await (await call(s, "POST", `/projects/${made.projectId}/export/project`,
      { design: design({ accentColor: "#ff0000" }), previewDataUrl: dataUrl(png(80, 80)), build: { backgroundDataUrl: dataUrl(png(800, 800)) } })).arrayBuffer());
    const entries = readZip(zip);
    const manifest = JSON.parse(entries.find((e) => e.path === "coroslink-project.json")!.read().toString("utf8"));
    expect(manifest.design).toMatchObject({ accentColor: "#ff0000" });
    expect(manifest.openAsTemplate).toBeUndefined();
    expect(inspectTemplate(entries.find((e) => e.path === "starter.dat")!.read()).resolutionDirectories.sort())
      .toEqual(inspectTemplate(starter).resolutionDirectories.sort());
  });

  it("builds a face with an 800 master only for its own watch", async () => {
    const { s } = studio();
    const made = (await jsonOf<{ project: ProjectSummary }>(await call(s, "POST", "/projects", { watch: "pace-pro", templateId: TEMPLATE_ID, design: design() }))).project;
    const other = await call(s, "POST", `/projects/${made.projectId}/send/prepare`, { backgroundDataUrl: dataUrl(png(800, 800)), watch: "pace-4" });
    expect(other.status).toBe(400);
    expect((await jsonOf<{ error: { message: string } }>(other)).error.message).toBe("Convert this face for PACE 4 first.");
  });

  it("names copies the way CorosLink does", () => {
    expect(duplicateName("Run", [])).toBe("Run copy");
    expect(duplicateName("Run", ["Run copy", "run COPY 2"])).toBe("Run copy 3");
    expect(duplicateName("Run copy 4", [])).toBe("Run copy 5");
  });
});
