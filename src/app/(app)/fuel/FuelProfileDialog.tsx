"use client";
import { useMemo, useState, type FormEvent } from "react";
import { Button, Field, Select } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { GOAL_LABEL } from "@/data/body";
import type { NativeFuelGoal, NativeFuelMacros, NativeFuelProfile, NativeFuelSex, NativeMacroUnit } from "@/data/sync";
import { CUSTOM_KCAL_RANGE, fuelTargets, macroRange, type FuelNutrient } from "@/data/sync/fuelTargets";
import { oneOrTwo } from "@/lib/body";
import { thousands } from "@/lib/format";
import { parseAmount, trim } from "@/lib/fuel";
import { msg, t, tx } from "@/lib/i18n";
import { bodyHeightFromInput, bodyHeightIn, bodyHeightUnit, imperial, weightFromInput, weightIn, weightUnit } from "@/lib/units";

const weightRange = (): [number, number] => [Math.ceil(weightIn(20)), Math.floor(weightIn(400))];
const heightRange = (): [number, number] => [Math.ceil(bodyHeightIn(100)), Math.floor(bodyHeightIn(250))];

const GOALS: readonly NativeFuelGoal[] = ["lose", "maintain", "gain", "custom"];
const SEXES: readonly { value: NativeFuelSex; label: string }[] = [
  { value: "male", label: msg("Male") },
  { value: "female", label: msg("Female") },
  { value: "unspecified", label: msg("Not set") },
];

const MACRO_ROWS: readonly { key: FuelNutrient; label: string; units: readonly NativeMacroUnit[] }[] = [
  { key: "protein", label: msg("Protein"), units: ["grams", "perKg", "percent"] },
  { key: "carbs", label: msg("Carbs"), units: ["grams", "perKg", "percent"] },
  { key: "fat", label: msg("Fat"), units: ["grams", "perKg", "percent"] },
  { key: "fiber", label: msg("Fiber"), units: ["grams", "per1000Kcal"] },
];

function unitLabel(unit: NativeMacroUnit): string {
  switch (unit) {
    case "grams": return t("g");
    case "perKg": return t("g/kg");
    case "percent": return "%";
    case "per1000Kcal": return t("g/{n} kcal", { n: thousands(1000) });
  }
}

type MacroDraft = Record<FuelNutrient, { unit: NativeMacroUnit; value: string }>;

function initialMacros(profile: NativeFuelProfile | null): MacroDraft {
  const m = profile?.macros;
  const pick = (k: FuelNutrient, fallback: NativeMacroUnit) => ({
    unit: m?.[k]?.unit ?? fallback,
    value: m?.[k] ? String(m[k]!.value) : "",
  });
  return { protein: pick("protein", "perKg"), carbs: pick("carbs", "grams"), fat: pick("fat", "percent"), fiber: pick("fiber", "per1000Kcal") };
}

export function FuelProfileDialog({ profile, fallbackWeightKg, activeKcal, onSave, onClose }: {
  profile: NativeFuelProfile | null;
  fallbackWeightKg: number | null;
  activeKcal: number;
  onSave: (profile: NativeFuelProfile) => void;
  onClose: () => void;
}) {
  const startWeightKg = profile?.weightKg ?? fallbackWeightKg;
  const startHeightCm = profile?.heightCm ?? null;
  const weightWas = startWeightKg == null ? "" : oneOrTwo(weightIn(startWeightKg));
  const heightWas = startHeightCm == null ? "" : imperial() ? String(Math.round(bodyHeightIn(startHeightCm) * 10) / 10) : String(startHeightCm);

  const [weight, setWeight] = useState(weightWas);
  const [height, setHeight] = useState(heightWas);
  const [age, setAge] = useState(profile?.age == null ? "" : String(profile.age));
  const [sex, setSex] = useState<NativeFuelSex>(profile?.sex ?? "unspecified");
  const [goal, setGoal] = useState<NativeFuelGoal>(profile?.goal ?? "maintain");
  const [customKcal, setCustomKcal] = useState(profile?.customKcal == null ? "2000" : String(profile.customKcal));
  const [macros, setMacros] = useState<MacroDraft>(() => initialMacros(profile));
  const [error, setError] = useState<string | null>(null);

  const hasCustomMacros = Boolean(profile?.macros && Object.values(profile.macros).some(Boolean));

  const parsedDraft = useMemo((): NativeFuelProfile | null => {
    const w = parseAmount(weight), h = parseAmount(height), a = parseAmount(age);
    if (w == null || h == null || a == null) return null;
    const weightKg = weight === weightWas && startWeightKg != null ? startWeightKg : weightFromInput(w);
    const heightCm = height === heightWas && startHeightCm != null ? startHeightCm : bodyHeightFromInput(h);
    if (!(weightKg > 0) || !(heightCm > 0) || !(a >= 10 && a <= 120)) return null;
    const c = parseAmount(customKcal);
    const nextMacros: NativeFuelMacros = {};
    for (const row of MACRO_ROWS) {
      const raw = macros[row.key].value.trim();
      if (!raw) continue;
      const v = parseAmount(raw);
      if (v != null) nextMacros[row.key] = { unit: macros[row.key].unit, value: v };
    }
    return {
      weightKg, heightCm, age: Math.round(a), sex, goal,
      ...(goal === "custom" ? { customKcal: c ?? 2000 } : {}),
      ...(Object.keys(nextMacros).length ? { macros: nextMacros } : {}),
    };
  }, [weight, height, age, sex, goal, customKcal, macros, weightWas, heightWas, startWeightKg, startHeightCm]);

  const preview = useMemo(() => (parsedDraft ? fuelTargets(parsedDraft, activeKcal) : null), [parsedDraft, activeKcal]);
  const autoPreview = useMemo(() => (parsedDraft ? fuelTargets({ ...parsedDraft, macros: undefined }, activeKcal) : null), [parsedDraft, activeKcal]);

  return (
    <Dialog title={profile ? t("Fuel targets") : t("Set up Fuel")} onClose={onClose}>
      {(close) => {
        const submit = (e: FormEvent) => {
          e.preventDefault();
          const w = parseAmount(weight), h = parseAmount(height), a = parseAmount(age);
          const [wLo, wHi] = weightRange(), [hLo, hHi] = heightRange();
          if (w == null || w < wLo || w > wHi) { setError(t("Enter a weight between {min} and {max}.", { min: wLo, max: `${wHi} ${weightUnit()}` })); return; }
          if (h == null || h < hLo || h > hHi) { setError(t("Enter a height between {min} and {max}.", { min: hLo, max: `${hHi} ${bodyHeightUnit()}` })); return; }
          if (a == null || a < 10 || a > 120) { setError(t("Enter an age between 10 and 120.")); return; }
          const c = goal === "custom" ? parseAmount(customKcal) : null;
          if (goal === "custom" && (c == null || c < CUSTOM_KCAL_RANGE[0] || c > CUSTOM_KCAL_RANGE[1])) {
            setError(t("Enter a daily target between {min} and {max} kcal.", { min: thousands(CUSTOM_KCAL_RANGE[0]), max: thousands(CUSTOM_KCAL_RANGE[1]) }));
            return;
          }
          const nextMacros: NativeFuelMacros = {};
          for (const row of MACRO_ROWS) {
            const raw = macros[row.key].value.trim();
            if (!raw) continue;
            const v = parseAmount(raw);
            const [lo, hi] = macroRange(row.key, macros[row.key].unit);
            if (v == null || v < lo || v > hi) {
              setError(t("Enter {name} between {min} and {max}.", { name: t(row.label), min: lo, max: `${hi} ${unitLabel(macros[row.key].unit)}` }));
              return;
            }
            nextMacros[row.key] = { unit: macros[row.key].unit, value: v };
          }
          const weightKg = weight === weightWas && startWeightKg != null ? startWeightKg : weightFromInput(w);
          const heightCm = height === heightWas && startHeightCm != null ? startHeightCm : bodyHeightFromInput(h);
          onSave({
            weightKg, heightCm, age: Math.round(a), sex, goal,
            ...(goal === "custom" && c != null ? { customKcal: Math.round(c) } : {}),
            ...(Object.keys(nextMacros).length ? { macros: nextMacros } : {}),
          });
          close();
        };

        return (
          <form onSubmit={submit} style={{ display: "contents" }} noValidate>
            <div className="dlg-grid">
              <label className="dlg-label">{t("Weight ({unit})", { unit: weightUnit() })}
                <Field data-autofocus inputMode="decimal" value={weight} onChange={(e) => { setWeight(e.target.value); setError(null); }} />
              </label>
              <label className="dlg-label">{t("Height ({unit})", { unit: bodyHeightUnit() })}
                <Field inputMode="decimal" value={height} onChange={(e) => { setHeight(e.target.value); setError(null); }} />
              </label>
              <label className="dlg-label">{t("Age")}
                <Field inputMode="numeric" value={age} onChange={(e) => { setAge(e.target.value); setError(null); }} />
              </label>
              <label className="dlg-label">{t("Sex")}
                <Select value={sex} onChange={(e) => setSex(e.target.value as NativeFuelSex)}>
                  {SEXES.map((s) => <option key={s.value} value={s.value}>{t(s.label)}</option>)}
                </Select>
              </label>
              <label className="dlg-label" style={goal === "custom" ? undefined : { gridColumn: "1 / -1" }}>{t("Goal")}
                <Select value={goal} onChange={(e) => { setGoal(e.target.value as NativeFuelGoal); setError(null); }}>
                  {GOALS.map((g) => <option key={g} value={g}>{t(GOAL_LABEL[g])}</option>)}
                </Select>
              </label>
              {goal === "custom" ? (
                <label className="dlg-label">{t("Daily target (kcal)")}
                  <Field inputMode="numeric" value={customKcal} onChange={(e) => { setCustomKcal(e.target.value); setError(null); }} />
                </label>
              ) : null}
            </div>

            <details className="fuel-fieldset" open={hasCustomMacros || undefined}>
              <summary className="fuel-summary">{t("Macro targets (optional)")}</summary>
              <div className="fuel-macro-grid">
                {MACRO_ROWS.map((row) => {
                  const cur = macros[row.key];
                  const autoVal = autoPreview ? (row.key === "protein" ? autoPreview.proteinG : row.key === "carbs" ? autoPreview.carbsG : row.key === "fat" ? autoPreview.fatG : autoPreview.fiberG) : null;
                  const placeholder = autoVal == null ? t("Auto") : `${t("Auto")} (${trim(autoVal, 0)} g)`;
                  return (
                    <div key={row.key} className="fuel-macro-row">
                      <span className="dlg-label">{t(row.label)}</span>
                      <Field inputMode="decimal" aria-label={t(row.label)} placeholder={placeholder} value={cur.value}
                        onChange={(e) => { setMacros((m) => ({ ...m, [row.key]: { ...m[row.key], value: e.target.value } })); setError(null); }} />
                      <Select aria-label={t("{name} unit", { name: t(row.label) })} value={cur.unit}
                        onChange={(e) => { setMacros((m) => ({ ...m, [row.key]: { ...m[row.key], unit: e.target.value as NativeMacroUnit } })); setError(null); }}>
                        {row.units.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}
                      </Select>
                    </div>
                  );
                })}
              </div>
            </details>

            {preview ? (
              <p className="fuel-preview" aria-live="polite">
                <strong className="num">{thousands(preview.kcal)} kcal</strong>
                <span>{tx("energy", "Resting")} {thousands(preview.restingKcal)}</span>
                <span>{t("Protein {n} g", { n: trim(preview.proteinG, 0) })}</span>
                <span>{t("Carbs {n} g", { n: trim(preview.carbsG, 0) })}</span>
                <span>{t("Fat {n} g", { n: trim(preview.fatG, 0) })}</span>
                <span>{t("Fiber {n} g", { n: trim(preview.fiberG, 0) })}</span>
              </p>
            ) : null}

            {error ? <p className="dlg-error" role="alert">{error}</p> : null}

            <div className="dlg-foot">
              <Button onClick={close}>{t("Cancel")}</Button>
              <Button variant="primary" type="submit">{t("Save")}</Button>
            </div>
          </form>
        );
      }}
    </Dialog>
  );
}
