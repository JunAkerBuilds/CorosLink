// Coach's tools on the web: what the model may call, and what each call does. Pure: everything a tool reads is
// in the `ToolContext` handed in, which the server fills with the signed-in athlete's own items and nothing else.
// No tool writes. The "propose" tools make a card; the card's own button does the writing, in the browser, after
// the athlete says so. Names, formats and result wording follow the phone Coach (CorosKit PhoneCoach.swift)
// wherever the phone has the same tool.
import type { BriefCard, CoachBlock, CoachSource, DebriefCard, NoteLine, QuestionCard } from "@/data/coach";
import type { HubExercise, HubSavedWorkout, HubSport } from "@/data/hub";
import type { SavedWorkout } from "@/data/workouts";
import { expand, type Sport } from "@/lib/workout";
import { compareCard, fuelCard, fuelTargetsOn, planCheckCard, recapCard, todayCard, trendCard } from "./cards";
import { msg, t, tx } from "@/lib/i18n";
import { finite, isDay, quoted, shiftDay, shownDay, today, type AthleteItems, type Clock } from "./items";
import { healthCard, HEALTH_KINDS } from "./healthCards";
import { findEntry, parsePlanChange, planCard, planTarget, type PlanOp } from "./plan";
import { addToDraft, findPlan, listPlansText, planEdit, readPlanText, type DraftWorkout, type MadeWorkout, type PlanBrief, type PlanDraft } from "./plans";
import { activityRange, findActivity, profileText, readActivities, readActivity, readCalendar, readFuel, readHealth, readStreams, readStrength, readTraining, type PlanEntry } from "./read";
import { listSimilar, readBestEfforts, readComparison, readIntervals, readStrengthProgress, readTrend, readZones, CARD_TRENDS, TREND_METRICS } from "./analysis";
import { intervalsCard } from "./intervalsCard";
import { liftHistory } from "./strengthCard";
import { loadCard } from "./loadCard";
import { liftsCard } from "./liftCard";
import { bestsCard } from "./bestsCard";
import { OUTLOOK_DISTANCES, outlookCard, outlookText } from "./outlookCard";
import { musclesCard } from "./musclesCard";
import { zonesCard, zonesSummary } from "./zonesCard";
import { routesCard, routesText } from "./routesCard";
import { zonesFromPhone, type AthleteZones } from "./zones";
import { inUnits, type Units } from "@/lib/units";
import { catalogFacts } from "./catalogAnatomy";
import { bodyweightNote, describeBuilderWorkout, describeHubWorkout, pacingFor, parseWorkout, searchExercises, weightOnBodyweight, workoutCard, type CoachWorkout } from "./workout";

export interface ToolDef { name: string; description: string; input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] } }

const DATE = { type: "string", description: "YYYY-MM-DD" };
const READ = { type: "string", description: "One sentence the card ends on: what these numbers mean for this athlete. No new numbers." };
const TITLE = { type: "string", description: "The card's headline, under 60 characters." };

/** The phone Coach's WORKOUT, with the sports and step ends the web can plan. */
const WORKOUT = {
  type: "object", description: "WORKOUT, in the format the instructions give.",
  properties: {
    name: { type: "string" }, sport: { type: "string", enum: ["run", "trailRun", "bike", "swim", "strength", "hyrox", "xcSki", "indoorClimb", "bouldering"] }, description: { type: "string" },
    gradeSystem: { type: "string", enum: ["yds", "french", "uiaa", "ewbank", "vScale", "font"] },
    blocks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          repeats: { type: "integer" },
          steps: {
            type: "array",
            items: {
              type: "object",
              properties: {
                kind: { type: "string", enum: ["warmup", "training", "rest", "cooldown"] }, target: { type: "string", enum: ["time", "distance", "open", "reps", "load", "hrRecovery", "elevationGain", "routes"] },
                seconds: { type: "number" }, meters: { type: "number" }, count: { type: "integer" }, load: { type: "integer" }, bpm: { type: "integer" }, exercise: { type: "string" }, sets: { type: "integer" },
                restSeconds: { type: "number" }, name: { type: "string" },
                intensity: {
                  type: "object",
                  properties: {
                    kind: { type: "string", enum: ["none", "heartRate", "pace", "power", "speed", "cadence", "stroke", "bodyweight", "weight", "rpe", "grade"] },
                    low: { type: "number" }, high: { type: "number" }, grade: { type: "string" }, gradeOffset: { type: "integer" }, gradeSystem: { type: "string", enum: ["yds", "french", "uiaa", "ewbank", "vScale", "font"] }, stroke: { type: "string", enum: ["freestyle", "breaststroke", "backstroke", "butterfly", "mix", "individualMedley", "drills"] },
                  },
                  required: ["kind"],
                },
              },
              required: ["kind", "target"],
            },
          },
        },
        required: ["steps"],
      },
    },
  },
  required: ["name", "sport", "blocks"],
};

const obj = (properties: Record<string, unknown>, required: string[] = []): ToolDef["input_schema"] => ({ type: "object", properties, required });

export const TOOLS: readonly ToolDef[] = [
  { name: "read_profile", description: "The athlete's profile: the sports they do, thresholds (pace, heart rate, FTP, VO2max), body numbers, fitness and form, predictions, bests, their watch, and what they asked you to remember.", input_schema: obj({}) },
  { name: "read_activities", description: "Recorded activities in a date range (default the last 14 days; any range back to the first activity on this computer, which the answer names), newest first: start, name, sport, distance, time, pace or speed, heart rate, load, and the id. A long list comes a page at a time: the footer gives before_id for the next, older page. With group_by, totals per week, month or year instead (count, distance, time, time-weighted pace and heart rate, load, climb), the short way to read months or years of history. Use an id with read_training activity for laps, or read_activity_streams for the detail along the way.", input_schema: obj({ start_date: { ...DATE, description: "First day, YYYY-MM-DD. Leave out to count days back from end_date." }, end_date: { ...DATE, description: "Last day, YYYY-MM-DD; default today." }, days: { type: "integer", description: "Without start_date: how many days back from end_date." }, sport: { type: "string", description: "run, walk, hike, ride, swim, strength or other; leave out for all." }, group_by: { type: "string", enum: ["week", "month", "year"], description: "Totals per period instead of one line per activity." }, limit: { type: "integer", description: "Most activities per page, 1–60; default 40." }, before_id: { type: "string", description: "Next page: the id the last page's footer gave, with the same range and sport." } }) },
  { name: "read_training", description: "C-LINK's analysis of a topic: load (acute, chronic, ratio, readiness), fitness (fitness, fatigue, form now and weeks back), week (each of the last six weeks), records (personal bests), predictions (race predictions), activity (one, by activity_id from read_activities, with laps and heart rate zones, and a pool swim's lengths: pace, SWOLF, strokes and the sets swum), strength (gym workouts set by set), muscles (fatigue per muscle).", input_schema: obj({ topic: { type: "string", enum: ["load", "fitness", "week", "records", "predictions", "activity", "strength", "muscles", "all"] }, activity_id: { type: "string" } }, ["topic"]) },
  { name: "read_activity_streams", description: "One activity's recorded detail along the way, from its FIT file: pace or speed, heart rate, cadence, power and elevation, row by row with distance and elapsed time. By default the whole activity in about 60 rows; give a part (from_km/to_km or from_minute/to_minute) and more points for finer rows, down to every stored sample. For pacing, drift, intervals, how heart rate answered a hill.", input_schema: obj({ activity_id: { type: "string" }, from_km: { type: "number" }, to_km: { type: "number" }, from_minute: { type: "number" }, to_minute: { type: "number" }, points: { type: "integer", description: "Rows, 1–300; default 60." } }, ["activity_id"]) },
  { name: "read_activity_comparison", description: "Two to six recorded activities side by side, oldest first: pace or speed, heart rate, cadence, power, climb, load, metres per heartbeat (aerobic efficiency), pace at the same heart rate, heart rate drift (decoupling), whether they share a route, and splits (default every 1 km on foot, 5 km on a bike, 100 m swimming) with pace and heart rate for each. For \"how did this compare with last time\", the same route or workout over months, progress between two races. Find the ids with read_activities or list_similar_activities.", input_schema: obj({ activity_ids: { type: "array", items: { type: "string" }, description: "2 to 6 activity ids." }, split_km: { type: "number", description: "Split length in km, e.g. 0.4, 1, 5." } }, ["activity_ids"]) },
  { name: "list_similar_activities", description: "Past activities like one activity, newest first, each with its efficiency, pace and heart rate against it: the same route (from the GPS track), else about the same distance (within 10%) or the same name. For \"am I faster on this loop than in spring?\" or picking ones to compare.", input_schema: obj({ activity_id: { type: "string" }, match: { type: "string", enum: ["auto", "route", "distance"], description: "auto (default): route when it has GPS, else distance and name." }, limit: { type: "integer", description: "1–30; default 12." } }, ["activity_id"]) },
  { name: "read_trend", description: "One metric across the whole history (or a range), per week, month or year, newest first, with the change from first to last: efficiency (metres per heartbeat, average pace and heart rate, and pace at one heart rate: is the same effort getting faster?), decoupling (heart rate drift over long efforts, from streams), cadence, long_run (the longest each period and its share of the volume), load_vs_health (training load per period against overnight HRV, resting heart rate and sleep, with how strongly they move together and what followed the hardest periods). with_health adds HRV, resting heart rate and sleep to the other metrics. For volume totals use read_activities with group_by.", input_schema: obj({ metric: { type: "string", enum: [...TREND_METRICS] }, sport: { type: "string", description: "run (default), walk, hike, ride, swim, strength, other, or all. load_vs_health defaults to all." }, start_date: { ...DATE, description: "First day; default the first activity on this computer." }, end_date: DATE, days: { type: "integer", description: "Instead of start_date: days back from end_date." }, group_by: { type: "string", enum: ["week", "month", "year"], description: "Default week for up to 6 months, else month." }, at_hr: { type: "number", description: "efficiency: the heart rate to give pace at; default the range's mean." }, min_minutes: { type: "number", description: "Leave out shorter activities (default 15, decoupling 30)." }, with_health: { type: "boolean" } }, ["metric"]) },
  { name: "read_best_efforts", description: "Best efforts found in the stored streams of every activity in a range (default the whole history), top few each, one per activity, with pace, heart rate and the activity: fastest 400 m, 1 km, mile, 5 km, 10 km, half and marathon on foot; best 1, 5, 20 and 60 minute power and 10/20/40 km on a bike; 100 m to 1500 m swimming. Or any distances_m or durations_s. With activity_id, the bests inside that one activity. The watch's own personal bests are in read_training records.", input_schema: obj({ sport: { type: "string", description: "run (default), walk, hike, ride, swim or other." }, start_date: DATE, end_date: DATE, days: { type: "integer" }, distances_m: { type: "array", items: { type: "number" }, description: "Distances in metres, up to 10." }, durations_s: { type: "array", items: { type: "number" }, description: "Durations in seconds, up to 10: best power on a bike with a power meter, else best distance." }, top: { type: "integer", description: "1–10; default 3." }, activity_id: { type: "string" } }) },
  { name: "read_intervals", description: "The work and rest inside one session: the workout steps the watch recorded, then each hard rep found in the speed (or power) stream with its time, distance, pace, heart rate and the easy stretch after it, the warm-up and cool-down, and how the first and last reps compare (fade, heart rate creep). For interval sessions, tempo blocks, fartleks.", input_schema: obj({ activity_id: { type: "string" }, min_seconds: { type: "number", description: "Shortest rep or rest that counts; default 30." } }, ["activity_id"]) },
  { name: "read_zones", description: "Time in heart rate zones over a period (default the last 28 days): each zone's time and share, the easy (Z1–2) / middle (Z3) / hard (Z4+) split, and with group_by the same per week, month or year. From the watch's zone times per activity, or a heart rate stream sorted into the zones.", input_schema: obj({ start_date: DATE, end_date: DATE, days: { type: "integer" }, sport: { type: "string", description: "run, walk, hike, ride, swim, strength or other; leave out for all." }, group_by: { type: "string", enum: ["week", "month", "year"] } }) },
  { name: "read_strength_progress", description: "Strength progress from the gym log (default the whole log): per exercise the sessions, estimated one-rep max (Epley) first, last and best, the last top set, and volume per session. Without exercise, the most-logged exercises a line each; with exercise (a name or part of one), those session by session.", input_schema: obj({ exercise: { type: "string" }, start_date: DATE, end_date: DATE, days: { type: "integer" }, limit: { type: "integer", description: "Exercises without exercise, 1–40; default 15." } }) },
  { name: "read_health", description: "Health numbers day by day (default the last 30 days, at most 400): sleep (time asleep, score, stages, last night), hrv (overnight, with the usual range), resting_hr, stress, steps, energy (today's 0–100 level and what charged or drained it), all.", input_schema: obj({ metric: { type: "string", enum: ["sleep", "hrv", "resting_hr", "stress", "steps", "energy", "all"] }, days: { type: "integer" } }, ["metric"]) },
  { name: "list_calendar", description: "The calendar between two days (at most 62): what is planned (the COROS calendar when Training Hub is connected, workouts saved on this computer, gym routines put on a day) with each entry's id, and what was recorded. Default 7 days back to 14 ahead.", input_schema: obj({ start_date: DATE, end_date: DATE }) },
  { name: "read_fuel", description: "Food from the Fuel page on one day (default today): calories and macros eaten, the day's target, what is left, energy burned, and each food logged.", input_schema: obj({ date: DATE }) },
  { name: "list_saved_workouts", description: "The athlete's saved workouts: gym routines in C-LINK with their folders, and the COROS workout library when Training Hub is connected. Each line: id (routine-… or coros-…), name, where, sport, shape. With query, only the ones whose name holds it.", input_schema: obj({ query: { type: "string", description: "A workout name or part of one." } }) },
  { name: "read_saved_workout", description: "One saved workout's real content: every exercise with its sets, or every step with its length and target.", input_schema: obj({ workout: { type: "string", description: "The saved workout's id from list_saved_workouts." } }, ["workout"]) },
  { name: "read_workout", description: "One planned calendar workout's steps as they are now, with lengths, targets and repeats. Read it before changing it with propose_workout_change.", input_schema: obj({ entry: { type: "string", description: "The entry id from list_calendar." }, date: DATE, name: { type: "string", description: "Instead of entry: the workout's day and exact name." } }) },
  { name: "search_exercises", description: "COROS's strength exercise list, searched by the words you send: movements, muscles or equipment, several at once (\"squat, barbell, hamstrings\"). Each result shows its equipment, then the muscles COROS lists for it: the main ones, then after · the others it involves. These are what COROS's muscle map shows. Pick the exercise whose equipment matches what the athlete will use (a loaded squat is a barbell or dumbbell squat, not bodyweight Squats). Call it before any strength or HYROX workout and use the names exactly as returned, without what is in brackets.", input_schema: obj({ query: { type: "string", description: "Movements or muscles, e.g. 'squat, lunge, hamstrings'." } }, ["query"]) },
  { name: "show_workout_recap", description: "Card: how one recorded workout went, with its route, key numbers and pace per kilometre under heart rate. Optionally mark a block of kilometres (a tempo block, the fast finish).", input_schema: obj({ activity_id: { type: "string" }, block_from_km: { type: "integer", description: "First kilometre of the block to mark, counting from 1." }, block_to_km: { type: "integer" }, read: READ }, ["activity_id"]) },
  { name: "show_comparison", description: "Card: two recorded workouts side by side, with what changed and pace per kilometre for both.", input_schema: obj({ before_activity_id: { type: "string" }, after_activity_id: { type: "string" }, read: READ }, ["before_activity_id", "after_activity_id"]) },
  { name: "show_route_history", description: "Card: every time the athlete did the same route as one activity (from list_similar_activities), each as a dot over time, faster higher, with pace or metres per heartbeat, and the two or three that matter listed with pace and heart rate. For \"am I getting faster on this loop?\". Its Compare two button asks you to compare the newest with the one before it: then use show_comparison.", input_schema: obj({ activity_id: { type: "string" }, match: { type: "string", enum: ["auto", "route", "distance"], description: "auto (default): the same GPS route when there is one, else distance and name." }, limit: { type: "integer", description: "Most activities on the card, 2–30; default 12." }, title: TITLE, read: READ }, ["activity_id"]) },
  { name: "show_intervals", description: "Card: the reps inside one session as read_intervals finds them, one bar each with its time (same-distance reps) or pace and its peak heart rate, with the average rep, the fade from first to last rep and heart rate creep.", input_schema: obj({ activity_id: { type: "string" }, min_seconds: { type: "number", description: "Shortest rep or rest that counts; default 30." }, title: TITLE, read: READ }, ["activity_id"]) },
  { name: "show_trend", description: "Card: one metric over time. Health (hrv, resting_hr, sleep, sleep_score): night by night over the last 90 days against the athlete's usual range. Training, as read_trend works them out (efficiency: pace at one heart rate, faster up; decoupling; cadence; long_run): per week, month or year over the range, with the first and last period and the change.", input_schema: obj({ metric: { type: "string", enum: ["hrv", "resting_hr", "sleep", "sleep_score", ...CARD_TRENDS] }, mark_date: { ...DATE, description: "Health: a day to mark on the chart, YYYY-MM-DD." }, sport: { type: "string", description: "Training: run (default), walk, hike, ride, swim, other, or all." }, start_date: { ...DATE, description: "Training: first day; default the first activity on this computer." }, end_date: DATE, days: { type: "integer", description: "Training, instead of start_date: days back from end_date." }, group_by: { type: "string", enum: ["week", "month", "year"], description: "Training: default week for up to 6 months, else month." }, at_hr: { type: "number", description: "efficiency: the heart rate to give pace at; default the range's mean." }, min_minutes: { type: "number", description: "Training: leave out shorter activities (default 15, decoupling 30)." }, title: TITLE, read: READ }, ["metric"]) },
  { name: "show_load", description: "Card: fitness and fatigue day by day over the last weeks, with form (fitness − fatigue) between them and the acute:chronic load ratio. For \"am I building or overdoing it?\"", input_schema: obj({ weeks: { type: "integer", description: "How many weeks back, 2–26; default 8." }, title: TITLE, read: READ }) },
  { name: "show_lift_progress", description: "Card: estimated one-rep max (Epley) session by session from the gym log, the numbers read_strength_progress reads (default the whole log). Without exercise, the most-logged lifts a row each with the latest and the change from first to last; with exercise (a name or part of one), that lift as one bigger chart. Bodyweight lifts show the load added.", input_schema: obj({ exercise: { type: "string" }, start_date: DATE, end_date: DATE, days: { type: "integer" }, limit: { type: "integer", description: "Lifts without exercise, 1–12; default 6." }, title: TITLE, read: READ }) },
  { name: "show_best_efforts", description: "Card: the fastest 1 km, 5 km, 10 km, half and marathon on foot (1, 5, 20 and 60 minute power on a bike; 100, 400 and 1500 m swimming) of a range, found in the streams, beside the all-time bests from the streams and the watch's records, marking each new personal best. Default range: this year so far.", input_schema: obj({ sport: { type: "string", description: "run (default), walk, hike, ride, swim or other." }, start_date: DATE, end_date: DATE, days: { type: "integer" }, title: TITLE, read: READ }) },
  { name: "show_race_outlook", description: "Card: the phone's race prediction for one distance against the race the athlete is training for, with the other predicted distances. Send the race, its day and the goal time when the athlete told you them (remembered facts); leave out what you don't know, never guess.", input_schema: obj({ distance: { type: "string", enum: Object.keys(OUTLOOK_DISTANCES) }, race_name: { type: "string", description: "The race's name, e.g. Lisbon Half." }, race_date: DATE, goal_time: { type: "string", description: "The athlete's goal time, h:mm:ss." }, title: TITLE, read: READ }, ["distance"]) },
  { name: "show_zones", description: "Card: time in heart rate zones over a period (default the last 28 days) as the easy (Z1–2) / middle (Z3) / hard (Z4+) split, with one bar a week. The same numbers as read_zones.", input_schema: obj({ start_date: DATE, end_date: DATE, days: { type: "integer" }, sport: { type: "string", description: "run, walk, hike, ride, swim, strength or other; leave out for all." }, title: TITLE, read: READ }) },
  { name: "show_today", description: "Card: how today looks, with sleep, HRV, Energy, readiness, form, resting heart rate, load and what is planned.", input_schema: obj({ title: TITLE, read: READ }) },
  { name: "show_health_card", description: "Card for one health number, drawn from what the phone synced: readiness (score, why, seven mornings, the three parts moving it most), resting_hr (last night against the usual band, 30 nights), stress (the day's average and its COROS level, seven days), daily_activity (steps, exercise minutes and active kcal against the watch's daily goals, seven days of steps), body (weight and its 90-day change, body fat, lean mass, body age) or sleep_night (one night: time asleep, bed to wake, score, the stages; date picks the night by the day it ended). When the phone is a few days behind, the card shows the latest day it sent, under that day's date. Use it when one of these numbers answers the question.", input_schema: obj({ kind: { type: "string", enum: [...HEALTH_KINDS] }, date: DATE, title: TITLE, read: READ }, ["kind"]) },
  { name: "get_plan_compliance", description: "Card: planned against done for one week, day by day, with what was skipped. A planned workout counts as done when an activity of the same sport was recorded that day.", input_schema: obj({ week_of: { ...DATE, description: "Any day of the week, YYYY-MM-DD; default this week." }, title: TITLE, read: READ }) },
  { name: "show_muscles", description: "Card: each muscle group's fatigue from the phone with the Strength page's state (ready, recovering, overdue), most tired first, with a button that asks you for a workout for the fresh ones.", input_schema: obj({ title: TITLE, read: READ }) },
  { name: "show_fuel", description: "Card: today's food against the target, with what is left of each macro. With meal, it also offers one meal idea the athlete can log with a button; nothing is logged until they press it.", input_schema: obj({ title: TITLE, read: READ, meal: { type: "object", properties: { slot: { type: "string", enum: ["breakfast", "lunch", "dinner", "snack"] }, name: { type: "string" }, kcal: { type: "number" }, protein_g: { type: "number" }, carbs_g: { type: "number" }, fat_g: { type: "number" } }, required: ["slot", "name", "kcal", "protein_g", "carbs_g", "fat_g"] } }) },
  { name: "propose_workout", description: "Card that adds one workout to a day once the athlete approves. Send either workout (a new one, written out) or saved_workout (a saved workout's id from list_saved_workouts, put on the card exactly as saved). With Training Hub connected it goes on the COROS calendar and to the watch, and the card can also save it to the COROS workout library; without it, a run, ride, swim or gym workout is saved on this computer's calendar.", input_schema: obj({ date: DATE, workout: WORKOUT, saved_workout: { type: "string", description: "Instead of workout: a saved workout's id (routine-… or coros-…)." }, note: { type: "string", description: "One sentence: why this workout, now." } }, ["date"]) },
  { name: "propose_workout_change", description: "Card that replaces a planned workout's steps and name once the athlete approves, keeping its day. Read it first with read_workout, then send the whole workout as it should be. A gym routine from the phone can't be rewritten here.", input_schema: obj({ entry: { type: "string", description: "The entry id from list_calendar." }, date: DATE, name: { type: "string", description: "Instead of entry: the workout's day and exact name." }, workout: WORKOUT, note: { type: "string", description: "One sentence: what changed and why." } }, ["workout"]) },
  { name: "propose_training_plan", description: "Card that puts several workouts on the calendar once the athlete approves: each on its own day. Up to 28 workouts per card; a longer plan goes up a week or two at a time, one call per chunk. Leave rest days out.", input_schema: obj({ name: { type: "string", description: "Short plan name." }, overview: { type: "string", description: "One or two sentences: the goal and how the weeks build." }, start_date: DATE, workouts: { type: "array", items: { type: "object", properties: { day: { type: "integer", description: "Day of the plan; 1 is start_date." }, workout: WORKOUT, saved_workout: { type: "string", description: "Instead of workout: a routine id from list_saved_workouts." } }, required: ["day"] } } }, ["name", "start_date", "workouts"]) },
  { name: "list_plans", description: "The athlete's saved training plans (Library › Plans), with ids, weeks, workouts and phases. The one open in the plan editor is marked OPEN.", input_schema: obj({}) },
  { name: "read_plan", description: "One saved plan week by week: every workout and rest day with its date, weekday, minutes, load and entry id. Read it before proposing edits. Without plan, the one open in the editor.", input_schema: obj({ plan: { type: "string", description: "The plan id from list_plans." } }) },
  { name: "propose_plan_edit", description: "Card with changes to a saved plan, applied once the athlete approves (in the plan editor it changes the open plan; Undo puts it back). Only what you list changes: keep it to what they asked. Actions: move (entry → date, or week + weekday), remove (entry), replace (entry, workout), add (date or week + weekday, workout), add_week (after_week: 0 puts it first, leave out for the end; copy_week to copy one; recovery: true), remove_week (week), set_phases (phases: kind base/build/peak/taper/recovery/custom with start_week and end_week, the whole list), rename (name), set_goal (goal). Changes run in order, so add a week before adding workouts to it.", input_schema: obj({ plan: { type: "string", description: "The plan id; leave out for the open one." }, title: { type: "string", description: "Short title for the card." }, note: { type: "string", description: "One or two sentences: what changes and why." }, changes: { type: "array", items: { type: "object", properties: { action: { type: "string", enum: ["move", "remove", "replace", "add", "add_week", "remove_week", "set_phases", "rename", "set_goal"] }, entry: { type: "string" }, date: DATE, week: { type: "integer", description: "1-based." }, weekday: { type: "string", enum: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] }, workout: WORKOUT, after_week: { type: "integer" }, copy_week: { type: "integer" }, recovery: { type: "boolean" }, phases: { type: "array", items: { type: "object", properties: { kind: { type: "string" }, start_week: { type: "integer" }, end_week: { type: "integer" } } } }, name: { type: "string" }, goal: { type: "string" } }, required: ["action"] } } }, ["changes"]) },
  { name: "build_plan", description: "Builds a whole new multi-week plan as ONE saved plan for the athlete's Library (not the calendar). Send the plan in chunks of up to 28 workouts, one build_plan call per chunk with the same name, all in this one answer, until every week to the goal is covered; they join into one card the athlete saves or opens in the plan editor. Leave rest days out.", input_schema: obj({ name: { type: "string", description: "Short plan name, the same on every chunk, without week numbers." }, overview: { type: "string", description: "One or two sentences: the goal and how the weeks build." }, goal: { type: "string" }, start_date: DATE, weeks: { type: "integer", description: "How many weeks the whole plan has." }, workouts: { type: "array", items: { type: "object", properties: { day: { type: "integer", description: "Day of the plan; 1 is start_date." }, workout: WORKOUT }, required: ["day", "workout"] } } }, ["name", "start_date", "weeks", "workouts"]) },
  { name: "propose_plan_change", description: "Card that changes the calendar once the athlete approves: move a planned workout to another day, remove one, or add a saved gym routine to a day. Several changes go on one card. Name a workout by its date and exact name, or by its entry id from list_calendar.", input_schema: obj({ title: TITLE, note: { type: "string", description: "One sentence: why." }, changes: { type: "array", items: { type: "object", properties: { action: { type: "string", enum: ["move", "remove", "add_saved"] }, date: DATE, name: { type: "string", description: "The calendar workout's exact name." }, entry: { type: "string", description: "The entry id from list_calendar, instead of date and name." }, new_date: DATE, saved_workout: { type: "string", description: "For add_saved: a routine id from list_saved_workouts." } }, required: ["action"] } } }, ["changes"]) },
  { name: "write_workout_brief", description: "Card with a brief for a planned workout: a one-line goal, 2–4 concrete, checkable cues (\"keep HR under 150 on the climbs\", not \"run well\") and an optional fuel plan. It is saved when the athlete presses Save.", input_schema: obj({ date: DATE, name: { type: "string", description: "The planned workout's name." }, goal: { type: "string" }, cues: { type: "array", items: { type: "string" } }, fuel_plan: { type: "string" } }, ["date", "name", "goal", "cues"]) },
  { name: "log_workout_debrief", description: "Card recording how a past workout went, from what the athlete told you: feel 1–5, which cues they hit, fuelling, notes in their words. Never invent details.", input_schema: obj({ activity_id: { type: "string" }, feel: { type: "integer", minimum: 1, maximum: 5 }, feel_word: { type: "string", description: "One or two words for the feel: Strong, Flat, Heavy legs." }, cue_outcomes: { type: "array", items: { type: "object", properties: { cue: { type: "string" }, outcome: { type: "string", enum: ["hit", "missed"] } }, required: ["cue", "outcome"] } }, fueling_taken: { type: "string" }, notes: { type: "string", description: "What the athlete said, in their words." }, read: READ }, ["activity_id", "feel"]) },
  { name: "remember_fact", description: "Save one lasting fact about the athlete for later conversations (a goal race, an injury, the days they can train, equipment). The athlete sees each save and can forget it.", input_schema: obj({ fact: { type: "string", description: "One sentence." } }, ["fact"]) },
  { name: "request_coach_input", description: "Ask the athlete one necessary question with answer buttons, recommended choice first. At most once per answer; then stop and wait for their reply.", input_schema: obj({ question: { type: "string" }, choices: { type: "array", items: { type: "object", properties: { label: { type: "string", description: "Short button text, under 45 characters." }, description: { type: "string", description: "One-sentence tradeoff." } }, required: ["label"] } } }, ["question", "choices"]) },
];

/** Everything one answer's tools can reach. */
export interface ToolContext {
  items: AthleteItems;
  clock: Clock;
  /** Planned calendar entries from every source. */
  entries: readonly PlanEntry[];
  /** Why the COROS calendar is not in `entries`, in words for the model; null when it is. */
  hubNote: string | null;
  /** COROS Training Hub reads for this athlete, or null when no shared session is in their account. */
  hub: HubLoaders | null;
  /** Workouts saved in the athlete's browser calendar, with their steps. */
  browser: readonly SavedWorkout[];
  /** Makes ids for cards and new items: an uppercase UUID. */
  newId: () => string;
  /** The athlete's zones and FTP from Training Hub or the phone, for a workout card's zone names and heights. */
  zones?: AthleteZones | null;
  /** True once this answer has asked its one question. */
  asked: boolean;
  /** The athlete's saved plans, short form (the open one marked). */
  plans?: readonly PlanBrief[];
  /** Plans being built with build_plan in this answer, by name, with their card id. */
  drafts?: Map<string, { id: string; draft: PlanDraft }>;
  /** The units the athlete reads, from their request: cards are drawn in them. */
  units?: Units;
}

/** What Coach may read from COROS Training Hub while answering. A failed read comes back as words. */
export interface HubLoaders {
  catalog(): Promise<HubExercise[] | { problem: string }>;
  library(): Promise<HubSavedWorkout[] | { problem: string }>;
  libraryWorkout(id: string): Promise<HubSavedWorkout | { problem: string }>;
}

export interface ToolResult {
  /** What the model reads back. */
  text: string;
  isError?: boolean;
  /** What the athlete sees: a card, or a small line. */
  block?: CoachBlock;
  /** For "Used in this answer". */
  source?: CoachSource;
}

const fail = (message: string): ToolResult => ({ text: `Error: ${message}`, isError: true });
const AWAITING = "awaiting_confirmation: the athlete sees a card for this and nothing is saved until they approve it. Don't propose it again; say briefly what it does and stop.";
const SHOWN = "The athlete sees this card now. Don't repeat its numbers in words; add only what the card doesn't say.";

function built<T extends CoachBlock>(made: { card: T } | { error: string }, text: string, source?: CoachSource): ToolResult {
  return "error" in made ? fail(made.error) : { text, block: made.card, source };
}

/** What a running tool is called on the working card (English; the loop translates it). */
export const TOOL_WORDS: Record<string, string> = {
  read_profile: msg("Reading your profile"), read_activity_comparison: msg("Comparing activities"), list_similar_activities: msg("Finding similar activities"),
  read_trend: msg("Reading the trend"), read_best_efforts: msg("Finding best efforts"), read_intervals: msg("Finding the intervals"), read_zones: msg("Adding up time in zones"),
  read_strength_progress: msg("Reading strength progress"), read_activities: msg("Reading your activities"), read_activity_streams: msg("Reading your activities"), read_training: msg("Reading your training"), read_health: msg("Reading sleep and recovery"),
  list_calendar: msg("Reading your calendar"), read_fuel: msg("Reading Fuel"), list_saved_workouts: msg("Reading your routines"), show_workout_recap: msg("Drawing the recap"), show_intervals: msg("Drawing the reps"),
  show_best_efforts: msg("Finding best efforts"),
  show_comparison: msg("Comparing the two"), show_route_history: msg("Charting the route"), show_trend: msg("Drawing the trend"), show_load: msg("Drawing fitness and fatigue"), show_today: msg("Putting today together"), show_health_card: msg("Reading your health"), show_race_outlook: msg("Looking ahead to the race"), get_plan_compliance: msg("Checking the plan"), show_lift_progress: msg("Drawing your lifts"),
  show_muscles: msg("Reading your muscles"),
  show_fuel: msg("Adding up today's food"), propose_workout: msg("Building the workout"), propose_plan_change: msg("Laying out the change"), write_workout_brief: msg("Writing the brief"),
  log_workout_debrief: msg("Writing the debrief"), remember_fact: msg("Making a note"), request_coach_input: msg("Asking you"),
  read_saved_workout: msg("Reading a saved workout"), read_workout: msg("Reading the workout"), search_exercises: msg("Looking up exercises"),
  propose_workout_change: msg("Rewriting the workout"), propose_training_plan: msg("Laying out the plan"),
  list_plans: msg("Reading your plans"), read_plan: msg("Reading the plan"), propose_plan_edit: msg("Laying out the plan change"), build_plan: msg("Building the plan"),
  show_zones: msg("Adding up time in zones"),
};

const FEEL_WORDS = [msg("Rough"), msg("Hard"), msg("OK"), msg("Good"), msg("Strong")];
const NO_HUB = "COROS Training Hub isn't connected for this athlete, so COROS's exercise list and workout library can't be read. They connect it on the Connections page.";
const HUB_SPORT_AS: Record<HubSport, Sport> = { run: "run", trailRun: "run", bike: "ride", swim: "swim", strength: "strength", hyrox: "strength", xcSki: "run", indoorClimb: "strength", bouldering: "strength" };

/** COROS's exercise list, when a workout is a strength one and Training Hub can be read; null otherwise. */
async function catalogFor(workout: unknown, ctx: ToolContext): Promise<readonly HubExercise[] | null> {
  let value = workout;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return null; } }
  const sport = String((value as { sport?: unknown } | null)?.sport ?? "").toLowerCase();
  if (!ctx.hub || !["strength", "gym", "hyrox"].includes(sport)) return null;
  const list = await ctx.hub.catalog();
  return Array.isArray(list) ? list : null;
}

/** A saved workout's shape in a few words: English for the model, or in the app's language when `shown`. */
function shapeOf(saved: HubSavedWorkout, shown = false): string {
  const tot = saved.totals, parts: string[] = [];
  if (tot && tot.sets > 0) parts.push(shown ? (tot.sets === 1 ? t("1 set") : t("{n} sets", { n: tot.sets })) : `${tot.sets} sets`);
  if (tot && tot.meters > 0) parts.push(`${(tot.meters / 1000).toFixed(2)} km`);
  if (tot && tot.seconds > 0) parts.push(`${Math.round(tot.seconds / 60)} min`);
  return parts.join(", ");
}

const detailOf = (made: CoachWorkout, card: { summary: string }): string => (made.workout ? card.summary : shapeOf({ id: "", name: "", sportCode: null, sport: made.sport, hasSteps: true, workout: made.hub, totals: null }, true) || card.summary);

/** A workout Coach wrote for a plan, made the way a calendar card makes it (load included). */
async function makeForPlan(raw: unknown, day: string, ctx: ToolContext): Promise<(MadeWorkout & { detail: string }) | { error: string }> {
  const made = parseWorkout(raw, day, `w-${ctx.newId().toLowerCase()}`, await catalogFor(raw, ctx));
  if ("error" in made) return { error: `Workout: ${made.error}` };
  if (!made.hub && !made.workout) return { error: "Connect Training Hub to match HYROX stations before including them in a plan." };
  const card = workoutCard(made, made.workout ? pacingFor(ctx.items, ctx.clock, made.workout.sport) : null, { id: "x", date: day, units: ctx.units });
  return { name: made.name, sport: made.sport, workout: made.workout, hub: made.hub, detail: detailOf(made, card), ...(card.totals ? { load: card.totals.load } : {}) };
}

/** Runs one tool call. Never throws: a bad call comes back as an error for the model to fix. */
export async function runTool(name: string, raw: unknown, ctx: ToolContext): Promise<ToolResult> {
  const input = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const { items, clock } = ctx;
  const num = (v: unknown) => (finite(v) ? v : undefined);
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  switch (name) {
    case "read_profile":
      return { text: profileText(items, clock), source: { title: t("Your profile"), detail: t("Thresholds, sports, bests"), href: "/" } };
    case "read_activities": {
      const asked = { days: num(input.days), start_date: str(input.start_date), end_date: str(input.end_date), sport: str(input.sport), limit: num(input.limit), before_id: str(input.before_id), group_by: str(input.group_by) };
      const { from, to } = activityRange(clock, asked);
      const detail = !asked.start_date && !asked.end_date ? t("Last {n} days", { n: Math.max(1, Math.round(asked.days ?? 14)) }) : t("{from} to {to}", { from: shownDay(from), to: shownDay(to) });
      return { text: readActivities(items, clock, asked), source: { title: t("Activities"), detail, href: "/activities" } };
    }
    case "read_activity_streams": {
      const a = findActivity(items, input.activity_id);
      if (!a) return fail(input.activity_id ? `no activity ${quoted(String(input.activity_id), 60)}. Use an id from read_activities.` : "read_activity_streams needs activity_id from read_activities.");
      const text = readStreams(items, clock, a.id, { from_km: num(input.from_km), to_km: num(input.to_km), from_minute: num(input.from_minute), to_minute: num(input.to_minute), points: num(input.points) });
      return { text, source: { title: quoted(a.name, 40) || t("Activity"), detail: t("Pace and heart rate over time"), href: `/activities/${encodeURIComponent(a.id)}` } };
    }
    case "read_activity_comparison": {
      const ids = Array.isArray(input.activity_ids) ? input.activity_ids : [];
      return { text: readComparison(items, clock, ids, { split_km: num(input.split_km) }), source: { title: t("Activities"), detail: t("Side by side"), href: "/activities" } };
    }
    case "list_similar_activities": {
      const a = findActivity(items, input.activity_id);
      if (!a) return fail(input.activity_id ? `no activity ${quoted(String(input.activity_id), 60)}. Use an id from read_activities.` : "list_similar_activities needs activity_id from read_activities.");
      return { text: listSimilar(items, clock, a.id, { limit: num(input.limit), match: str(input.match) }), source: { title: quoted(a.name, 40) || t("Activity"), detail: t("Similar activities"), href: `/activities/${encodeURIComponent(a.id)}` } };
    }
    case "read_trend":
      return { text: readTrend(items, clock, { metric: str(input.metric), sport: str(input.sport), start_date: str(input.start_date), end_date: str(input.end_date), days: num(input.days), group_by: str(input.group_by), at_hr: num(input.at_hr), min_minutes: num(input.min_minutes), with_health: input.with_health === true }), source: { title: t("Training"), detail: t("Trend"), href: "/" } };
    case "read_best_efforts": {
      if (input.activity_id !== undefined && !findActivity(items, input.activity_id)) return fail(`no activity ${quoted(String(input.activity_id), 60)}. Use an id from read_activities, or leave activity_id out.`);
      return { text: readBestEfforts(items, clock, { sport: str(input.sport), start_date: str(input.start_date), end_date: str(input.end_date), days: num(input.days), distances_m: input.distances_m, durations_s: input.durations_s, top: num(input.top), activity_id: str(input.activity_id) }), source: { title: t("Activities"), detail: t("Best efforts"), href: "/activities" } };
    }
    case "read_intervals": {
      const a = findActivity(items, input.activity_id);
      if (!a) return fail(input.activity_id ? `no activity ${quoted(String(input.activity_id), 60)}. Use an id from read_activities.` : "read_intervals needs activity_id from read_activities.");
      return { text: readIntervals(items, clock, a.id, { min_seconds: num(input.min_seconds) }), source: { title: quoted(a.name, 40) || t("Activity"), detail: t("Intervals"), href: `/activities/${encodeURIComponent(a.id)}` } };
    }
    case "read_zones": {
      const bounds = zonesFromPhone(items.training)?.hr ?? ctx.zones?.hr ?? null;
      return { text: readZones(items, clock, { start_date: str(input.start_date), end_date: str(input.end_date), days: num(input.days), sport: str(input.sport), group_by: str(input.group_by) }, bounds?.length ? bounds : null), source: { title: t("Training"), detail: t("Heart rate zones"), href: "/" } };
    }
    case "read_strength_progress":
      return { text: readStrengthProgress(items, clock, { exercise: str(input.exercise), start_date: str(input.start_date), end_date: str(input.end_date), days: num(input.days), limit: num(input.limit) }), source: { title: t("Strength"), detail: t("Progress"), href: "/strength" } };
    case "read_training": {
      const topic = str(input.topic) ?? "all";
      if (topic === "activity") {
        const a = findActivity(items, input.activity_id);
        if (!a) return fail(input.activity_id ? `no activity ${quoted(String(input.activity_id), 60)}. Use an id from read_activities.` : "activity needs activity_id from read_activities.");
        return { text: readActivity(items, clock, a.id), source: { title: quoted(a.name, 40) || t("Activity"), detail: t("Laps and heart rate zones"), href: `/activities/${encodeURIComponent(a.id)}` } };
      }
      if (topic === "strength") return { text: readStrength(items, clock, { topic: "workouts" }), source: { title: t("Strength"), detail: t("Gym workouts"), href: "/strength" } };
      if (topic === "muscles") return { text: readStrength(items, clock, { topic: "muscles" }), source: { title: t("Strength"), detail: t("Muscle fatigue"), href: "/strength" } };
      return { text: readTraining(items, clock, { topic }), source: { title: t("Training"), detail: topic === "all" ? t("Load, fitness, weeks") : topic[0].toUpperCase() + topic.slice(1), href: "/" } };
    }
    case "read_health":
      return { text: readHealth(items, clock, { topic: str(input.metric), days: num(input.days) }), source: { title: t("Health"), detail: t("{metric}, last {n} days", { metric: str(input.metric) ?? t("all"), n: Math.round(num(input.days) ?? 30) }), href: "/health" } };
    case "list_calendar":
      return { text: readCalendar(items, clock, ctx.entries, { from: str(input.start_date), to: str(input.end_date) }, ctx.hubNote), source: { title: t("Calendar"), detail: t("Planned and done"), href: "/calendar" } };
    case "read_fuel": {
      const day = isDay(input.date) ? input.date : today(clock);
      return { text: readFuel(items, clock, { day }, fuelTargetsOn(items, day, clock)), source: { title: t("Fuel"), detail: shownDay(day), href: "/fuel" } };
    }
    case "list_saved_workouts": {
      const query = (str(input.query) ?? "").trim().toLowerCase();
      const routines = items.routines.filter((routine) => !query || (routine.name ?? "").toLowerCase().includes(query));
      const out = [readStrength({ ...items, routines }, clock, { topic: "routines" })];
      if (!ctx.hub) out.push("COROS Training Hub isn't connected, so the COROS workout library isn't listed.");
      else {
        const saved = await ctx.hub.library();
        if (!Array.isArray(saved)) out.push(`The COROS workout library couldn't be read: ${saved.problem}`);
        else {
          const hits = saved.filter((w) => !query || w.name.toLowerCase().includes(query)).slice(0, 60);
          out.push(hits.length ? `COROS workout library, ${hits.length} of ${saved.length} (id · name · sport · shape):` : `No COROS library workout matches “${quoted(query, 40)}”.`);
          for (const w of hits) out.push(`coros-${w.id} · ${quoted(w.name)} · ${w.sport ?? "other"}${shapeOf(w) ? ` · ${shapeOf(w)}` : ""}`);
        }
      }
      return { text: out.join("\n"), source: { title: t("Saved workouts"), detail: t("Routines and the COROS library"), href: "/strength" } };
    }
    case "read_saved_workout": {
      const id = (str(input.workout) ?? "").trim();
      if (id.startsWith("routine-")) {
        const r = items.routines.find((x) => x.id === id.slice(8));
        if (!r) return fail(`no saved workout ${quoted(id, 60)}. Find it with list_saved_workouts.`);
        const names = items.exerciseNames;
        return { text: [`# ${quoted(r.name) || "Routine"} (saved workout ${id}, C-LINK gym routine${r.folder ? `, folder “${quoted(r.folder, 40)}”` : ""})`, ...(r.entries ?? []).map((e, i) => `${i + 1}. ${quoted(names[e.exerciseID]) || e.exerciseID} · ${(e.sets ?? []).length} sets: ${(e.sets ?? []).map((x) => `${finite(x.reps) ? x.reps : finite(x.seconds) ? `${x.seconds} s` : "?"}${finite(x.weightKg) ? ` @ ${x.weightKg} kg` : ""}`).join(", ")}${finite(e.restSeconds) ? ` · rest ${e.restSeconds} s` : ""}`)].join("\n") };
      }
      if (!id.startsWith("coros-")) return fail("workout must be an id from list_saved_workouts (routine-… or coros-…).");
      if (!ctx.hub) return fail(NO_HUB);
      const saved = await ctx.hub.libraryWorkout(id.slice(6));
      if ("problem" in saved) return fail(saved.problem);
      if (!saved.workout) return fail("that saved workout has steps this app can't read.");
      return { text: `# Saved workout ${id}, COROS library\n${describeHubWorkout(saved.workout)}` };
    }
    case "read_workout": {
      const entry = findEntry(ctx.entries, input);
      if (typeof entry === "string") return fail(entry);
      const head = `Planned on ${entry.date} [entry ${entry.id}]`;
      if (entry.coros) return entry.coros.workout ? { text: `${head}, COROS calendar:\n${describeHubWorkout(entry.coros.workout)}` } : fail(`“${entry.name}” has steps this app can't read or rewrite. It can still be moved or removed.`);
      if (entry.browser) {
        const saved = ctx.browser.find((w) => w.id === entry.browser!.workoutId);
        return saved && saved.items.length ? { text: `${head}, saved on this computer:\n${describeBuilderWorkout(saved)}` } : fail(`“${entry.name}” came without its steps.`);
      }
      return { text: `${head}: a gym routine from the phone (“${entry.name}”${entry.detail ? `, ${entry.detail}` : ""}). Its sets are edited in the phone app; here it can be moved or removed. read_saved_workout shows what is in it.` };
    }
    case "search_exercises": {
      const query = quoted(input.query, 200);
      if (!query) return fail("search_exercises needs a query.");
      const own = searchExercises(Object.entries(items.exerciseNames).map(([id, n]) => ({ id, name: String(n) })), query, 20).map((e) => e.name);
      const ownLine = own.length ? `\nIn their own gym log: ${own.join("; ")}` : "";
      if (!ctx.hub) return { text: `${NO_HUB} Use plain exercise names; the workout is then saved on this computer's calendar, not on the watch.${ownLine}` };
      const catalog = await ctx.hub.catalog();
      if (!Array.isArray(catalog)) return { text: `COROS's exercise list couldn't be read: ${catalog.problem} Use plain exercise names; the workout is then saved on this computer's calendar.${ownLine}` };
      const hits = searchExercises(catalog, query);
      return { text: `${hits.length ? `COROS exercises: ${hits.map((e) => { const facts = catalogFacts(e); return `${quoted(e.name, 60)}${facts ? ` (${facts})` : ""}`; }).join("; ")}` : `No COROS exercise matches “${query}”. Search the movement's plain name: squat, row, curl, press.`}${ownLine}`, source: { title: t("COROS exercises"), detail: t("{n} in the list", { n: catalog.length }), href: "/strength" } };
    }
    case "show_workout_recap":
      return built(inUnits(ctx.units, () => recapCard(items, clock, ctx.newId(), input)), SHOWN, { title: t("Activity"), detail: t("Splits and heart rate"), href: `/activities/${encodeURIComponent(String(input.activity_id ?? ""))}` });
    case "show_comparison":
      return built(inUnits(ctx.units, () => compareCard(items, clock, ctx.newId(), input)), SHOWN, { title: t("Activities"), detail: t("Two workouts compared"), href: "/activities" });
    case "show_route_history": {
      const made = inUnits(ctx.units, () => routesCard(items, clock, ctx.newId(), input));
      return built(made, "error" in made ? "" : `${SHOWN}\n${routesText(made.card)}`, { title: t("Activities"), detail: t("Same route over time"), href: `/activities/${encodeURIComponent(String(input.activity_id ?? ""))}` });
    }
    case "show_intervals":
      return built(inUnits(ctx.units, () => intervalsCard(items, clock, ctx.newId(), input)), SHOWN, { title: t("Activity"), detail: t("Intervals"), href: `/activities/${encodeURIComponent(String(input.activity_id ?? ""))}` });
    case "show_trend":
      return built(trendCard(items, clock, ctx.newId(), input), SHOWN, (CARD_TRENDS as readonly unknown[]).includes(input.metric) ? { title: t("Training"), detail: t("Trend"), href: "/" } : { title: t("Health"), detail: t("90-day trend"), href: "/health" });
    case "show_load":
      return built(loadCard(items, ctx.newId(), input), SHOWN, { title: t("Training"), detail: t("Fitness, fatigue and form"), href: "/" });
    case "show_lift_progress":
      return built(liftsCard(items, clock, ctx.newId(), input), SHOWN, { title: t("Strength"), detail: t("Progress"), href: "/strength" });
    case "show_best_efforts":
      return built(inUnits(ctx.units, () => bestsCard(items, clock, ctx.newId(), input)), SHOWN, { title: t("Activities"), detail: t("Best efforts"), href: "/activities" });
    case "show_race_outlook": {
      const made = outlookCard(items, clock, ctx.newId(), input);
      return "error" in made ? fail(made.error) : { text: `${SHOWN}\n${outlookText(made.card)}`, block: made.card, source: { title: t("Training"), detail: t("Race predictions"), href: "/sports/running" } };
    }
    case "show_zones": {
      const bounds = zonesFromPhone(items.training)?.hr ?? ctx.zones?.hr ?? null;
      const made = zonesCard(items, clock, ctx.newId(), { start_date: str(input.start_date), end_date: str(input.end_date), days: num(input.days), sport: str(input.sport), title: input.title, read: input.read }, bounds?.length ? bounds : null);
      return built(made, "error" in made ? "" : `${SHOWN}\nOn the card: ${zonesSummary(made.card)}`, { title: t("Sports"), detail: t("Heart rate zones"), href: "error" in made ? "/sports" : made.card.href });
    }
    case "show_today":
      return built(todayCard(items, clock, ctx.newId(), ctx.entries, input), SHOWN, { title: t("Health"), detail: t("Today"), href: "/health" });
    case "show_health_card": {
      const kind = HEALTH_KINDS.find((k) => k === input.kind);
      if (!kind) return fail(`kind must be one of ${HEALTH_KINDS.join(", ")}.`);
      const made = healthCard(kind, items, clock, ctx.newId(), input);
      if ("error" in made) return fail(made.error);
      const c = made.card;
      // What the card says, for the model: the numbers it shows, never more.
      const said = c.kind === "readiness"
        ? `Readiness ${c.score} (${c.band}): ${c.why}${c.change != null ? `, ${c.change >= 0 ? "+" : ""}${c.change} since yesterday` : ""}. Parts: ${c.parts.map((p) => `${p.name} ${p.score} (${p.reading})`).join("; ")}.${c.cap ? ` Capped at ${c.cap.limit}: ${c.cap.why}.` : ""}`
        : `${c.eyebrow} (${c.when}): ${c.value}${c.more ? ` ${c.unit ?? ""} ${c.more.value} ${c.more.unit}` : c.unit ? ` ${c.unit}` : ""}${c.status ? `, ${c.status}` : ""}. ${c.tiles.map((x) => `${x.label} ${x.value}${x.unit ? ` ${x.unit}` : ""}`).join("; ")}.`;
      return { text: `${SHOWN}\nOn the card: ${said}`, block: c, source: { title: t("Health"), detail: c.kind === "readiness" ? t("Readiness") : c.eyebrow, href: c.kind === "readiness" ? "/health" : c.href } };
    }
    case "get_plan_compliance": {
      const made = planCheckCard(items, clock, ctx.newId(), ctx.entries, input);
      if ("error" in made) return fail(made.error);
      const c = made.card;
      return { text: `${SHOWN}\nOn the card: ${c.title}. ${c.daysLabel}.${c.misses.length ? ` Missed: ${c.misses.map((m) => `${m.day} “${m.name}” (${m.note})`).join("; ")}.` : ""}${ctx.hubNote ? `\n${ctx.hubNote}` : ""}`, block: c, source: { title: t("Calendar"), detail: t("Planned against done"), href: "/calendar" } };
    }
    case "show_muscles": {
      const made = musclesCard(items, clock, ctx.newId(), input);
      const text = "card" in made ? `${SHOWN}\nOn the card, fatigue 0 to 100, most tired first: ${made.card.muscles.map((m) => `${quoted(m.name, 30)} ${m.fatigue} ${m.state}`).join(", ")}.` : SHOWN;
      return built(made, text, { title: t("Strength"), detail: t("Muscle fatigue"), href: "/strength" });
    }
    case "show_fuel":
      return built(fuelCard(items, clock, ctx.newId(), input), input.meal ? `${SHOWN} The meal is offered with a Log button; nothing is logged until they press it.` : SHOWN, { title: t("Fuel"), detail: t("Today"), href: "/fuel" });
    case "propose_workout": {
      if (!isDay(input.date)) return fail("date must be a date, YYYY-MM-DD.");
      if (input.date < today(clock)) return fail(`${input.date} is in the past; the calendar plans from today on.`);
      if (input.date > shiftDay(today(clock), 365)) return fail("date is more than a year away.");
      const id = `w-${ctx.newId().toLowerCase()}`;
      const saved = (str(input.saved_workout) ?? "").trim();
      if (saved.startsWith("routine-") || (saved && !saved.startsWith("coros-"))) {
        const parsed = parsePlanChange(items, clock, ctx.entries, { changes: [{ action: "add_saved", saved_workout: saved, new_date: input.date }] }, ctx.newId);
        if ("error" in parsed) return fail(parsed.error);
        return { text: `${AWAITING}\nThis is their gym routine exactly as saved, on C-LINK's own calendar: it reaches the phone at its next sync and is started there in the gym logger, not on the watch. Say so in a few words.`, block: planCard(items, clock, ctx.entries, parsed.ops, ctx.newId(), { title: t("Add “{name}”", { name: (parsed.ops[0] as { name: string }).name }), note: input.note }) };
      }
      if (saved) {
        if (!ctx.hub) return fail(NO_HUB);
        const found = await ctx.hub.libraryWorkout(saved.slice(6));
        if ("problem" in found) return fail(found.problem);
        if (!found.workout) return fail("that saved workout has steps this app can't write, so it can't be put on a day from here.");
        return { text: `${AWAITING}\nThis is their saved COROS workout exactly as saved.`, block: { ...workoutCard({ workout: null, hub: found.workout, name: found.name, sport: found.workout.sport }, null, { id, date: input.date, note: input.note, units: ctx.units }, ctx.zones ?? null, liftHistory(items.gymWorkouts, items.exerciseNames)), saved: { id: found.id, name: found.name } } };
      }
      if (input.workout === undefined) return fail("No workout: send workout, or saved_workout with a saved workout's id.");
      const made = parseWorkout(input.workout, input.date, id, await catalogFor(input.workout, ctx));
      if ("error" in made) return fail(`Workout: ${made.error}`);
      const where = !made.workout && (!made.hub || !ctx.hub)
        ? "\nThis is a preview. The athlete needs a connected Training Hub before adding it. Say so, and do not promise a local save."
        : made.hub ? (ctx.hub ? "" : "\nTraining Hub isn't connected, so it will be saved on this computer's calendar, not on COROS or the watch; say so in a few words.") : "\nA gym workout without COROS's own exercises is saved on this computer's calendar, not on the watch; say so in a few words.";
      return { text: `${AWAITING}${where}${bodyweightNote(weightOnBodyweight(made.hub))}`, block: workoutCard(made, made.workout ? pacingFor(items, clock, made.workout.sport) : null, { id, date: input.date, note: input.note, units: ctx.units }, ctx.zones ?? null, liftHistory(items.gymWorkouts, items.exerciseNames)) };
    }
    case "propose_workout_change": {
      const entry = findEntry(ctx.entries, input);
      if (typeof entry === "string") return fail(entry);
      if (entry.date < today(clock)) return fail(`${entry.date} is in the past; only workouts from today on can be changed.`);
      if (entry.planned) return fail(`“${entry.name}” is a gym routine from the phone, which can't be rewritten here. Its sets are edited in the phone app; it can be moved or removed.`);
      if (entry.coros && !entry.coros.workout) return fail(`“${entry.name}” has steps this app can't rewrite. It can be moved or removed.`);
      const made = parseWorkout(input.workout, entry.date, `w-${ctx.newId().toLowerCase()}`, await catalogFor(input.workout, ctx));
      if ("error" in made) return fail(`Workout: ${made.error}`);
      if (!made.hub && !made.workout) return fail("Connect Training Hub to match HYROX stations before changing a scheduled workout.");
      if (entry.coros && !made.hub) return fail("this workout is on the COROS calendar, and COROS can't hold the new version: every strength training step needs an exercise from search_exercises.");
      if (entry.browser && !made.workout) return fail("this workout is saved in the browser's calendar, which holds only time and distance steps (and gym sets). Keep to those, or the athlete can re-add it with Training Hub connected.");
      return { text: `awaiting_confirmation: the athlete sees a card with the workout as it would be. Nothing changes until they press Apply change. Say briefly what is different and stop.${bodyweightNote(weightOnBodyweight(made.hub))}`, block: workoutCard(made, made.workout ? pacingFor(items, clock, made.workout.sport) : null, { id: ctx.newId(), date: entry.date, note: input.note, replaces: planTarget(entry), units: ctx.units }, ctx.zones ?? null, liftHistory(items.gymWorkouts, items.exerciseNames)) };
    }
    case "propose_training_plan": {
      if (!isDay(input.start_date)) return fail("start_date must be a date, YYYY-MM-DD.");
      if (input.start_date < today(clock)) return fail(`${input.start_date} is in the past; the calendar plans from today on.`);
      const list = Array.isArray(input.workouts) ? input.workouts : [];
      if (!list.length) return fail("A plan needs workouts.");
      if (list.length > 28) return fail("A card holds at most 28 workouts. Send the plan a week or two at a time, one propose_training_plan per chunk.");
      const ops: PlanOp[] = [];
      /** Exercises given a weight though COROS lists them as bodyweight alone, across the plan. */
      const notes: string[] = [];
      for (let i = 0; i < list.length; i++) {
        const w = list[i] as Record<string, unknown> | null;
        const dayNo = finite(w?.day) ? Math.round(w.day) : NaN;
        if (!w || !(dayNo >= 1)) return fail(`Workout ${i + 1} needs its day (1 is start_date).`);
        if (dayNo > 182) return fail(`Workout ${i + 1} falls more than 26 weeks after start_date.`);
        const day = shiftDay(input.start_date, dayNo - 1);
        if (typeof w.saved_workout === "string" && w.saved_workout) {
          const parsed = parsePlanChange(items, clock, ctx.entries, { changes: [{ action: "add_saved", saved_workout: w.saved_workout, new_date: day }] }, ctx.newId);
          if ("error" in parsed) return fail(`Workout ${i + 1} (day ${dayNo}): ${parsed.error}`);
          ops.push(...parsed.ops);
          continue;
        }
        const made = parseWorkout(w.workout, day, `w-${ctx.newId().toLowerCase()}`, await catalogFor(w.workout, ctx));
        if ("error" in made) return fail(`Workout ${i + 1} (day ${dayNo}): ${made.error}`);
        if (!made.hub && !made.workout) return fail("Connect Training Hub to match HYROX stations before scheduling the plan.");
        notes.push(...weightOnBodyweight(made.hub));
        const card = workoutCard(made, made.workout ? pacingFor(items, clock, made.workout.sport) : null, { id: "x", date: day, units: ctx.units });
        // Distances don't need paces: sum the distance steps when the card couldn't work out its totals.
        const metres = card.totals?.metres ?? (made.workout ? Math.round(expand(made.workout.items).reduce((sum, step) => sum + (step.length.type === "distance" ? step.length.metres : 0), 0)) : 0);
        ops.push({ op: "add_workout", day, name: made.name, sport: HUB_SPORT_AS[made.sport], workout: made.workout, hub: made.hub, detail: detailOf(made, card), ...(metres ? { metres } : {}), ...(card.totals ? { load: card.totals.load } : {}) });
      }
      const title = quoted(input.name, 60) || t("Training plan");
      return { text: `${AWAITING}${ctx.hub ? "" : "\nTraining Hub isn't connected, so the workouts will be saved on this computer's calendar, not on COROS; say so in a few words."}${bodyweightNote([...new Set(notes)])}`, block: planCard(items, clock, ctx.entries, ops, ctx.newId(), { title, note: quoted(input.overview, 240) || input.note }) };
    }
    case "list_plans":
      return { text: listPlansText(ctx.plans ?? []), source: { title: t("Plans"), detail: t("Library › Plans"), href: "/calendar/plans" } };
    case "read_plan": {
      const plan = findPlan(ctx.plans ?? [], input.plan);
      if (!plan) return fail(input.plan ? `no plan ${quoted(String(input.plan), 60)}. Use an id from list_plans.` : "no plan is open in the editor; send plan with an id from list_plans.");
      return { text: readPlanText(plan), source: { title: plan.name, detail: plan.weeks === 1 ? t("1 week") : t("{n} weeks", { n: plan.weeks }), href: `/calendar/plans/edit?id=${encodeURIComponent(plan.id)}` } };
    }
    case "propose_plan_edit": {
      const plan = findPlan(ctx.plans ?? [], input.plan);
      if (!plan) return fail(input.plan ? `no plan ${quoted(String(input.plan), 60)}. Use an id from list_plans.` : "no plan is open in the editor; send plan with an id from list_plans.");
      const changes = (Array.isArray(input.changes) ? input.changes : []).filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null).slice(0, 80);
      const made: (MadeWorkout | null)[] = [];
      for (let i = 0; i < changes.length; i++) {
        const c = changes[i];
        if (c.action !== "add" && c.action !== "replace") { made.push(null); continue; }
        if (c.workout === undefined) return fail(`change ${i + 1}: ${String(c.action)} needs workout.`);
        const m = await makeForPlan(c.workout, isDay(c.date) ? c.date : plan.start || today(clock), ctx);
        if ("error" in m) return fail(`change ${i + 1}: ${m.error}`);
        made.push(m);
      }
      const edit = planEdit(plan, changes, made);
      if ("error" in edit) return fail(edit.error);
      return {
        text: `awaiting_confirmation: the athlete sees the changes to “${plan.name}” on a card. Nothing changes until they press Apply changes${plan.open ? " (it then changes the plan open in their editor, with Undo)" : ""}. Say in a sentence or two what changes and stop.`,
        block: { kind: "planEdit", id: ctx.newId(), planId: plan.id, planName: plan.name, title: quoted(input.title, 60) || t("Plan change"), note: quoted(input.note, 280), rows: edit.rows, load: edit.load, ops: edit.ops },
      };
    }
    case "build_plan": {
      const planName = quoted(input.name, 60);
      if (!planName) return fail("build_plan needs name.");
      if (!isDay(input.start_date)) return fail("start_date must be a date, YYYY-MM-DD.");
      const weeks = finite(input.weeks) ? Math.round(input.weeks) : NaN;
      if (!(weeks >= 1 && weeks <= 52)) return fail("weeks must be 1 to 52.");
      const list = Array.isArray(input.workouts) ? input.workouts : [];
      if (!list.length) return fail("a chunk needs workouts.");
      if (list.length > 28) return fail("at most 28 workouts per call: send the rest in more build_plan calls with the same name.");
      const workouts: DraftWorkout[] = [];
      for (let i = 0; i < list.length; i++) {
        const w = list[i] as Record<string, unknown> | null;
        const dayNo = finite(w?.day) ? Math.round(w.day) : NaN;
        if (!w || !(dayNo >= 1 && dayNo <= weeks * 7)) return fail(`workout ${i + 1} needs its day, 1 to ${weeks * 7} (1 is start_date).`);
        const m = await makeForPlan(w.workout, shiftDay(input.start_date, dayNo - 1), ctx);
        if ("error" in m) return fail(`workout ${i + 1} (day ${dayNo}): ${m.error}`);
        workouts.push({ ...m, offset: dayNo - 1 });
      }
      ctx.drafts ??= new Map();
      const key = planName.toLowerCase(), had = ctx.drafts.get(key);
      const draft = addToDraft(had?.draft, { name: planName, overview: quoted(input.overview, 280), goal: quoted(input.goal, 180), start: had?.draft.start ?? input.start_date, weeks, workouts });
      const id = had?.id ?? ctx.newId();
      ctx.drafts.set(key, { id, draft });
      const covered = new Set(draft.workouts.map((w) => Math.floor(w.offset / 7))).size;
      return {
        text: `Added to “${planName}”: ${draft.workouts.length} workouts over ${covered} of ${draft.weeks} weeks so far. ${covered < draft.weeks ? "Send the next chunk with build_plan (same name) until every week is covered, then say in two or three sentences how the plan builds." : "Every week has workouts. Say in two or three sentences how the plan builds; the athlete saves it from the card."}`,
        block: { kind: "planDraft", id, draft },
      };
    }
    case "propose_plan_change": {
      const parsed = parsePlanChange(items, clock, ctx.entries, input, ctx.newId);
      if ("error" in parsed) return fail(parsed.error);
      return { text: AWAITING, block: planCard(items, clock, ctx.entries, parsed.ops, ctx.newId(), input) };
    }
    case "write_workout_brief": {
      const goal = quoted(input.goal, 200), title = quoted(input.name, 80);
      const cues = Array.isArray(input.cues) ? input.cues.map((c) => quoted(c, 160)).filter(Boolean).slice(0, 8) : [];
      if (!isDay(input.date)) return fail("date must be the workout's day, YYYY-MM-DD.");
      if (!goal || !cues.length || !title) return fail("a brief needs the workout's name, a goal and at least one cue.");
      const card: BriefCard = { kind: "brief", id: ctx.newId(), eyebrow: t("Brief · {day}", { day: shownDay(input.date) }), title, day: input.date, goal, cues, fuel: quoted(input.fuel_plan, 240), saved: "", savedNote: "" };
      return { text: "awaiting_confirmation: the athlete sees the brief on a card with a Save button. Don't repeat it in full.", block: card };
    }
    case "log_workout_debrief": {
      const a = findActivity(items, input.activity_id);
      if (!a) return fail("no activity with that id. Use an id from read_activities.");
      const feel = finite(input.feel) ? Math.max(1, Math.min(5, Math.round(input.feel))) : null;
      if (feel === null) return fail("feel must be a number from 1 to 5, from what the athlete said.");
      const cues = Array.isArray(input.cue_outcomes) ? input.cue_outcomes.filter((c): c is { cue: string; outcome: string } => typeof c?.cue === "string").slice(0, 8).map((c) => ({ text: quoted(c.cue, 160), hit: c.outcome === "hit" })) : [];
      const card: DebriefCard = {
        kind: "debrief", id: ctx.newId(), activityId: a.id, eyebrow: t("Debrief · {name}", { name: quoted(a.name, 40) || t("Workout") }), title: t("How it went"),
        feel: { score: feel, of: 5, word: quoted(input.feel_word, 24) || tx("feel", FEEL_WORDS[feel - 1]) },
        cues, fuel: quoted(input.fueling_taken, 200), said: quoted(input.notes, 400), read: quoted(input.read, 240) || undefined,
      };
      return { text: "The athlete sees the debrief on a card in this conversation.", block: card };
    }
    case "remember_fact": {
      const fact = quoted(input.fact, 300);
      if (!fact) return fail("the fact is empty.");
      const line: NoteLine = { kind: "note", id: ctx.newId(), note: "remembered", text: fact };
      return { text: "Saved. The athlete sees it in the conversation and can forget it.", block: line };
    }
    case "request_coach_input": {
      if (ctx.asked) return fail("one question per answer. End this answer now and wait for the athlete's reply.");
      const question = quoted(input.question, 300);
      if (!question) return fail("request_coach_input needs a question.");
      const seen = new Set<string>(), options: QuestionCard["options"] = [];
      for (const c of Array.isArray(input.choices) ? input.choices : []) {
        const label = quoted((c as { label?: unknown })?.label, 80);
        if (!label || seen.has(label.toLowerCase()) || options.length >= 5) continue;
        seen.add(label.toLowerCase());
        options.push({ id: `choice-${options.length + 1}`, title: label, detail: quoted((c as { description?: unknown }).description, 240), ...(options.length === 0 ? { recommended: true } : {}) });
      }
      if (options.length < 2) return fail("request_coach_input needs at least two different choices.");
      ctx.asked = true;
      return { text: "waiting_for_athlete: the athlete sees the question with its choices. End this answer now, without repeating the question, and wait for their reply.", block: { kind: "question", id: ctx.newId(), title: question, options } };
    }
    default:
      return fail(`there's no tool ${quoted(name, 40)}.`);
  }
}
