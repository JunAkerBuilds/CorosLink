// The simulation, in the editor's right panel while it is on: the time and date, how fast they run, sample values for what the face shows
// (battery, progress, fixed metrics, every live-data field on it, the chart's history), weather, the selectable slot
// and the status spots. CorosLink's Simulation panel, on C-LINK's number fields. Nothing here is saved with the face.
import { useState } from "react";
import { Segmented, Select } from "@/components/ui";
import { language, locale, t, tx } from "@/lib/i18n";
import {
  advanceSimulationDateTime, createWatchfaceSimulation, parseSimulationDateTime, simulationDateTime, simulationPreset,
  type WatchfaceSimulation,
} from "../../watchface/engine/watchfaceSimulation";
import { nativeDataPreviewValue } from "../../watchface/engine/nativeData";
import { nativeStateCount } from "../../watchface/engine/nativeDataParts";
import { isLunarField } from "../../watchface/engine/lunarDate";
import { NATIVE_CHART_SOURCES, NATIVE_DATA_FIELDS } from "../../watchface/watchfaceNativeCatalog";
import { spotActive, type Design, type EditorLayer, type Spot, type SpotChoice } from "../studioFace";
import { nextSlotPreview, type SlotType } from "../studioSlot";
import { NumberField } from "../pages/StudioInspector";
import { Icon } from "./StudioIcon";
import "./studioParity.css";

export const SIM_SPEEDS = { real: 1, min: 60, hour: 3600, day: 86400 } as const;
export type SimSpeed = keyof typeof SIM_SPEEDS;

type SetSim = (s: WatchfaceSimulation | ((p: WatchfaceSimulation) => WatchfaceSimulation)) => void;

/** Fixed metrics' samples when the simulation has none (CorosLink's panel). Times are h:mm. */
const METRIC_SAMPLE: Record<string, string> = {
  steps: "8420", heartRate: "96", calories: "534", elevation: "1284", exercise: "1:24", floors: "12",
  temperature: "18", barometer: "1013.2", sunrise: "6:30", sunset: "19:45",
};

/** Chart history shapes: the plot's heights from 0 to 1, oldest first. */
const HISTORY: Record<string, number[] | undefined> = {
  sample: undefined, rising: [0.1, 0.25, 0.2, 0.5, 0.7, 0.9], falling: [0.9, 0.7, 0.5, 0.6, 0.25, 0.1], zero: [0, 0, 0, 0],
};
const historyOf = (h: number[] | undefined) => (!h ? "sample" : h.every((v) => v === 0) ? "zero" : h[0]! < h[h.length - 1]! ? "rising" : "falling");

/** A sample value typed in: kept on Enter or when left, put back when it isn't a number (or h:mm for a time). */
function SampleValue({ label, value, time, onCommit }: { label: string; value: string; time: boolean; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const typed = draft?.trim() ?? "";
    const ok = typed && (time ? /^\d{1,2}:\d{2}$/.test(typed) : Number.isFinite(Number(typed)));
    if (ok && typed !== value) onCommit(typed);
    setDraft(null);
  };
  return (
    <label className="st-sim-field"><span>{label}</span>
      <input className="field st-sim-value" type="text" inputMode={time ? "text" : "decimal"} aria-label={t("{label} sample", { label })} maxLength={12} value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
    </label>
  );
}

/** The date and time to show, typed; a half-typed value waits until it is a real date. */
function SimDateTime({ dateTime, onChange }: { dateTime: string; onChange: (v: string) => void }) {
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const d = date ?? dateTime.slice(0, 10), tm = time ?? dateTime.slice(11, 19);
  const commit = (nd: string, nt: string) => { try { onChange(simulationDateTime(parseSimulationDateTime(`${nd}T${nt.length === 5 ? `${nt}:00` : nt}`))); } catch { /* not a date yet */ } };
  return <>
    <input className="field st-sim-date" type="date" min="1900-01-01" max="9999-12-31" aria-label={t("Date")} value={d}
      onChange={(e) => { setDate(e.target.value); commit(e.target.value, tm); }} onBlur={() => setDate(null)} />
    <input className="field st-sim-time" type="time" step={1} aria-label={tx("clock", "Time")} value={tm}
      onChange={(e) => { setTime(e.target.value); commit(d, e.target.value); }} onBlur={() => setTime(null)} />
  </>;
}

export interface SimPanelProps {
  sim: WatchfaceSimulation;
  setSim: SetSim;
  speed: SimSpeed;
  setSpeed: (s: SimSpeed) => void;
  /** The face as the display shown sees it, for which values it has. */
  design: Design;
  /** The display's layers, for the fixed metrics on it. */
  layers: EditorLayer[];
  spots: Spot[];
  choice: SpotChoice;
  setChoice: (c: SpotChoice | ((p: SpotChoice) => SpotChoice)) => void;
  /** The selectable slot's types that are on, the one the preview draws, and showing another. */
  slot: SlotType[];
  slotShown: string;
  onSlot: (id: string) => void;
}

export function SimPanel({ sim, setSim, speed, setSpeed, design, layers, spots, choice, setChoice, slot, slotShown, onSlot }: SimPanelProps) {
  const slotType = slot.find((x) => x.id === slotShown);
  // A spot's states the face has an image for; one state alone has nothing to switch.
  const switches = spots.map((spot) => ({ spot, states: spot.states.filter((s) => s.layer.present) })).filter((x) => x.states.length > 1);
  const at = parseSimulationDateTime(sim.dateTime);
  const battery = Math.round(Number(sim.values.battery ?? 82));
  const preset = (key: string) => setSim((s) => ({ ...simulationPreset(key, s), playing: key === "midnight" || key === "yearEnd" || key === "leapDay" }));
  const step = (seconds: number) => setSim((s) => ({ ...s, dateTime: advanceSimulationDateTime(s.dateTime, seconds), playing: false }));
  const setValue = (key: string, value: string) => setSim((s) => ({ ...s, values: { ...s.values, [key]: value } }));

  // What the face has: its fixed metrics, its live-data fields (the year and lunar date follow the date), the chart's readout.
  const metrics = [...new Map(layers.filter((l) => l.metricId && l.metricId !== "battery" && l.present).map((l) => [l.metricId!, l.label])).entries()];
  const natives = NATIVE_DATA_FIELDS.filter((f) => f.id !== "date_year" && !isLunarField(f.id) && design.nativeData?.[f.id]?.enabled);
  const chart = design.nativeData?.chart?.enabled ? design.nativeData.chart : undefined;
  const kcal = design.kcalProgress && (design.kcalProgress.arcEnabled || design.kcalProgress.rectEnabled);
  const exercise = design.exerciseProgress !== undefined;
  const valueCount = metrics.length + natives.length + (kcal ? 1 : 0) + (exercise ? 1 : 0);

  const longDate = at.toLocaleDateString(language() === "en" ? undefined : locale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <section className="st-insp st-sim" aria-label={t("Simulation")}>
      <div className="st-insp-head">
        <span className="st-insp-icon"><Icon name="timer" size={19} /></span>
        <span><b>{t("Simulation")}</b><small>{longDate}</small></span>
        <button type="button" className="st-icon-btn" aria-label={t("Reset")} title={t("Reset")} onClick={() => setSim(() => ({ ...createWatchfaceSimulation(), enabled: true }))}><Icon name="refresh" size={16} /></button>
        <button type="button" className="st-icon-btn" aria-label={t("Close the simulation")} title={t("Close the simulation")} onClick={() => setSim((s) => ({ ...s, enabled: false, playing: false }))}><Icon name="close" size={16} /></button>
      </div>
      <div className="st-insp-body">
        <div className="st-sim-now" data-playing={sim.playing || undefined}>
          <button type="button" className="st-play" aria-label={sim.playing ? t("Pause") : t("Play")} onClick={() => setSim((s) => ({ ...s, playing: !s.playing }))}><Icon name={sim.playing ? "pause" : "play"} size={18} width={2.3} /></button>
          <b>{sim.dateTime.slice(11, 19)}</b>
        </div>
        <Segmented small className="st-tabs" label={t("Speed")} value={speed} onChange={setSpeed} options={[{ value: "real", label: t("Real time") }, { value: "min", label: "1 min/s" }, { value: "hour", label: "1 h/s" }, { value: "day", label: t("1 day/s") }]} />
        <div className="st-nums"><SimDateTime dateTime={sim.dateTime} onChange={(dateTime) => setSim((s) => ({ ...s, dateTime, playing: false }))} /></div>
        <div className="st-sim-chips" data-cols="4">
          <button type="button" className="chip" onClick={() => setSim((s) => ({ ...s, dateTime: simulationDateTime(new Date()), playing: false }))}>{t("Now")}</button>
          <button type="button" className="chip" onClick={() => step(1)}>+1 s</button>
          <button type="button" className="chip" onClick={() => step(60)}>+1 min</button>
          <button type="button" className="chip" onClick={() => step(86400)}>{t("+1 day")}</button>
        </div>
      </div>

      <div className="st-insp-sec">
        <h3>{t("Jump to")}</h3>
        <div className="st-sim-chips">
          <button type="button" className="chip" onClick={() => preset("lowBattery")}>{t("Low battery")}</button>
          <button type="button" className="chip" onClick={() => preset("fullBattery")}>{t("Full battery")}</button>
          <button type="button" className="chip" onClick={() => preset("midnight")}>{t("Midnight")}</button>
          <button type="button" className="chip" onClick={() => preset("yearEnd")}>{t("New year")}</button>
          <button type="button" className="chip" onClick={() => preset("leapDay")}>{t("Leap day 2028")}</button>
          <button type="button" className="chip" onClick={() => preset("wide")}>{t("Widest values")}</button>
        </div>
      </div>

      <div className="st-insp-sec">
        <h3>{t("Values")}</h3>
        <div className="st-nums">
          <NumberField label={t("Battery")} unit="%" value={battery} min={0} max={100} onChange={(v) => setValue("battery", String(v))} />
          <Segmented small className="st-tabs" label={t("Day or night")} value={sim.weather?.night ? "night" : "day"} onChange={(v) => setSim((s) => ({ ...s, weather: { condition: s.weather?.condition ?? 0, night: v === "night" } }))}
            options={[{ value: "day", label: tx("daylight", "Day") }, { value: "night", label: t("Night") }]} />
        </div>
        <label className="st-select st-select-wide"><span>{t("Weather")}</span>
          <Select aria-label={t("Weather state")} value={sim.weather?.condition ?? 0} onChange={(e) => setSim((s) => ({ ...s, weather: { condition: Number(e.target.value), night: s.weather?.night ?? false } }))}>
            {Array.from({ length: 41 }, (_, i) => <option key={i} value={i}>{t("State {n}", { n: String(i).padStart(2, "0") })}</option>)}
          </Select><Icon name="chevD" size={14} /></label>
        {chart ? (
          <label className="st-select st-select-wide"><span>{t("Chart")}</span>
            <Select aria-label={t("Chart history")} value={historyOf(sim.chartHistory)} onChange={(e) => setSim((s) => ({ ...s, chartHistory: HISTORY[e.target.value] }))}>
              <option value="sample">{t("Sample")}</option><option value="rising">{t("Rising")}</option><option value="falling">{t("Falling")}</option><option value="zero">{t("Zero")}</option>
            </Select><Icon name="chevD" size={14} /></label>
        ) : null}
        {valueCount ? (
          <div className="st-nums">
            {kcal ? <NumberField label={t("Calorie goal")} unit="%" value={Math.round(Number(sim.values.kcalProgress ?? design.kcalProgress?.previewPercent ?? 63))} min={0} max={100} onChange={(v) => setValue("kcalProgress", String(v))} /> : null}
            {exercise ? <NumberField label={t("Exercise goal")} unit="%" value={Math.round(Number(sim.values.exerciseProgress ?? design.exerciseProgress?.previewPercent ?? 63))} min={0} max={100} onChange={(v) => setValue("exerciseProgress", String(v))} /> : null}
            {metrics.map(([id, label]) => {
              const fallback = METRIC_SAMPLE[id] ?? "0";
              return <SampleValue key={`m:${id}`} label={t(label)} time={fallback.includes(":")} value={sim.values[id] ?? fallback} onCommit={(v) => setValue(id, v)} />;
            })}
            {natives.map((field) => {
              const style = design.nativeData![field.id]!;
              const key = field.id === "chart" ? style.chartSource ?? "chart_stress" : field.id;
              const fallback = nativeDataPreviewValue(field.id, style);
              const states = field.kind === "state" || key === "chart_moon" ? nativeStateCount(field.id, style) : undefined;
              const label = t(field.id === "chart" ? NATIVE_CHART_SOURCES.find((s) => s.id === key)?.label ?? field.label : field.label);
              return states ? (
                <NumberField key={`n:${key}`} label={t("{label} state", { label })} value={Math.round(Number(sim.values[key] ?? fallback) || 0)} min={0} max={states - 1} onChange={(v) => setValue(key, String(v))} />
              ) : <SampleValue key={`n:${key}`} label={label} time={fallback.includes(":")} value={sim.values[key] ?? fallback} onCommit={(v) => setValue(key, v)} />;
            })}
          </div>
        ) : null}
      </div>

      {slotType ? (
        <div className="st-insp-sec">
          <h3>{t("Wearer picks")}</h3>
          <div className="st-sim-slot">
            <button type="button" className="st-icon-btn" aria-label={t("The type before")} disabled={slot.length < 2} onClick={() => onSlot(nextSlotPreview(slot, slotShown, -1))}><Icon name="chevL" size={16} width={2.2} /></button>
            <label className="st-select"><Select aria-label={t("Type the slot shows")} value={slotShown} onChange={(e) => onSlot(e.target.value)}>
              {slot.map((x) => <option key={x.id} value={x.id}>{t(x.label)}</option>)}
            </Select><Icon name="chevD" size={14} /></label>
            <button type="button" className="st-icon-btn" aria-label={t("The next type")} disabled={slot.length < 2} onClick={() => onSlot(nextSlotPreview(slot, slotShown, 1))}><Icon name="chevR" size={16} width={2.2} /></button>
          </div>
          {slotType.id !== "battery" && slotType.id !== "date" ? (
            <label className="st-sim-field"><span>{t("Value")}</span>
              <input className="field st-sim-value" type="text" aria-label={t("{label} sample value", { label: t(slotType.label) })} maxLength={12} placeholder={slotType.sample} value={sim.values[slotType.id] ?? ""}
                onChange={(e) => { const value = e.target.value; setSim((s) => { const values = { ...s.values }; if (value.trim()) values[slotType.id] = value; else delete values[slotType.id]; return { ...s, values }; }); }} /></label>
          ) : null}
        </div>
      ) : null}

      {switches.length ? (
        <div className="st-insp-sec">
          <h3>{t("Status")}</h3>
          {switches.map(({ spot, states }) => (
            <div key={spot.id} className="st-row"><span>{t(spot.label)}</span>
              <Segmented small label={t("{label} state", { label: t(spot.label) })} value={spotActive(spot, choice).key} onChange={(key) => setChoice((c) => ({ ...c, [spot.id]: key }))}
                options={states.map((s) => ({ value: s.key, label: t(s.label) }))} /></div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
