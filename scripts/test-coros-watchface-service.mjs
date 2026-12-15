import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const repoRoot = path.resolve(import.meta.dirname, "..");
const unzipper = createRequire(import.meta.url)("unzipper");
const distUrl = (file) =>
  pathToFileURL(path.join(repoRoot, "dist-electron", file)).href;

const {
  applyCorosWatchfaceConfigOverrides,
  buildCorosGearSaveBody,
  buildCreateLinkBody,
  buildMobileLoginRegion,
  createDuplicateProjectName,
  encryptMobileLoginField,
  exportCorosWatchfaceProject,
  extractDecimalProperty,
  finalizeCorosWatchfaceBarometerConfig,
  findHttpsUrlInJson,
  normalizeCorosBatteryReport,
  normalizeCorosGearCatalog,
  normalizeCorosPairedDevices,
  normalizeCorosWatchfaceThemes,
  parseCorosMobileJson,
  parseCorosWatchfaceSharePage,
  readCorosWatchfaceProjectPackage,
  repairStandaloneBatteryConfigOverrides,
  stripBlankCorosWatchfaceConfigKeys,
  synthesizeScaledCorosAodConfig,
  normalizeWatchfaceIdOverride,
  setWatchfaceTemplateId,
  setWatchfaceTemplateName,
  selectCorosWatchfaceArchive,
  validateConfigTextReplacements
} = await import(`${distUrl("corosWatchfaceService.js")}?cacheBust=${Date.now()}`);
const { standardizeWatchfacePackage } = await import(
  `${distUrl("watchfaceDistribution.js")}?cacheBust=${Date.now()}`
);
const { createStoreZip } = await import(
  `${distUrl("zipStore.js")}?cacheBust=${Date.now()}`
);

const configWithoutWeather = "[time_hour_high_pos]={1,2}\r\n";
assert.equal(
  createDuplicateProjectName("Morning Run", []),
  "Morning Run copy"
);
assert.equal(
  createDuplicateProjectName("Morning Run", [
    "Morning Run copy",
    "morning run COPY 2"
  ]),
  "Morning Run copy 3",
  "duplicate names should be unique regardless of casing"
);
assert.equal(
  createDuplicateProjectName("Morning Run copy", ["Morning Run copy"]),
  "Morning Run copy 2",
  "duplicating an existing copy should increment the suffix"
);
assert.equal(
  createDuplicateProjectName("Morning Run copy 2", ["Morning Run copy 2"]),
  "Morning Run copy 3",
  "duplicating a numbered copy should continue from its suffix"
);
assert.equal(
  createDuplicateProjectName("x".repeat(80), []).length,
  80,
  "duplicate names must stay within the project-name limit"
);
assert.equal(
  setWatchfaceTemplateId(
    '{"o_template_id":251134,"o_diy_version":1}',
    "478814257230741704"
  ),
  '{"o_template_id":478814257230741704,"o_diy_version":1}',
  "template ID override must preserve IDs larger than Number.MAX_SAFE_INTEGER"
);
assert.throws(
  () => setWatchfaceTemplateId('{"o_template_id":251134}', "not-a-number"),
  /1–20 decimal digits/
);
assert.equal(normalizeWatchfaceIdOverride("54"), "54");
assert.equal(normalizeWatchfaceIdOverride("0x3B9ACE60"), "0x3B9ACE60");
assert.equal(
  normalizeWatchfaceIdOverride("0x26"),
  "0x00000026",
  "short hex watch-face IDs are padded to 8 digits like AODconfig"
);
assert.throws(
  () => normalizeWatchfaceIdOverride("not-an-id"),
  /32-bit decimal or 0x hex/
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[watchface_id]=0\r\n[time_hour_high_pos]={1,2}\r\n",
    { watchface_id: "0x3B9ACE60" }
  ),
  "[watchface_id]=0x3B9ACE60\r\n[time_hour_high_pos]={1,2}\r\n",
  "watch-face ID override must rewrite config.txt [watchface_id]"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[watchface_id]=0x00000026\r\n[background_icon]=background.png\r\n",
    { watchface_id: "0x3B9ACE60" }
  ),
  "[watchface_id]=0x3B9ACE60\r\n[background_icon]=background.png\r\n",
  "watch-face ID override must rewrite AODconfig.txt [watchface_id]"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[english_date_day_rect]={1,1,2,2}\n[english_date_day_font]=13x19\n[english_date_week_rect]={5,5,6,6}\n[germany_date_day_rect]={1,1,2,2}\n[chinese_tw_date_day_font]=13x19\n" +
      "[french_date_day_rect]={1,1,2,2}\n[germany_date_week_rect]={5,5,6,6}\n[control_germany_date_day_rect]={7,7,8,8}\n",
    { english_date_day_rect: "{9,9,40,20}", english_date_day_font: "studio\\day", french_date_day_rect: "{0,0,1,1}", english_date_week_rect: "{3,3,4,4}" }
  ),
  "[english_date_day_rect]={9,9,40,20}\n[english_date_day_font]=studio\\day\n[english_date_week_rect]={3,3,4,4}\n[germany_date_day_rect]={9,9,40,20}\n[chinese_tw_date_day_font]=studio\\day\n" +
    "[french_date_day_rect]={0,0,1,1}\n[germany_date_week_rect]={5,5,6,6}\n[control_germany_date_day_rect]={7,7,8,8}\n",
  "English month/day edits must reach every declared language table; weekday and control slots stay untouched"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[background_icon]=background.png\r\n",
    { watchface_id: "0x3B9ACE60" }
  ),
  "[background_icon]=background.png\r\n[watchface_id]=0x3B9ACE60\r\n",
  "watch-face ID override must append [watchface_id] when AOD omits it"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[bg_color]=0x000000\r\n",
    { background_icon_pos: "{0,0}", background_icon: "studio\\aod_background\\00.png" }
  ),
  "[bg_color]=0x000000\r\n[background_icon_pos]={0,0}\r\n[background_icon]=studio\\aod_background\\00.png\r\n",
  "independent AOD artwork may add a background to a color-only config"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[bg_color]=0x000000\r\n",
    {
      kcal_progress_arc: "{208,208,185,185,-135,135,10,0}",
      kcal_progress_arc_color: "0xFF8800",
      kcal_progress_rect: "{108,382,308,394,left|vcenter}",
      kcal_progress_color: "0xFF8800",
      exercise_progress_arc: "{208,208,166,166,-135,135,10,0}",
      exercise_progress_arc_color: "0x00CCFF",
      exercise_progress_rect: "{108,364,308,376,left|vcenter}",
      exercise_progress_color: "0x00CCFF"
    }
  ),
  "[bg_color]=0x000000\r\n[kcal_progress_arc]={208,208,185,185,-135,135,10,0}\r\n[kcal_progress_arc_color]=0xFF8800\r\n[kcal_progress_rect]={108,382,308,394,left|vcenter}\r\n[kcal_progress_color]=0xFF8800\r\n[exercise_progress_arc]={208,208,166,166,-135,135,10,0}\r\n[exercise_progress_arc_color]=0x00CCFF\r\n[exercise_progress_rect]={108,364,308,376,left|vcenter}\r\n[exercise_progress_color]=0x00CCFF\r\n",
  "native calorie and exercise progress keys must be appendable to sparse current and AOD configs"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[bg_color]=0x000000\r\n",
    {
      control_battery_icon_dir: "studio\\control_battery",
      control_battery_icon_pos: "{12,8}",
      control_colon_icon: "studio\\control_colon.png"
    }
  ),
  "[bg_color]=0x000000\r\n[control_battery_icon_dir]=studio\\control_battery\r\n[control_battery_icon_pos]={12,8}\r\n[control_colon_icon]=studio\\control_colon.png\r\n",
  "a battery choice Studio adds to a template without one must append its position (and the slot colon)"
);
assert.deepEqual(
  [...validateConfigTextReplacements([
    {
      path: "watchface_416x416/AODconfig.txt",
      text: "[watchface_id]=0x3B9ACE60\r\n"
    }
  ])],
  [["watchface_416x416/AODconfig.txt", "[watchface_id]=0x3B9ACE60\r\n"]],
  "config text replacements must accept AODconfig paths"
);
assert.throws(
  () =>
    validateConfigTextReplacements([
      { path: "watchface_416x416/missing.ini", text: "x" }
    ]),
  /existing template config file/
);
assert.throws(
  () =>
    validateConfigTextReplacements([
      {
        path: "watchface_416x416/config.txt",
        text: "a"
      },
      {
        path: "watchface_416x416/config.txt",
        text: "b"
      }
    ]),
  /duplicated config file/
);

assert.deepEqual(
  parseCorosMobileJson(
    '{"data":{"watchFaceTemplateId":478947569257513340,"srcWatchFaceTemplateId":478943290396344519}}'
  ),
  {
    data: {
      watchFaceTemplateId: "478947569257513340",
      srcWatchFaceTemplateId: "478943290396344519"
    }
  },
  "mobile JSON parser must preserve watch-face IDs above Number.MAX_SAFE_INTEGER"
);
assert.equal(
  setWatchfaceTemplateName(
    '{"m_name":"SLENDER","o_template_id":251134}',
    "TOP PART"
  ),
  '{"m_name":"TOP PART","o_template_id":251134}'
);
assert.throws(
  () => setWatchfaceTemplateName('{"m_name":"SLENDER"}', " "),
  /1–64 characters/
);
assert.deepEqual(
  repairStandaloneBatteryConfigOverrides(
    "[battery_icon_pos]={20,30}\r\n[battery_icon_dir]=\r\n",
    {},
    true
  ),
  { battery_icon_dir: "cl_battery_icon" },
  "a final Studio battery folder must be linked even if renderer overrides omit it"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[control_battery_icon_dir]=battery\r\n[control_step_icon]=icon\\step.png\r\n",
    { control_battery_icon_dir: "__COROSLINK_DELETE_CONFIG_KEY__" }
  ),
  "[control_step_icon]=icon\\step.png\r\n",
  "disabled selectable metrics must be removed instead of exported as blank pages"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(
    "[time_hour_high_pos]={1,2}\n[time_hour_high_pos]={3,4}\n",
    { time_hour_high_pos: "{5,6}" }
  ),
  "[time_hour_high_pos]={5,6}\n[time_hour_high_pos]={5,6}\n",
  "structured overrides must rewrite every duplicate raw-config declaration"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(configWithoutWeather, {
    weather_icon_pos: "{187,57}",
    weather_icon_dir: "weather"
  }),
  "[time_hour_high_pos]={1,2}\r\n[weather_icon_pos]={187,57}\r\n[weather_icon_dir]=weather\r\n",
  "confirmed optional weather keys should be appended without changing CRLF"
);
for (const newline of ["\n", "\r\n"]) {
  const statusOverrides = {
    bluetooth_off_icon: "studio\\bluetooth_off\\00.png",
    bluetooth_icon_pos: "{72,273}",
    bluetooth_on_icon: "studio\\bluetooth_on\\00.png",
    no_disturb_on_icon: "studio\\dnd_on\\00.png",
    no_disturb_off_icon: "studio\\dnd_off\\00.png",
    no_disturb_icon_pos: "{64,64}",
    airplane_icon: "studio\\airplane\\00.png",
    sleep_mode_icon: "studio\\sleep_mode\\00.png"
  };
  const baseline = `[time_hour_high_pos]={1,2}${newline}`;
  const result = applyCorosWatchfaceConfigOverrides(baseline, statusOverrides);
  assert.equal(
    result,
    baseline + Object.entries(statusOverrides)
      .map(([key, value]) => `[${key}]=${value}${newline}`).join(""),
    "Studio status icons and positions must export when absent from the template"
  );
  assert.equal(
    applyCorosWatchfaceConfigOverrides(result, statusOverrides),
    result,
    "reapplying status overrides must not duplicate declarations"
  );
}
const configWithSynthesizedBattery = applyCorosWatchfaceConfigOverrides(
  configWithoutWeather,
  {
    battery_icon_pos: "{20,30}",
    battery_icon_dir: "cl_battery_icon",
    battery_level_rect: "{10,40,90,60,hcenter|vcenter}",
    battery_level_font: "13x19",
    battery_level_font_color: "0xFFFFFF",
    control_step_font_color: "0x12ABEF",
    control_battery_level_font: "13x19",
    control_battery_level_font_color: "0x12ABEF"
  }
);

const gearEnvelope = parseCorosMobileJson(
  '{"data":{"gearInfos":[{"deletedList":[],"gearList":[{"additional":{"sportTypeList":[100]},"brandName":"adizero","clientGearUniqId":1785000000000,"createTime":1785437313,"displayName":"adizero","firstUseDay":20260730,"gearId":478900000000000001,"initDistance":0.0,"lifeDistance":700000.0,"notifyFlag":1,"realDistance":12500.0,"status":0,"type":1,"updateTime":1785437313,"usageStatus":0,"userId":478900000000000002}],"type":1}],"supportedInfoList":[{"sportTypeList":[100,101,102,103,104,900,105],"type":1},{"sportTypeList":[200,201,203,204,202,205],"type":2}]}}'
);
assert.equal(
  gearEnvelope.data.gearInfos[0].gearList[0].gearId,
  "478900000000000001",
  "gear IDs larger than Number.MAX_SAFE_INTEGER must remain lossless"
);
assert.deepEqual(
  normalizeCorosGearCatalog(gearEnvelope.data),
  {
    gear: [
      {
        gearId: "478900000000000001",
        clientGearUniqId: "1785000000000",
        name: "adizero",
        brandName: "adizero",
        type: 1,
        sportTypeList: [100],
        firstUseDay: "2026-07-30",
        initialDistanceMeters: 0,
        lifeDistanceMeters: 700000,
        realDistanceMeters: 12500,
        notify: true,
        status: 0,
        usageStatus: 0,
        createdAt: "2026-07-30T18:48:33.000Z",
        updatedAt: "2026-07-30T18:48:33.000Z"
      }
    ],
    supportedInfo: [
      { type: 1, sportTypeList: [100, 101, 102, 103, 104, 900, 105] },
      { type: 2, sportTypeList: [200, 201, 203, 204, 202, 205] }
    ]
  },
  "gear query responses should normalize into renderer-safe metres and dates"
);
const gearSaveBody = JSON.parse(
  buildCorosGearSaveBody({
    brandName: "Adizero",
    type: 1,
    sportTypeList: [100, 102, 100],
    firstUseDay: "2026-07-30",
    initialDistanceMeters: 0,
    lifeDistanceMeters: 700000,
    notify: true
  })
);
assert.deepEqual(
  {
    ...gearSaveBody.gearList[0],
    clientGearUniqId: "dynamic"
  },
  {
    additional: { sportTypeList: [100, 102] },
    brandName: "Adizero",
    clientGearUniqId: "dynamic",
    firstUseDay: 20260730,
    initDistance: 0,
    lifeDistance: 700000,
    notifyFlag: 1,
    type: 1
  },
  "gear save payloads should match the COROS Android request shape"
);
assert.throws(
  () =>
    buildCorosGearSaveBody({
      brandName: "Future shoe",
      type: 1,
      sportTypeList: [],
      firstUseDay: "2026-02-30",
      initialDistanceMeters: 0,
      lifeDistanceMeters: 700000,
      notify: true
    }),
  /valid first-use date/
);
for (const expected of [
  "[battery_icon_pos]={20,30}",
  "[battery_icon_dir]=cl_battery_icon",
  "[battery_level_rect]={10,40,90,60,hcenter|vcenter}",
  "[battery_level_font]=13x19",
  "[battery_level_font_color]=0xFFFFFF",
  "[control_step_font_color]=0x12ABEF",
  "[control_battery_level_font]=13x19",
  "[control_battery_level_font_color]=0x12ABEF"
]) {
  assert.ok(
    configWithSynthesizedBattery.includes(expected),
    `confirmed Studio battery key should be appendable: ${expected}`
  );
}
const configWithSynthesizedFixedMetrics = applyCorosWatchfaceConfigOverrides(
  configWithoutWeather,
  {
    heartreate_level_rect: "{20,40,80,64,hcenter|vcenter}",
    heartreate_level_font: "13x19",
    step_rect: "{90,40,180,64,hcenter|vcenter}",
    step_font: "13x19",
    kcal_rect: "{20,70,80,94,hcenter|vcenter}",
    kcal_font: "13x19",
    elevation_rect: "{90,70,180,94,hcenter|vcenter}",
    elevation_font: "13x19"
  }
);
for (const expected of [
  "[heartreate_level_rect]={20,40,80,64,hcenter|vcenter}",
  "[heartreate_level_font]=13x19",
  "[step_rect]={90,40,180,64,hcenter|vcenter}",
  "[step_font]=13x19",
  "[kcal_rect]={20,70,80,94,hcenter|vcenter}",
  "[kcal_font]=13x19",
  "[elevation_rect]={90,70,180,94,hcenter|vcenter}",
  "[elevation_font]=13x19"
]) {
  assert.ok(
    configWithSynthesizedFixedMetrics.includes(expected),
    `Studio fixed metric key should be appendable: ${expected}`
  );
}
assert.throws(
  () => applyCorosWatchfaceConfigOverrides(configWithoutWeather, { weather_typo: "x" }),
  /does not define: weather_typo/,
  "unknown config keys must still be rejected"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(configWithoutWeather, {
    control_temperature_rect: "{35,0,145,35,hcenter|vcenter}",
    control_temperature_font: "cl_ctemp",
    control_temperature_font_color: "0xFFFFFF",
    control_negative_sign_icon: "icon\\negative.png"
  }),
  "[time_hour_high_pos]={1,2}\r\n[control_temperature_rect]={35,0,145,35,hcenter|vcenter}\r\n[control_temperature_font]=cl_ctemp\r\n[control_temperature_font_color]=0xFFFFFF\r\n[control_negative_sign_icon]=icon\\negative.png\r\n",
  "confirmed control-temperature keys should be appendable"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(configWithoutWeather, {
    rect_control1_pos: "{0,0}",
    control_exercise_icon_pos: "{139,349}",
    control_exercise_icon: "studio\\exercise\\00.png",
    control_exercise_hour_rect: "{166,349,199,375,hcenter|vcenter}",
    control_exercise_minute_rect: "{216,349,248,375,hcenter|vcenter}",
    control_exercise_font: "02",
    control_exercise_font_color: ""
  }),
  [
    "[time_hour_high_pos]={1,2}",
    "[rect_control1_pos]={0,0}",
    "[control_exercise_icon_pos]={139,349}",
    "[control_exercise_icon]=studio\\exercise\\00.png",
    "[control_exercise_hour_rect]={166,349,199,375,hcenter|vcenter}",
    "[control_exercise_minute_rect]={216,349,248,375,hcenter|vcenter}",
    "[control_exercise_font]=02",
    "[control_exercise_font_color]=",
    ""
  ].join("\r\n"),
  "enabled missing Exercise controls should be appendable during archive export"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(configWithoutWeather, {
    exercise_hour_rect: "{140,300,205,340,hcenter|vcenter}",
    exercise_minute_rect: "{220,300,285,340,hcenter|vcenter}",
    exercise_font: "cl_exercise"
  }),
  [
    "[time_hour_high_pos]={1,2}",
    "[exercise_hour_rect]={140,300,205,340,hcenter|vcenter}",
    "[exercise_minute_rect]={220,300,285,340,hcenter|vcenter}",
    "[exercise_font]=cl_exercise",
    ""
  ].join("\r\n"),
  "fixed Exercise fields should be appendable during archive export"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(configWithoutWeather, {
    rect_control1_pos: "{0,0}",
    control_barometer_icon_pos: "{8,4}",
    control_barometer_down_icon: "icon\\coroslink_barometer_down.png",
    control_barometer_flat_icon: "icon\\coroslink_barometer_flat.png",
    control_barometer_up_icon: "icon\\coroslink_barometer_up.png",
    control_barometer_integer_rect: "{30,0,88,24,hcenter|vcenter}",
    control_barometer_decimal_rect: "{90,0,108,24,hcenter|vcenter}",
    control_barometer_font: "13x19",
    control_barometer_font_color: "",
    control_point_icon: "icon\\coroslink_control_point.png"
  }),
  [
    "[time_hour_high_pos]={1,2}",
    "[rect_control1_pos]={0,0}",
    "[control_barometer_icon_pos]={8,4}",
    "[control_barometer_down_icon]=icon\\coroslink_barometer_down.png",
    "[control_barometer_flat_icon]=icon\\coroslink_barometer_flat.png",
    "[control_barometer_up_icon]=icon\\coroslink_barometer_up.png",
    "[control_barometer_integer_rect]={30,0,88,24,hcenter|vcenter}",
    "[control_barometer_decimal_rect]={90,0,108,24,hcenter|vcenter}",
    "[control_barometer_font]=13x19",
    "[control_barometer_font_color]=",
    "[control_point_icon]=icon\\coroslink_control_point.png",
    ""
  ].join("\r\n"),
  "canonical barometer trend icons and split value rectangles should be appendable"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(configWithoutWeather, {
    rect_control1_pos: "{0,0}",
    control_barometer_icon_pos: "{8,4}",
    control_barometer_icon: "icon\\coroslink_barometer.png",
    control_barometer_rect: "{30,0,108,24,hcenter|vcenter}",
    control_barometer_font: "13x19",
    control_barometer_font_color: "",
    control_point_icon: "icon\\coroslink_control_point.png"
  }),
  [
    "[time_hour_high_pos]={1,2}",
    "[rect_control1_pos]={0,0}",
    "[control_barometer_icon_pos]={8,4}",
    "[control_barometer_icon]=icon\\coroslink_barometer.png",
    "[control_barometer_rect]={30,0,108,24,hcenter|vcenter}",
    "[control_barometer_font]=13x19",
    "[control_barometer_font_color]=",
    "[control_point_icon]=icon\\coroslink_control_point.png",
    ""
  ].join("\r\n"),
  "the experimental v4 static barometer branch should be appendable"
);
assert.equal(
  applyCorosWatchfaceConfigOverrides(configWithoutWeather, {
    temperature_rect: "{120,180,296,240,hcenter|vcenter}",
    temperature_font: "13x19",
    temperature_font_color: "0xFFFFFF",
    temperature_negative_sign_icon: "icon\\negative.png"
  }),
  "[time_hour_high_pos]={1,2}\r\n[temperature_rect]={120,180,296,240,hcenter|vcenter}\r\n[temperature_font]=13x19\r\n[temperature_font_color]=0xFFFFFF\r\n[temperature_negative_sign_icon]=icon\\negative.png\r\n",
  "confirmed fixed-temperature keys should be appendable"
);

assert.equal(
  stripBlankCorosWatchfaceConfigKeys(
    "//comment\r\n[control_step_rect]={1,2,3,4,hcenter|vcenter}\r\n[control_barometer_icon_pos]=\r\n[control_barometer_font]= \r\n\r\n[control_hr_font]=cl_control\r\n"
  ),
  "//comment\r\n[control_step_rect]={1,2,3,4,hcenter|vcenter}\r\n\r\n[control_hr_font]=cl_control\r\n",
  "blank [key]= lines should be removed; values, comments and spacing kept"
);
assert.equal(
  stripBlankCorosWatchfaceConfigKeys("[a]=1\n[b]=\n[c]=2\n"),
  "[a]=1\n[c]=2\n",
  "blank-key stripping should preserve LF newlines"
);

const completeDirectionalBarometer = [
  "[rect_control1_pos]={0,0}",
  "[control_barometer_icon_pos]={8,4}",
  "[control_barometer_down_icon]=icon\\down.png",
  "[control_barometer_flat_icon]=icon\\flat.png",
  "[control_barometer_up_icon]=icon\\up.png",
  "[control_barometer_integer_rect]={0,0,92,24,hcenter|vcenter}",
  "[control_barometer_decimal_rect]={96,0,119,24,hcenter|vcenter}",
  "[control_barometer_font]=13x19",
  "[control_barometer_font_color]=",
  "[control_point_icon]=icon\\point.png",
  ""
].join("\r\n");
assert.equal(
  finalizeCorosWatchfaceBarometerConfig(
    `${completeDirectionalBarometer}[control_barometer_icon]=\r\n[control_barometer_rect]=\r\n`
  ),
  completeDirectionalBarometer,
  "a complete directional branch should survive while blank static keys are removed"
);
assert.throws(
  () => finalizeCorosWatchfaceBarometerConfig(
    "[control_barometer_icon_pos]={8,4}\n[control_barometer_down_icon]=icon/down.png\n"
  ),
  /directional barometer config is incomplete/,
  "partial directional configs should be blocked before archive creation"
);
const completeStaticBarometer = [
  "[rect_control1_pos]={0,0}",
  "[control_barometer_icon_pos]={8,4}",
  "[control_barometer_icon]=icon\\static.png",
  "[control_barometer_rect]={0,0,119,24,hcenter|vcenter}",
  "[control_barometer_font]=13x19",
  "[control_barometer_font_color]=",
  "[control_point_icon]=icon\\point.png",
  ""
].join("\r\n");
assert.equal(
  finalizeCorosWatchfaceBarometerConfig(
    `${completeStaticBarometer}[control_barometer_down_icon]=\r\n[control_barometer_integer_rect]=\r\n`
  ),
  completeStaticBarometer,
  "a complete static branch should survive while blank directional keys are removed"
);
assert.throws(
  () => finalizeCorosWatchfaceBarometerConfig(
    `${completeStaticBarometer}[control_barometer_down_icon]=icon/down.png\n`
  ),
  /mixes Static and Directional parser branches/,
  "mixed barometer parser branches should be blocked before archive creation"
);

assert.equal(
  synthesizeScaledCorosAodConfig(
    [
      "[bg_color]=0x000000",
      "[watchface_id]=0x00000029",
      "[arc_cut_icon_pos]={132,163}",
      "[arc_cut_icon]=icon\\aod_cut.png",
      "[control_english_date_week_font]=aod_",
      "[time_hour_high_pos]={111,197}",
      "[time_hour_high_font]=aod_32x45",
      "[english_date_week_rect]={92,152,214,207,hcenter|vcenter}",
      "[english_date_week_font]=aod_english_week",
      "[kcal_progress_arc]={208,208,185,185,-135,135,10,0}",
      "[exercise_progress_arc]={208,208,166,166,-135,135,10,0}",
      "[empty_key]=",
      ""
    ].join("\r\n"),
    800 / 416,
    new Set([
      "watchface_800x800/icon/aod_cut.png",
      "watchface_800x800/32x45/00.png",
      "watchface_800x800/english_week/00.png"
    ]),
    "watchface_800x800"
  ),
  [
    "[bg_color]=0x000000",
    "[watchface_id]=0x00000029",
    "[arc_cut_icon_pos]={254,313}",
    "[arc_cut_icon]=icon\\aod_cut.png",
    "[time_hour_high_pos]={213,379}",
    "[time_hour_high_font]=32x45",
    "[english_date_week_rect]={177,292,412,398,hcenter|vcenter}",
    "[english_date_week_font]=english_week",
    "[kcal_progress_arc]={400,400,356,356,-135,135,19,0}",
    "[exercise_progress_arc]={400,400,319,319,-135,135,19,0}",
    "[empty_key]=",
    ""
  ].join("\r\n"),
  "AOD synthesis should scale coordinates, preserve arc angles/flags, remap aod_ assets and drop danglers"
);

assert.equal(
  encryptMobileLoginField("fixture@example.com"),
  "gEKTo01dr4WWsaqHSs8+wr1/TKGhdN5Ph7F1mR2+gwA=",
  "mobile-login compatibility cipher changed"
);
assert.equal(
  encryptMobileLoginField(
    crypto.createHash("md5").update("fixture-password", "utf8").digest("hex")
  ).length,
  64,
  "mobile password must encrypt the 32-character MD5 digest"
);

const sharePageState = {
  apiData: {
    data: {
      data: {
        watchFaceTemplateUserCustom: {
          firmwareType: "COROS W541",
          watchFaceTemplateName: "BOLD2",
          watchFaceTemplateUrl:
            "https://s3eu.coros.com/watchface_template_user_custom/0/bold2.zip"
        }
      }
    }
  },
  pageData: { isExpired: false }
};
assert.deepEqual(
  parseCorosWatchfaceSharePage(
    `<html><script> window.__INITIAL_STATE__= ${JSON.stringify(sharePageState)};</script></html>`
  ),
  {
    firmwareType: "COROS W541",
    name: "BOLD2",
    packageUrl:
      "https://s3eu.coros.com/watchface_template_user_custom/0/bold2.zip"
  },
  "public COROS share pages should expose their editable archive metadata"
);
assert.throws(
  () =>
    parseCorosWatchfaceSharePage(
      `<script>window.__INITIAL_STATE__=${JSON.stringify({
        ...sharePageState,
        pageData: { isExpired: true }
      })};</script>`
    ),
  /expired/,
  "expired COROS share links should not import"
);
assert.throws(
  () =>
    parseCorosWatchfaceSharePage(
      `<script>window.__INITIAL_STATE__=${JSON.stringify({
        ...sharePageState,
        apiData: {
          data: {
            data: {
              watchFaceTemplateUserCustom: {
                watchFaceTemplateName: "Untrusted",
                watchFaceTemplateUrl: "https://example.com/watchface.zip"
              }
            }
          }
        }
      })};</script>`
    ),
  /not hosted by COROS/,
  "share imports should reject archives hosted outside COROS"
);

assert.equal(
  buildMobileLoginRegion({ locale: "en-US", timeZone: "America/Toronto" }),
  "DomainRegion(simMcc=310,countryCode=US,timeZoneId=America/Toronto,language=en,countryIso=us)",
  "mobile login region no longer matches the Android request shape"
);

const rawSavedResponse =
  '{"result":"0000","data":{"watchFaceTemplateId":478814257230741704}}';
assert.equal(
  extractDecimalProperty(rawSavedResponse, "watchFaceTemplateId"),
  "478814257230741704",
  "template IDs must remain lossless"
);
assert.match(
  buildCreateLinkBody({
    backgroundImageId: 13,
    firmwareType: "COROS W332",
    sourceTemplateId: 250601,
    templateId: "478814257230741704",
    name: "Fixture"
  }),
  /"watchFaceTemplateId":478814257230741704/,
  "template ID must be serialized as a JSON number, without precision loss"
);

assert.deepEqual(
  normalizeCorosWatchfaceThemes({
    watchFaceTemplateList: [
      {
        watchFaceTemplateId: "custom-only",
        watchFaceTemplateName: "Must not appear in the official browser"
      }
    ],
    watchFaceThemeList: [
      {
        id: 1,
        watchFaceList: [
          {
            id: 478762815845416960,
            watchFaceName: "Digital dusk",
            imageUrl: "https://s3.coros.com/watchface/digital-dusk.png",
            watchFaceUrl: "https://api.coros.com/coros/watchface/resource/478762815845416960",
            firmwareType: "COROS W332",
            watchFaceVersion: 5
          },
          {
            id: 478762815845416960,
            watchFaceName: "Duplicate should be suppressed"
          },
          {
            id: "blocked-preview",
            watchFaceName: "Unsafe preview is omitted",
            imageUrl: "http://example.test/preview.png"
          }
        ]
      }
    ]
  }),
  [
    {
      id: "478762815845416960",
      name: "Digital dusk",
      previewImageUrl: "https://s3.coros.com/watchface/digital-dusk.png",
      packageUrl: "https://api.coros.com/coros/watchface/resource/478762815845416960",
      firmwareType: "COROS W332",
      watchFaceVersion: 5
    },
    {
      id: "blocked-preview",
      name: "Unsafe preview is omitted"
    }
  ],
  "theme-list normalizer should accept the mobile shape and reject non-HTTPS previews"
);

assert.deepEqual(
  normalizeCorosWatchfaceThemes(
    {
      watchFaceTemplateList: [
        {
          watchFaceTemplateId: "478814257230741704",
          watchFaceTemplateName: "My custom summit face",
          watchFaceTemplatePreviewImageUrl: "https://s3.coros.com/custom/summit-preview.png",
          watchFaceTemplateUserCustomUrl: "https://s3.coros.com/custom/summit-face.dat",
          firmwareType: "COROS W332",
          srcWatchFaceTemplateId: "250506",
          backgroundImageId: 13
        }
      ],
      watchFaceThemeList: [
        { watchFaceList: [{ id: 123, watchFaceName: "Official only" }] }
      ]
    },
    "custom"
  ),
  [
    {
      id: "478814257230741704",
      sourceTemplateId: "250506",
      name: "My custom summit face",
      previewImageUrl: "https://s3.coros.com/custom/summit-preview.png",
      packageUrl: "https://s3.coros.com/custom/summit-face.dat",
      firmwareType: "COROS W332",
      backgroundImageId: 13
    }
  ],
  "custom catalog should select only the signed-in user's faces and retain their download URL"
);

assert.deepEqual(
  normalizeCorosWatchfaceThemes([
    {
      id: 477764002410233956,
      diyVersion: 1,
      previewImageUrl: "https://s3.coros.com/watchface_template/preview.png",
      watchFaceTemplateId: 250601,
      watchFaceTemplateName: "BOLD",
      watchFaceTemplateType: 1,
      watchFaceTemplateUrl: "https://s3.coros.com/watchface_template/source.zip",
      watchFaceVersion: 0
    }
  ]),
  [
    {
      id: "250601",
      name: "BOLD",
      previewImageUrl: "https://s3.coros.com/watchface_template/preview.png",
      packageUrl: "https://s3.coros.com/watchface_template/source.zip",
      watchFaceVersion: 0,
      diyVersion: 1,
      templateType: 1
    }
  ],
  "template catalog entries should expose their editable source ZIP"
);

assert.equal(
  findHttpsUrlInJson(
    '{"data":{"previewImageUrl":"https://s3.coros.com/p.png","fileUrl":"https://s3.coros.com/faces/dusk.dat"}}'
  ),
  "https://s3.coros.com/faces/dusk.dat",
  "JSON envelopes should yield the first non-image HTTPS URL"
);
assert.equal(
  findHttpsUrlInJson("not json at all"),
  undefined,
  "non-JSON payloads must not yield a URL"
);
assert.equal(
  findHttpsUrlInJson('{"url":"http://insecure.example/x.dat"}'),
  undefined,
  "plain-HTTP URLs inside envelopes must be ignored"
);

assert.deepEqual(
  normalizeCorosBatteryReport({
    alarmStatus: 0,
    timestamp: 1700000000,
    days: [
      {
        happenDay: 20260710,
        pctAtQueryTime: 7,
        totalPct: 8.5,
        groups: [
          { typeName: "General Use", typePct: 2.2 },
          {
            typeName: "Daily Features",
            typePct: 1.6,
            details: [
              { itemName: "Screen / Display", pct: 1.3 },
              { itemName: "Notifications", pct: 0.3 }
            ]
          },
          { itemName: "Ignored without a name", pct: "not-a-number" }
        ]
      }
    ]
  }),
  {
    alarmStatus: 0,
    updatedAt: "2023-11-14T22:13:20.000Z",
    days: [
      {
        date: "2026-07-10",
        percentAtQueryTime: 7,
        totalPercent: 8.5,
        groups: [
          { name: "General Use", percent: 2.2, details: [] },
          {
            name: "Daily Features",
            percent: 1.6,
            details: [
              { name: "Screen / Display", percent: 1.3 },
              { name: "Notifications", percent: 0.3 }
            ]
          },
          { name: "Ignored without a name", details: [] }
        ]
      }
    ]
  },
  "battery report normalizer should preserve daily totals and usage groups"
);

assert.deepEqual(
  normalizeCorosPairedDevices({
    deviceParamList: [
      {
        deviceId: "device-one",
        firmwareType: "COROS W332",
        uuid: "watch-uuid-one",
        mac: "ab12"
      },
      {
        deviceId: "device-one",
        firmwareType: "Duplicate",
        uuid: "duplicate"
      },
      {
        deviceId: "incomplete",
        firmwareType: "COROS W332"
      }
    ]
  }),
  [
    {
      deviceId: "device-one",
      firmwareType: "COROS W332",
      uuid: "watch-uuid-one",
      mac: "ab12"
    }
  ],
  "paired-device normalizer should return complete, unique profile devices"
);

assert.deepEqual(
  normalizeCorosPairedDevices({
    deviceProfiles: [
      {
        colorType: "B",
        deviceId: "pace-pro",
        firmwareType: "COROS W332",
        imagePackUrl: "https://s3.coros.com/device_image_pack/COROS_W332_B.zip",
        uuid: "watch-uuid-profile",
        version: 1752786660
      }
    ]
  }),
  [
    {
      colorType: "B",
      deviceId: "pace-pro",
      firmwareType: "COROS W332",
      imagePackUrl: "https://s3.coros.com/device_image_pack/COROS_W332_B.zip",
      profileVersion: 1752786660,
      uuid: "watch-uuid-profile"
    }
  ],
  "paired-device normalizer should retain the authenticated mobile device-profile shape"
);

const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "coros-watchface-test-"));
try {
  const archivePath = path.join(tempDirectory, "fixture.dat");
  const archive = createStoreZip([
    {
      name: "info.json",
      data: Buffer.from(
        JSON.stringify({
          m_name: "STANDARD",
          m_app: "watchface_800x800",
          m_preview: "watchface_customize.png",
          o_template_id: 250601,
          o_diy_version: 1
        }),
        "utf8"
      )
    },
    { name: "watchface_customize.png", data: Buffer.from("PNG") },
    { name: "watchface_800x800/config.txt", data: Buffer.from("[watchface_id]=1\r\n") },
    { name: "watchface_800x800/background.png", data: Buffer.from("PNG") }
  ]);
  await fs.writeFile(archivePath, archive);

  const selected = await selectCorosWatchfaceArchive(archivePath);
  assert.equal(selected.fileName, "fixture.dat");
  assert.equal(selected.sourceTemplateId, "250601");
  assert.equal(selected.diyVersion, 1);
  assert.equal(selected.watchFaceVersion, 0);
  assert.ok(selected.archiveId.length > 0);

  // DAT files must not inherit the editable project's 100-entry outer limit.
  const rawEntries = [
    { name: "info.json", data: Buffer.from('{"o_template_id":250601,"o_diy_version":1}') },
    { name: "watchface_customize.png", data: Buffer.from("PNG") }
  ];
  for (let index = 0; index < 14_999; index += 1) {
    rawEntries.push({ name: `assets/${index}.png`, data: Buffer.from("PNG") });
  }
  for (const count of [101, 1_001, 5_001, 15_000]) {
    const rawPath = path.join(tempDirectory, `raw-${count}.dat`);
    await fs.writeFile(rawPath, createStoreZip(rawEntries.slice(0, count)));
    assert.equal(await readCorosWatchfaceProjectPackage(rawPath), null);
    assert.equal((await selectCorosWatchfaceArchive(rawPath)).sourceTemplateId, "250601");
  }
  const excessivePath = path.join(tempDirectory, "raw-15001.dat");
  await fs.writeFile(excessivePath, createStoreZip(rawEntries));
  await assert.rejects(
    selectCorosWatchfaceArchive(excessivePath),
    /watch-face archive contains too many files \(15001; maximum 15000\)/
  );
  const unsafePath = path.join(tempDirectory, "unsafe.dat");
  await fs.writeFile(unsafePath, createStoreZip([
    ...rawEntries.slice(0, 101),
    { name: "../escape.png", data: Buffer.from("PNG") }
  ]));
  await assert.rejects(selectCorosWatchfaceArchive(unsafePath), /unsafe path/);

  const exportedPath = path.join(tempDirectory, "website-face.zip");
  const editableDesign = {
    version: 1,
    accentColor: "#55d6be",
    editorGroups: [{ id: "group-1", name: "Metrics", layerIds: ["steps", "calories"] }],
    linkedLayerGroups: [["steps", "calories"]],
    editorGuides: [{ id: "guide-1", axis: "y", position: 208 }],
    effectStyles: [{
      id: "style-1",
      name: "Inner depth",
      effects: [{ id: "shadow-1", kind: "inner-shadow", enabled: true, color: "#112233", opacity: 0.5, blur: 6, spread: -2, distance: 3, angle: 90 }]
    }],
    layerEffects: { steps: { kind: "style", styleId: "style-1" } }
  };
  const preview = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
  );
  await exportCorosWatchfaceProject(
    {
      sourceArchiveId: selected.archiveId,
      name: "Website face",
      firmwareType: "COROS W332",
      design: editableDesign,
      previewDataUrl: `data:image/png;base64,${preview.toString("base64")}`
    },
    exportedPath
  );
  const editablePackage = await readCorosWatchfaceProjectPackage(exportedPath);
  assert.ok(editablePackage, "website ZIP should be recognized as an editable project");
  assert.equal(editablePackage.manifest.name, "Website face");
  assert.equal(editablePackage.manifest.firmwareType, "COROS W332");
  assert.deepEqual(editablePackage.manifest.design, editableDesign);
  assert.deepEqual(
    editablePackage.starterArchive,
    archive,
    "editable website ZIP should preserve the original starter archive exactly"
  );
  assert.deepEqual(editablePackage.preview, preview);
  assert.equal(editablePackage.manifest.openAsTemplate, undefined, "Studio's own exports keep their design");

  // C-LINK exports a finished face that should open as Studio opens the face
  // itself; only `true` counts, and the design stays for older versions.
  for (const [flag, expected] of [[true, true], ["yes", undefined], [false, undefined]]) {
    const phonePath = path.join(tempDirectory, `phone-${String(flag)}.zip`);
    await fs.writeFile(phonePath, createStoreZip([
      { name: "coroslink-project.json", data: Buffer.from(JSON.stringify({ ...editablePackage.manifest, openAsTemplate: flag })) },
      { name: "starter.dat", data: archive },
      { name: "preview.png", data: preview }
    ]));
    const phonePackage = await readCorosWatchfaceProjectPackage(phonePath);
    assert.equal(phonePackage.manifest.openAsTemplate, expected);
    assert.deepEqual(phonePackage.manifest.design, editableDesign);
  }

  // A recovered official face keeps its firmware blob and layout record in the
  // local starter, and older recoveries lack the DIY manifest fields. The
  // website validator rejects both, so the share ZIP must carry a standard DAT.
  const recoveredInfo = '{"m_name":"TIDY","o_template_id":479445384664563712,"o_diy_version":1,"o_wf_ver":4,"coroslinkRecovery":{"partial":true,"unmappedBitmapReferences":0}}';
  const recoveredPath = path.join(tempDirectory, "recovered.dat");
  await fs.writeFile(recoveredPath, createStoreZip([
    { name: "info.json", data: Buffer.from(recoveredInfo, "utf8") },
    { name: "watchface_customize.png", data: Buffer.from("PNG") },
    { name: "watchface_416×416/config.txt", data: Buffer.from("[watchface_id]=1\r\n") },
    { name: "watchface_416×416/AODconfig.txt", data: Buffer.from("[watchface_id]=1\r\n") },
    { name: "watchface_416×416/background.png", data: Buffer.from("PNG") },
    { name: "watchface_416×416/recovered/group-02/00.png", data: Buffer.from("PNG") },
    { name: "watchface_416×416/.DS_Store", data: Buffer.from("finder") },
    { name: "recovery/source.bin", data: Buffer.from("original firmware") },
    { name: "recovery/layout.json", data: Buffer.from("{}") },
    { name: "__MACOSX/._info.json", data: Buffer.from("macOS metadata") }
  ]));
  const recoveredSelected = await selectCorosWatchfaceArchive(recoveredPath);
  assert.equal(recoveredSelected.recoveredFromCompiled, true);
  const recoveredExportPath = path.join(tempDirectory, "recovered-face.zip");
  await exportCorosWatchfaceProject(
    {
      sourceArchiveId: recoveredSelected.archiveId,
      name: "Tidy red",
      firmwareType: "COROS W332",
      design: editableDesign,
      previewDataUrl: `data:image/png;base64,${preview.toString("base64")}`
    },
    recoveredExportPath
  );
  const recoveredPackage = await readCorosWatchfaceProjectPackage(recoveredExportPath);
  assert.ok(recoveredPackage);
  const sharedStarterPath = path.join(tempDirectory, "shared-starter.dat");
  await fs.writeFile(sharedStarterPath, recoveredPackage.starterArchive);
  const sharedEntries = await unzipper.Open.file(sharedStarterPath);
  assert.deepEqual(
    sharedEntries.files.map((entry) => entry.path).sort(),
    [
      "info.json",
      "watchface_416x416/AODconfig.txt",
      "watchface_416x416/background.png",
      "watchface_416x416/config.txt",
      "watchface_416x416/recovered/group-02/00.png",
      "watchface_customize.png"
    ],
    "shared starter must hold only website-standard entries"
  );
  const sharedInfoRaw = (await sharedEntries.files.find((entry) => entry.path === "info.json").buffer()).toString("utf8");
  assert.match(sharedInfoRaw, /"o_template_id":479445384664563712/, "template ID must survive as raw digits");
  const sharedInfo = JSON.parse(sharedInfoRaw);
  assert.equal(sharedInfo.m_app, "watchface_416x416");
  assert.equal(sharedInfo.m_preview, "watchface_customize.png");
  assert.equal(sharedInfo.m_name, "TIDY");
  assert.equal(sharedInfo.coroslinkRecovery.partial, true, "native re-export marker must survive sharing");
  const sharedSelected = await selectCorosWatchfaceArchive(sharedStarterPath);
  assert.equal(sharedSelected.sourceTemplateId, "479445384664563712");
  assert.equal(sharedSelected.recoveredFromCompiled, true);

  // Pure standardizer: conforming input reports no change; m_app tracks a
  // real root; missing m_name falls back to the project name.
  const conforming = standardizeWatchfacePackage([
    { name: "info.json", data: Buffer.from('{"m_name":"A","m_app":"watchface_800x800","m_preview":"watchface_customize.png","o_template_id":1,"o_diy_version":1}') },
    { name: "watchface_customize.png", data: Buffer.from("PNG") },
    { name: "watchface_800x800/config.txt", data: Buffer.from("") },
    { name: "watchface_800x800/watchface.bin", data: Buffer.from("cached build") },
    { name: "watchface_800x800/digits/Thumbs.db", data: Buffer.from("cache") },
    { name: "watchface_800x800/digits/PDF/0.pdf", data: Buffer.from("pdf") }
  ], ["watchface_800x800/", "watchface_800x800/digits/"]);
  assert.equal(conforming.changed, false);
  assert.deepEqual(conforming.removed, []);
  const staleApp = standardizeWatchfacePackage([
    { name: "info.json", data: Buffer.from('{"m_app":"watchface_800x800","m_preview":"thmb.png","o_template_id":7,"o_diy_version":1}') },
    { name: "watchface_customize.png", data: Buffer.from("PNG") },
    { name: "watchface_416x416/config.txt", data: Buffer.from("") },
    { name: "watchface_240x240/config.txt", data: Buffer.from("") }
  ], ["watchface_800x800/"], "Fallback name");
  assert.equal(staleApp.changed, true);
  assert.deepEqual(JSON.parse(staleApp.entries[0].data.toString("utf8")), {
    m_name: "Fallback name",
    m_app: "watchface_416x416",
    m_preview: "watchface_customize.png",
    o_template_id: 7,
    o_diy_version: 1
  });
  const strayDirectory = standardizeWatchfacePackage([
    { name: "info.json", data: Buffer.from('{"m_name":"A","m_app":"watchface_800x800","m_preview":"watchface_customize.png","o_template_id":1,"o_diy_version":1}') },
    { name: "watchface_customize.png", data: Buffer.from("PNG") },
    { name: "watchface_800x800/config.txt", data: Buffer.from("") }
  ], ["__MACOSX/"]);
  assert.equal(strayDirectory.changed, true, "Finder directory records force a rebuild");
  assert.deepEqual(strayDirectory.removed, []);

  const excessiveProjectPath = path.join(tempDirectory, "excessive-project.zip");
  await fs.writeFile(excessiveProjectPath, createStoreZip([
    { name: "coroslink-project.json", data: Buffer.from(JSON.stringify(editablePackage.manifest)) },
    { name: "starter.dat", data: archive },
    ...Array.from({ length: 99 }, (_, index) => ({
      name: `extras/${index}.txt`, data: Buffer.from("x")
    }))
  ]));
  await assert.rejects(
    readCorosWatchfaceProjectPackage(excessiveProjectPath),
    /editable watch-face package contains too many files \(101; maximum 100\)/,
    "actual editable project packages must retain their own inventory limit"
  );

  const finderWrappedPath = path.join(tempDirectory, "finder-wrapped-face.zip");
  await fs.writeFile(
    finderWrappedPath,
    createStoreZip([
      {
        name: "Website face/coroslink-project.json",
        data: Buffer.from(JSON.stringify(editablePackage.manifest), "utf8")
      },
      { name: "Website face/starter.dat", data: editablePackage.starterArchive },
      { name: "Website face/preview.png", data: editablePackage.preview },
      {
        name: "__MACOSX/Website face/._coroslink-project.json",
        data: Buffer.from("macOS metadata", "utf8")
      }
    ])
  );
  const wrappedPackage = await readCorosWatchfaceProjectPackage(finderWrappedPath);
  assert.ok(
    wrappedPackage,
    "a project ZIP inside one Finder-created folder should be recognized"
  );
  assert.deepEqual(wrappedPackage.manifest, editablePackage.manifest);
  assert.deepEqual(wrappedPackage.starterArchive, archive);
  assert.deepEqual(wrappedPackage.preview, preview);

  const flexibleWebsitePath = path.join(tempDirectory, "flexible-website-face.zip");
  await fs.writeFile(
    flexibleWebsitePath,
    createStoreZip([
      {
        name: "project.json",
        data: Buffer.from(JSON.stringify(editablePackage.manifest), "utf8")
      },
      { name: "A reviewed community face.dat", data: archive }
    ])
  );
  const flexiblePackage = await readCorosWatchfaceProjectPackage(flexibleWebsitePath);
  assert.ok(flexiblePackage, "the website's alternate manifest name should be supported");
  assert.deepEqual(flexiblePackage.starterArchive, archive);
  assert.equal(
    flexiblePackage.preview,
    undefined,
    "website packages may omit their outer preview"
  );
} finally {
  await fs.rm(tempDirectory, { recursive: true, force: true });
}

console.log("COROS watchface service tests passed");
