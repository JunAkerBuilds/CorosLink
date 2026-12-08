// Fuel from synced items: the phone's food log (`fuel.entry`), own foods (`fuel.food`), profile (`fuel.profile`)
// and the day's calories (`health.day`) into the Fuel screen's types, and the screen's edits back into native
// FoodEntry items the phone's decoder accepts. Pure: items and `now` in, values out.
import type { DayBurn, DayLog, FoodItem, FoodServing, FuelData, LoggedFood, MealKey, Nutrients, Targets } from "@/data/fuel";
import { customTarget, fuelTargets, restingKcal, snapped, type FuelNutrient } from "./fuelTargets";
import {
  calendarDayKey, dateToRef, refToDate,
  type NativeActivity, type NativeDayVitals, type NativeFoodEntry, type NativeFoodItem, type NativeFoodSource,
  type NativeFuelGoal, type NativeFuelMacros, type NativeFuelProfile, type NativeFuelSex, type NativeMacroUnit,
  type NativeNutrition, type RefDate, type WatchStateBody,
} from "./native";

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const MEALS: readonly MealKey[] = ["breakfast", "lunch", "dinner", "snack"];
const num = (v: unknown): number => (typeof v === "number" && isFinite(v) ? v : 0);

// MARK: Nutrition

export function nutrientsOf(n: NativeNutrition | undefined): Nutrients {
  return {
    kcal: num(n?.kcal), protein: num(n?.proteinG), carbs: num(n?.carbsG), fat: num(n?.fatG), fiber: num(n?.fiberG),
    sugar: num(n?.sugarG), satFat: num(n?.saturatedFatG), sodium: num(n?.sodiumMg), cholesterol: num(n?.cholesterolMg),
  };
}

/** All nine keys, as the phone writes them. */
export function nativeNutrition(n: Nutrients): NativeNutrition {
  return {
    kcal: n.kcal, proteinG: n.protein, carbsG: n.carbs, fatG: n.fat, fiberG: n.fiber,
    sugarG: n.sugar, saturatedFatG: n.satFat, sodiumMg: n.sodium, cholesterolMg: n.cholesterol,
  };
}

// MARK: Entries → the screen

/** A food that is only its totals (the phone's quick add, or one item of an estimate): its amount isn't a weight. */
export function isTotals(item: Pick<NativeFoodItem, "id">): boolean {
  return item.id.startsWith("quick:") || item.id.startsWith("estimate:");
}

/** The weight the phone counts as one "serving" of a totals food: 100 unless the item says otherwise. */
function totalsServing(item: NativeFoodItem): number {
  const grams = item.servings?.[0]?.grams;
  return typeof grams === "number" && grams > 0 ? grams : 100;
}

/**
 * An entry as the screen lists it, under the entry's id. Grams or ml with the per-100 values, so the total is the
 * phone's `per100g × grams / 100`. A totals food shows as servings (its amount is not a real weight), which gives
 * the same total: `per100g × serving / 100` a serving, `grams / serving` servings.
 */
export function loggedFood(entry: NativeFoodEntry): LoggedFood {
  const per100 = nutrientsOf(entry.item.per100g);
  if (isTotals(entry.item)) {
    const serving = totalsServing(entry.item);
    const per = { ...per100 };
    for (const k of Object.keys(per) as (keyof Nutrients)[]) per[k] = (per100[k] * serving) / 100;
    return { id: entry.id, name: entry.item.name, unit: "serving", amount: num(entry.grams) / serving, per };
  }
  return { id: entry.id, name: entry.item.name, unit: entry.item.liquid ? "ml" : "g", amount: num(entry.grams), per: per100 };
}

/** The phone's `grams` for an amount typed on the screen for this entry. */
export function gramsFor(entry: NativeFoodEntry, amount: number): number {
  return isTotals(entry.item) ? amount * totalsServing(entry.item) : amount;
}

/** The local calendar day an entry was eaten on. */
export function entryDay(entry: Pick<NativeFoodEntry, "time">): string {
  return localDay(refToDate(entry.time));
}

/** Every day with something logged, each meal in the order it was eaten. */
export function dayLogs(entries: readonly NativeFoodEntry[]): Record<string, DayLog> {
  const out: Record<string, DayLog> = {};
  const sorted = entries.filter((e) => e && e.item && typeof e.time === "number").sort((a, b) => a.time - b.time);
  for (const e of sorted) {
    const day = entryDay(e);
    const log = (out[day] ??= { day, meals: { breakfast: [], lunch: [], dinner: [], snack: [] } });
    log.meals[MEALS.includes(e.meal) ? e.meal : "snack"].push(loggedFood(e));
  }
  return out;
}

// MARK: Foods

/** The built-in list is not the phone's USDA database, so its foods go to the phone under "web:<slug>". */
export const WEB_FOOD_PREFIX = "web:";

/** A food of the built-in list as a native FoodItem. */
export function nativeListFood(food: FoodItem): NativeFoodItem {
  const item: NativeFoodItem = { id: `${WEB_FOOD_PREFIX}${food.id}`, name: food.name, per100g: nativeNutrition(food.per100), servings: [] };
  if (food.liquid) item.liquid = true;
  return item;
}

/** Named servings with a positive weight, for picking portions in the food dialog. */
function namedServings(raw: NativeFoodItem["servings"] | undefined): FoodServing[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && typeof s.label === "string" && s.label.trim() !== "" && typeof s.grams === "number" && isFinite(s.grams) && s.grams > 0)
    .map((s) => ({ label: s.label.trim(), grams: s.grams }));
}

/** The dialog's food list: the built-in foods, then the person's own (`fuel.food`, ids "custom:…"). */
export function foodList(builtIn: readonly FoodItem[], own: readonly NativeFoodItem[]): FoodItem[] {
  const mine = own
    .filter((f) => f && typeof f.id === "string" && typeof f.name === "string")
    .map((f): FoodItem => {
      const servings = namedServings(f.servings);
      const brand = typeof f.brand === "string" && f.brand.trim() ? f.brand.trim() : undefined;
      return {
        id: f.id, name: f.name, liquid: f.liquid === true, per100: nutrientsOf(f.per100g), own: true,
        ...(brand ? { brand } : {}), ...(servings.length ? { servings } : {}),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...builtIn, ...mine];
}

// MARK: The screen → entries

const MEAL_CLOCK: Record<MealKey, [hour: number, minute: number]> = { breakfast: [8, 0], lunch: [12, 30], snack: [15, 30], dinner: [19, 0] };

/** When a food added on `day` was eaten: now for today, else the meal's usual hour that day. Never after now. */
export function entryTime(day: string, meal: MealKey, now: Date): Date {
  if (day === localDay(now)) return now;
  const [y, m, d] = day.split("-").map(Number);
  const [hour, minute] = MEAL_CLOCK[meal];
  const at = new Date(y, m - 1, d, hour, minute, 0);
  return at.getTime() > now.getTime() ? now : at;
}

/** Where a food added on the screen came from. */
export type FoodOrigin =
  /** Picked from the dialog's list: the native item it stands for (a built-in food or one of the person's own). */
  | { from: "list"; item: NativeFoodItem }
  /** Estimated by AI from words or a photo: stored as "estimate:<UUID>" with source "estimate", never added to `fuel.food`. */
  | { from: "estimate" }
  /** Typed in with its own numbers. */
  | { from: "own" };

export interface NewEntry {
  entry: NativeFoodEntry;
  /** An own food to keep (`fuel.food`), when the person typed one in by weight or volume. */
  food?: NativeFoodItem;
}

/**
 * A food added on the screen as a native FoodEntry. A list food keeps its item and logs the grams or ml typed.
 * An AI estimate is stored as "estimate:<UUID>" with `source: "estimate"` and never written to `fuel.food`.
 * Typed-in numbers per 100 g/ml make an own food ("custom:<UUID>", its serving the amount logged). Typed-in numbers
 * per serving have no weight: they are stored as the phone stores totals ("quick:<UUID>", a 100 g "serving", 100 g × the count),
 * so the phone shows the same calories.
 */
export function newEntry(args: { id: string; itemId: string; day: string; meal: MealKey; food: LoggedFood; origin: FoodOrigin; now: Date }): NewEntry {
  const { id, itemId, day, meal, food, origin, now } = args;
  const base = { id, time: dateToRef(entryTime(day, meal, now)), meal, version: 1 };
  if (origin.from === "list" && food.unit !== "serving") {
    const source: NativeFoodSource = origin.item.id.startsWith("custom:") ? "manual" : "search";
    return { entry: { ...base, item: origin.item, grams: food.amount, source } };
  }
  if (origin.from === "estimate") {
    const grams = food.unit === "serving" ? 100 * food.amount : food.amount;
    const serving = food.unit === "serving" ? 100 : food.amount;
    const item: NativeFoodItem = { id: `estimate:${itemId}`, name: food.name, per100g: nativeNutrition(food.per), servings: [{ label: "", grams: serving }] };
    if (food.unit === "ml") item.liquid = true;
    return { entry: { ...base, item, grams, source: "estimate" } };
  }
  if (food.unit === "serving") {
    const item: NativeFoodItem = { id: `quick:${itemId}`, name: food.name, per100g: nativeNutrition(food.per), servings: [{ label: "", grams: 100 }] };
    return { entry: { ...base, item, grams: 100 * food.amount, source: "manual" } };
  }
  const item: NativeFoodItem = { id: `custom:${itemId}`, name: food.name, per100g: nativeNutrition(food.per), servings: [{ label: "", grams: food.amount }] };
  if (food.unit === "ml") item.liquid = true;
  return { entry: { ...base, item, grams: food.amount, source: "manual" }, food: item };
}

/** An entry with a new amount and/or meal slot, one version on. Everything else stays as the phone wrote it. Null when the amount isn't above zero. */
export function withEdit(entry: NativeFoodEntry, next: { amount: number; meal?: MealKey }): NativeFoodEntry | null {
  if (!(next.amount > 0) || !isFinite(next.amount)) return null;
  const meal = next.meal && MEALS.includes(next.meal) ? next.meal : entry.meal;
  return { ...entry, meal, grams: gramsFor(entry, next.amount), version: num(entry.version) + 1 };
}

/** An entry with a new amount, one version on. Everything else stays as the phone wrote it. Null when the amount isn't above zero. */
export function withAmount(entry: NativeFoodEntry, amount: number): NativeFoodEntry | null {
  return withEdit(entry, { amount });
}

/**
 * `entries` eaten again on `day` (FoodEntry.copies in FoodLog.swift): the same foods, amounts and meals, each at its
 * own time of day but never later than `now`. Those that would be later are logged in the seconds just before now,
 * one second apart in their order.
 */
export function copyEntries(entries: readonly NativeFoodEntry[], day: string, now: Date, newId: () => string): NativeFoodEntry[] {
  const [y, m, d] = day.split("-").map(Number);
  const start = new Date(y, m - 1, d);
  const latest = Math.max(now.getTime(), start.getTime());
  const times = [...entries].sort((a, b) => a.time - b.time).map((entry) => {
    const clock = refToDate(entry.time);
    return { entry, at: new Date(y, m - 1, d, clock.getHours(), clock.getMinutes(), clock.getSeconds()).getTime() };
  });
  const late = times.filter((t) => t.at > latest).length;
  let lateIndex = 0;
  return times.map(({ entry, at }) => {
    let time = at;
    if (at > latest) {
      time = Math.max(start.getTime(), latest + (lateIndex - late) * 1000);
      lateIndex += 1;
    }
    return { id: newId(), time: dateToRef(new Date(time)), meal: entry.meal, item: entry.item, grams: entry.grams, source: entry.source, version: 1 };
  });
}

// MARK: Targets and burn

const FUEL_GOALS: readonly NativeFuelGoal[] = ["lose", "maintain", "gain", "custom"];
const FUEL_SEXES: readonly NativeFuelSex[] = ["male", "female", "unspecified"];
const MACRO_UNITS: readonly NativeMacroUnit[] = ["grams", "perKg", "percent", "per1000Kcal"];
const MACRO_KEYS: readonly FuelNutrient[] = ["protein", "carbs", "fat", "fiber"];

/** Whether a synced profile holds the numbers the targets need. */
export function usableProfile(profile: NativeFuelProfile | undefined): profile is NativeFuelProfile {
  return profile != null && profile.weightKg > 0 && profile.heightCm > 0 && typeof profile.age === "number" && isFinite(profile.age);
}

/**
 * Builds a phone-compatible `fuel.profile` body from desktop edits, snapping any custom macro targets and clamping
 * `customKcal` onto the phone's rules while preserving unknown fields from `existing`. Null when required numbers are invalid.
 */
export function buildFuelProfile(existing: NativeFuelProfile | undefined, input: NativeFuelProfile): NativeFuelProfile | null {
  if (!(input.weightKg > 0) || !isFinite(input.weightKg) || !(input.heightCm > 0) || !isFinite(input.heightCm)) return null;
  if (!isFinite(input.age) || input.age < 1 || input.age > 120) return null;
  const goal: NativeFuelGoal = FUEL_GOALS.includes(input.goal) ? input.goal : "maintain";
  const sex: NativeFuelSex = FUEL_SEXES.includes(input.sex) ? input.sex : "unspecified";
  const out: NativeFuelProfile = {
    ...(existing ?? {}),
    weightKg: input.weightKg,
    heightCm: input.heightCm,
    age: Math.round(input.age),
    sex,
    goal,
  };
  if (goal === "custom") {
    out.customKcal = Math.round(customTarget({ customKcal: input.customKcal ?? existing?.customKcal }));
  } else {
    delete out.customKcal;
  }
  if (typeof input.usesWeighIns === "boolean") out.usesWeighIns = input.usesWeighIns;
  const macros: NativeFuelMacros = {};
  for (const key of MACRO_KEYS) {
    const m = input.macros?.[key];
    if (m && MACRO_UNITS.includes(m.unit) && typeof m.value === "number" && isFinite(m.value)) {
      macros[key] = { unit: m.unit, value: snapped(m.value, key, m.unit) };
    }
  }
  if (Object.keys(macros).length) out.macros = macros;
  else delete out.macros;
  return out;
}

/** The phone's targets for a day with `activeKcal`, in the screen's units. Sugar and cholesterol have no limit on the phone. */
export function targetsFor(profile: NativeFuelProfile, activeKcal: number): Targets {
  const t = fuelTargets(profile, activeKcal);
  return { kcal: t.kcal, protein: t.proteinG, carbs: t.carbsG, fat: t.fatG, fiber: t.fiberG, satFat: t.saturatedFatG ?? undefined, sodium: t.sodiumMg };
}

export interface DayBurnExtras {
  watch?: WatchStateBody;
  activities?: readonly NativeActivity[];
  /** Converts a RefDate to YYYY-MM-DD in the athlete's local time zone; defaults to this runtime's local calendar. */
  dayOfRef?: (ref: RefDate) => string;
}

/**
 * Active kilocalories burned on each day with energy data:
 * 1. `health.day.calories` from the watch, paired phone or COROS MCP (already active kcal).
 * 2. `watch.state.today.calories` for the watch's last sync day when newer/higher than `health.day`.
 * 3. Sum of positive `activity.calories` when a day has no daily reading yet or when recorded workouts exceed a stale daily reading.
 */
export function activeKcalByDay(days: readonly NativeDayVitals[], extras?: DayBurnExtras): Record<string, number> {
  const out: Record<string, number> = {};
  const toDay = extras?.dayOfRef ?? ((ref: RefDate) => localDay(refToDate(ref)));
  for (const v of days) {
    if (!v?.day || typeof v.calories !== "number" || !isFinite(v.calories)) continue;
    out[calendarDayKey(v.day)] = Math.max(0, v.calories);
  }
  const watch = extras?.watch;
  if (watch && typeof watch.syncedAt === "number" && isFinite(watch.syncedAt) && typeof watch.today?.calories === "number" && isFinite(watch.today.calories)) {
    const day = toDay(watch.syncedAt);
    const active = Math.max(0, watch.today.calories);
    out[day] = out[day] == null ? active : Math.max(out[day], active);
  }
  if (extras?.activities?.length) {
    const byDay: Record<string, number> = {};
    for (const a of extras.activities) {
      if (typeof a?.start !== "number" || !isFinite(a.start) || typeof a.calories !== "number" || !isFinite(a.calories) || a.calories <= 0) continue;
      const day = toDay(a.start);
      byDay[day] = (byDay[day] ?? 0) + a.calories;
    }
    for (const [day, sum] of Object.entries(byDay)) {
      const active = Math.round(sum);
      if (active > 0) out[day] = out[day] == null ? active : Math.max(out[day], active);
    }
  }
  return out;
}

/**
 * A day's calories split as Fuel's targets count them: `resting` for the whole day, plus active calories on top.
 * Only for days with active calorie data.
 */
export function dayBurns(days: readonly NativeDayVitals[], resting: number, extras?: DayBurnExtras): Record<string, DayBurn> {
  const out: Record<string, DayBurn> = {};
  for (const [day, active] of Object.entries(activeKcalByDay(days, extras))) {
    out[day] = { resting, active };
  }
  return out;
}

export interface FuelItems {
  entries: readonly NativeFoodEntry[];
  ownFoods: readonly NativeFoodItem[];
  profile: NativeFuelProfile | undefined;
  /** kcal a day at rest from `view.body`, used for the burn split only when there is no profile to work it out from. */
  bodyRestingKcal: number | undefined;
  days: readonly NativeDayVitals[];
  watch?: WatchStateBody;
  activities?: readonly NativeActivity[];
  builtIn: readonly FoodItem[];
}

/** The Fuel screen from synced items. Nothing here comes from the sample athlete. */
export function fuelFromItems(items: FuelItems, now: Date): FuelData {
  const profile = usableProfile(items.profile) ? items.profile : undefined;
  const resting = profile ? restingKcal(profile) : typeof items.bodyRestingKcal === "number" ? Math.round(items.bodyRestingKcal) : null;
  const burn = resting == null ? {} : dayBurns(items.days, resting, { watch: items.watch, activities: items.activities });
  const targetsByDay: Record<string, Targets> = {};
  if (profile) for (const [day, b] of Object.entries(burn)) targetsByDay[day] = targetsFor(profile, b.active);
  return {
    sampleDay: localDay(now),
    targets: profile ? targetsFor(profile, 0) : null,
    profile: profile ?? null,
    targetsByDay,
    logs: dayLogs(items.entries),
    burn,
    restingKcal: null,
    notes: {},
    foods: foodList(items.builtIn, items.ownFoods),
  };
}
