/**
 * The sample athlete's readings for the parts of the Running and Riding pages its activity list can't fill (it has no
 * recordings or kept history), copied from the C-LINK redesign canvas. Only the sample athlete's pages show them
 * (src/data/sample/sports.ts); an athlete's own pages never do. Functions, so the words come in the app's language
 * at the time they are shown.
 */
import type { LineChart, RidePage } from "@/data/sports";
import { t } from "@/lib/i18n";
import { thousands } from "@/lib/format";
import { dayMonthOf } from "@/lib/sports";
import { distance, height, heightIn, heightUnit } from "@/lib/units";

/** A climbing rate, metres an hour, in the shown unit: 645 m/h or 2,116 ft/h. */
const rate = (metres: number): string => `${thousands(heightIn(metres))} ${heightUnit()}/h`;

/** A day of the sample's six weeks, as the charts write it ("8 Oct"). The year doesn't show. */
const on = (month: number, day: number): string => dayMonthOf(new Date(2026, month - 1, day));
const sixWeeks = (): string[] => [on(10, 8), on(10, 29), on(11, 19)];

export function samplePredictionTrend(): LineChart {
  return {
    values: [2750, 2744, 2738, 2730, 2721, 2712], marks: ["45:12", "45:31", "45:50"], dates: sixWeeks(), flip: true,
    label: t("Sample data: a 10K prediction over six weeks, falling from 45:50 on {date} to 45:12. Faster is higher.", { date: on(10, 8) }),
  };
}

export function sampleBiggestClimb(): NonNullable<Extract<RidePage["climb"], { headline: string }>["biggest"]> {
  return {
    title: t("{height} up in {time}", { height: height(412), time: "38:20" }), detail: t("{distance} at {grade}", { distance: distance(6400, 1), grade: "6.4%" }), tag: "Cat 2",
    rate: t("On climbs like it: {now} against {before} before, {percent}% faster.", { now: rate(645), before: rate(608), percent: 6 }),
  };
}
