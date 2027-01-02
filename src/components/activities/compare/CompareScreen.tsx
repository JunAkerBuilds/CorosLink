"use client";
// Compare: two activities side by side (or three or four on one route), from an activity's Compare button or from
// two to four picked on Activities. The address carries the ids, the one opened first.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { Button, LinkButton, OriginBadge } from "@/components/ui";
import { loadCompareChoices, loadComparison, type Comparison } from "@/data/compare";
import { useLoaded, type Origin } from "@/data/core";
import { formatDay } from "@/lib/activities";
import { swimNumbers, timeInZones } from "@/lib/activityDetail";
import { bestPower, compareHref, idsFrom, MAX_OTHERS, spanSeconds, sameLiftOrder, matchLifts, lastValue, within } from "@/lib/compare";
import { clock } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import type { Family } from "@/lib/sports";
import { distanceStep, distanceUnit, heightIn, heightUnit, paceIn, paceUnitLabel, swimIn, swimPaceIn, swimUnit, weightIn, weightUnit } from "@/lib/units";
import { sportWord } from "../parts";
import { AheadCard, ChartsCard, FormCard, HrZonesCard, RaceCard, SplitsCard, useCourses } from "./foot";
import { ManyView } from "./ManyView";
import { activityOf, effortOf, exercisesOf, figure, FOOT, headline, likeForLike, perBeat, secondsText, sharedHeadline, similarDistance, whenText, type Effort, type FindingFigure, type Pair } from "./model";
import { BestEffortsCard, RoutesNote, StartFinishCard, ThirdsCard, TwoRoutesCard, ZonePaceCard } from "./routes";
import { CoachTake, HeadlineCard, sideColors, VsCard } from "./parts";
import { BestPowerCard, ClimbsCard, PowerZonesCard } from "./ride";
import { ExercisesCard, MuscleSetsCard, TimelineCard } from "./strength";
import { MainSetCard, SetsCard, StrokeMixCard, useSwimSets } from "./swim";
import "@/app/(app)/activities/activities.css";
import "@/app/(app)/activities/activity.css";
import "@/app/(app)/activities/compare.css";

const ComparePicker = lazy(() => import("./ComparePicker"));

const THIS_WORD: Partial<Record<Family, string>> = { run: msg("This run"), ride: msg("This ride"), swim: msg("This swim"), walk: msg("This walk"), hike: msg("This hike") };
const ADD_WORD: Partial<Record<Family, string>> = { run: msg("Add a run"), ride: msg("Add a ride"), swim: msg("Add a swim"), walk: msg("Add a walk"), hike: msg("Add a hike") };
const thisWord = (f: Family) => t(THIS_WORD[f] ?? msg("This workout"));
const addWord = (f: Family) => t(ADD_WORD[f] ?? msg("Add a workout"));

export function CompareScreen() {
  const params = useSearchParams();
  const ids = useMemo(() => idsFrom(params.get("ids")), [params]);
  const key = ids.join(",");
  const state = useLoaded(() => loadComparison(ids), key);
  const frame = (children: ReactNode) => <main className="page" style={{ paddingTop: 24, gap: 20 }}>{children}</main>;
  if (ids.length < 2) return frame(<Missing text={t("Pick two to four activities to compare.")} />);
  if (state.status === "loading") return frame(<div className="skeleton" style={{ minHeight: 560 }} aria-busy="true" aria-label={t("Loading activities")} />);
  if (state.status === "error") {
    return frame(<div className="notice" role="alert"><span style={{ flex: 1, minWidth: 0 }}>{state.error.message}</span><Button onClick={state.reload}>{t("Try again")}</Button></div>);
  }
  if (!state.data) return frame(<Missing text={t("One of these activities isn't on this computer.")} />);
  return frame(<Compare key={key} data={state.data} origin={state.origin} ids={ids} />);
}

function Missing({ text }: { text: string }) {
  return (
    <>
      <nav aria-label={t("Breadcrumb")} className="act-crumb"><Link href="/activities">{t("Activities")}</Link></nav>
      <h1 className="ad-title">{t("Compare")}</h1>
      <p className="notice" role="status">{text}</p>
      <div><LinkButton href="/activities">{t("Back to activities")}</LinkButton></div>
    </>
  );
}

function Compare({ data, origin, ids }: { data: Comparison; origin: Origin; ids: readonly string[] }) {
  const router = useRouter();
  const [picking, setPicking] = useState<null | "add" | "change">(null);
  const { sides } = data;
  const a = sides[0];
  const family = a.family;
  const many = sides.length > 2;
  const twoSports = !many && sides[1].family !== family;
  const choices = useLoaded(() => loadCompareChoices(a.detail.activity.id), a.detail.activity.id);
  // The last ones on this route before this one, for "Last 4 on this route".
  const onRoute = choices.status === "ready" && choices.data
    ? choices.data.candidates.filter((c) => c.sameRoute && c.start < a.detail.activity.start).sort((x, y) => (x.start < y.start ? 1 : -1)).slice(0, MAX_OTHERS)
    : [];
  const sportName = a.detail.activity.sportName ?? sportWord(a.detail.activity.sport);
  const askHref = `/coach?ask=${encodeURIComponent(sides.length === 2
    ? t("Compare my workouts “{a}” on {dayA} and “{b}” on {dayB}.", { a: activityOf(a).name, dayA: formatDay(a.detail.activity.start), b: activityOf(sides[1]).name, dayB: formatDay(sides[1].detail.activity.start) })
    : t("How have my last {n} on this route gone?", { n: sides.length }))}`;

  return (
    <div className="cmp-page" style={{ ...sideColors(family), display: "contents" }}>
      <div className="act-head">
        <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <nav aria-label={t("Breadcrumb")} className="act-crumb">
            <Link href="/activities">{t("Activities")}</Link><span aria-hidden="true">/</span>
            <Link href={`/activities/${encodeURIComponent(a.detail.activity.id)}`}>{activityOf(a).name}</Link><span aria-hidden="true">/</span>
            <span aria-current="page">{t("Compare")}</span>
          </nav>
          <h1 className="ad-title">
            {many ? t("{name}, the last {n}", { name: activityOf(a).name, n: sides.length }) : t("Compare")}
            <span className="ad-chip cmp-sport-chip">{sportName}</span>
            {twoSports ? <span className="ad-chip cmp-sport-chip" data-side="other">{sides[1].detail.activity.sportName ?? sportWord(sides[1].detail.activity.sport)}</span> : null}
            {many && data.sameRoute.every(Boolean) ? <span className="ad-chip cmp-plain-chip">{t("Same route")}</span> : null}
            {!many && !twoSports && FOOT.includes(family) && !data.sameRoute[1] && !!a.detail.route?.length && !!sides[1].detail.route?.length ? <span className="ad-chip cmp-plain-chip">{t("Different routes")}</span> : null}
          </h1>
        </div>
        <div className="actions">
          <OriginBadge origin={origin} />
          {many ? <LinkButton href={compareHref(ids.slice(0, 2))}>{t("Back to two")}</LinkButton>
            : onRoute.length >= 2 && !twoSports ? <LinkButton href={compareHref([a.detail.activity.id, ...onRoute.map((c) => c.id)])}>{t("Last {n} on this route", { n: onRoute.length + 1 })}</LinkButton> : null}
          {sides.length <= MAX_OTHERS && !twoSports ? <Button variant="primary" aria-haspopup="dialog" onClick={() => setPicking("add")}>{addWord(family)}</Button> : null}
        </div>
      </div>

      {picking ? (
        <Suspense fallback={null}>
          <ComparePicker id={a.detail.activity.id} picked={picking === "add" ? ids.slice(1) : []} onClose={() => setPicking(null)} />
        </Suspense>
      ) : null}

      {many ? <ManyView sides={sides} ids={ids} origin={origin} askHref={askHref} />
        : <TwoView pair={{ a, b: sides[1], sameRoute: data.sameRoute[1], twoSports }} ids={ids} origin={origin} askHref={askHref}
          onSwap={() => router.replace(compareHref([ids[1], ids[0]]))} onChange={() => setPicking("change")} />}
    </div>
  );
}

function TwoView({ pair: p, ids, origin, askHref, onSwap, onChange }: { pair: Pair; ids: readonly string[]; origin: Origin; askHref: string; onSwap: () => void; onChange: () => void }) {
  const A = activityOf(p.a), B = activityOf(p.b), family = p.a.family;
  const { a: ca, b: cb } = useCourses(p);
  const swimA = p.a.detail.extras?.swim, swimB = p.b.detail.extras?.swim;
  const sets = useSwimSets(family === "swim" ? swimA : null, family === "swim" ? swimB : null);
  const liftsA = family === "strength" ? exercisesOf(p.a.detail) : null, liftsB = family === "strength" ? exercisesOf(p.b.detail) : null;
  const sideB = { name: B.name, when: `${whenText(B)}${p.b.detail.extras?.device ? ` · ${p.b.detail.extras.device}` : ""}`, word: t("Compared with") };
  const sideA = { name: A.name, when: `${whenText(A)}${p.a.detail.extras?.device ? ` · ${p.a.detail.extras.device}` : ""}`, word: thisWord(family) };

  const mainSet = sets?.main?.now ? `${sets.main.now.reps.length} × ${Math.round(swimIn(sets.main.now.distanceM))} ${swimUnit()}` : null;
  const chips = likeForLike(p, {
    sameOrder: liftsA && liftsB && sameLiftOrder(liftsA, liftsB) ? new Set(liftsA.map((x) => x.name.toLowerCase())).size : undefined,
    samePool: swimA && swimB && swimA.poolM === swimB.poolM ? swimA.poolM : null,
    mainSet,
  });
  // Two on foot on different routes compare by effort: worked out once, before any early return. Both need a route:
  // a treadmill run has none, and isn't on a different route.
  const differentRoutes = FOOT.includes(family) && !p.sameRoute && !p.twoSports && !!p.a.detail.route?.length && !!p.b.detail.route?.length;
  const effort = useMemo(() => (differentRoutes ? effortOf(p, ca, cb) : null), [differentRoutes, p, ca, cb]);
  const figures = useFigures(p, ca, cb, sets, liftsA, liftsB, effort);
  const coach = (style?: React.CSSProperties) => (
    <CoachTake ids={ids} origin={origin} figures={figures} footnote={t("Written from both activities' numbers")} askHref={askHref} style={style} />
  );
  const vs = <VsCard family={family} familyB={p.b.family} a={sideA} b={sideB} chips={chips} onSwap={onSwap} onChange={p.twoSports ? undefined : onChange} likeLabel={t("Like for like")} />;

  if (p.twoSports) {
    return (
      <>
        {vs}
        <HeadlineCard measures={sharedHeadline(p, sportWord(B.sport))} />
        <div className="ad-cols">
          <HrZonesCard p={p} shares style={{ flex: "1.4 1 480px" }} />
          <div className="ad-stack" style={{ flex: "1 1 320px" }}>
            {coach()}
            <p className="notice" role="note">{t("Only what they share: time, heart rate, load and calories. Nothing is marked better or worse.")}</p>
          </div>
        </div>
      </>
    );
  }

  const route = p.a.detail.route;
  const raceable = p.sameRoute && !!route && route.length >= 2 && !!ca && !!cb;
  const alike = p.sameRoute || (!!A.distanceM && !!B.distanceM && Math.abs(A.distanceM - B.distanceM) / Math.max(A.distanceM, B.distanceM) <= 0.1);
  return (
    <>
      {vs}
      {differentRoutes ? <RoutesNote /> : null}
      <HeadlineCard measures={headline(p, effort)} />

      {differentRoutes ? (
        <>
          <div className="ad-cols">
            {coach({ flex: "1.2 1 440px" })}
            {effort ? <ThirdsCard p={p} effort={effort} style={{ flex: "1 1 400px" }} /> : null}
          </div>
          <TwoRoutesCard p={p} ca={ca} cb={cb} />
          <div className="ad-cols" data-top>
            <StartFinishCard p={p} ca={ca} cb={cb} style={{ flex: "1.6 1 560px" }} />
            <ZonePaceCard p={p} ca={ca} cb={cb} style={{ flex: "1 1 360px" }} />
          </div>
          <div className="ad-cols" data-top>
            <BestEffortsCard p={p} ca={ca} cb={cb} style={{ flex: "1 1 420px" }} />
            <HrZonesCard p={p} style={{ flex: "1 1 380px" }} />
          </div>
        </>
      ) : FOOT.includes(family) ? (
        <>
          <div className="ad-cols">
            {coach({ flex: "1.2 1 440px" })}
            {alike && ca && cb ? <AheadCard p={p} a={ca} b={cb} style={{ flex: "1 1 380px" }} /> : null}
          </div>
          {raceable || (ca && cb) ? (
            <div className="ad-cols">
              {raceable ? <RaceCard p={p} a={ca!} b={cb!} route={route!} style={{ flex: "1.3 1 480px" }} /> : null}
              {ca && cb ? <SplitsCard p={p} a={ca} b={cb} style={{ flex: "1 1 420px" }} /> : null}
            </div>
          ) : null}
          <div className="ad-cols" data-top>
            <ChartsCard p={p} ca={ca} cb={cb} title={t("Charts")} style={{ flex: "1.6 1 560px" }} />
            <div className="ad-stack" style={{ flex: "1 1 340px" }}>
              <HrZonesCard p={p} />
              {family === "run" && ca && cb ? <FormCard p={p} a={ca} b={cb} /> : null}
            </div>
          </div>
        </>
      ) : family === "ride" ? (
        <>
          <div className="ad-cols">
            {coach({ flex: "1.2 1 440px" })}
            <BestPowerCard p={p} a={ca} b={cb} style={{ flex: "1 1 420px" }} />
          </div>
          <div className="ad-cols">
            {p.sameRoute && ca && cb ? <ClimbsCard p={p} a={ca} b={cb} style={{ flex: "1.4 1 520px" }} /> : null}
            <PowerZonesCard p={p} a={ca} b={cb} style={{ flex: "1 1 360px" }} />
            <HrZonesCard p={p} style={{ flex: "1 1 360px" }} />
          </div>
          <ChartsCard p={p} ca={ca} cb={cb} title={t("Speed and heart rate along the way")} elevation={!!p.a.detail.streams?.elevation} />
        </>
      ) : family === "swim" ? (
        <>
          <div className="ad-cols">
            {coach({ flex: "1.2 1 440px" })}
            <HrZonesCard p={p} style={{ flex: "1 1 380px" }} />
          </div>
          {sets?.main?.now && sets.main.was ? <MainSetCard p={p} now={sets.main.now} was={sets.main.was} /> : null}
          {sets || (swimA?.lengths.length && swimB?.lengths.length) ? (
            <div className="ad-cols" data-top>
              {sets ? <SetsCard p={p} pairs={sets.pairs} style={{ flex: "1.4 1 520px" }} /> : null}
              {swimA?.lengths.length && swimB?.lengths.length ? <StrokeMixCard p={p} a={swimA} b={swimB} style={{ flex: "1 1 360px" }} /> : null}
            </div>
          ) : <p className="notice" role="status">{t("Lengths, sets and strokes show once both swims' lengths are on this computer.")}</p>}
        </>
      ) : family === "strength" ? (
        <>
          <div className="ad-cols">
            {coach({ flex: "1.2 1 440px" })}
            {p.a.detail.extras?.strength?.muscles?.length && p.b.detail.extras?.strength?.muscles?.length
              ? <MuscleSetsCard p={p} a={p.a.detail.extras.strength.muscles} b={p.b.detail.extras.strength.muscles} style={{ flex: "1 1 380px" }} />
              : <HrZonesCard p={p} style={{ flex: "1 1 380px" }} />}
          </div>
          {liftsA && liftsB ? <ExercisesCard p={p} a={liftsA} b={liftsB} /> : <p className="notice" role="status">{t("Exercise by exercise shows once both workouts have their sets logged.")}</p>}
          {liftsA && liftsB ? <TimelineCard p={p} a={liftsA} b={liftsB} /> : null}
        </>
      ) : (
        <div className="ad-cols">
          {coach({ flex: "1.2 1 440px" })}
          <HrZonesCard p={p} style={{ flex: "1 1 420px" }} />
        </div>
      )}
    </>
  );
}

/** The three figures of Coach's take, for the family: each with this one's value, what it was, and who did better. */
function useFigures(p: Pair, ca: ReturnType<typeof useCourses>["a"], cb: ReturnType<typeof useCourses>["b"], sets: ReturnType<typeof useSwimSets>, liftsA: ReturnType<typeof exercisesOf>, liftsB: ReturnType<typeof exercisesOf>, effort: Effort | null): FindingFigure[] {
  return useMemo(() => {
    const A = activityOf(p.a), B = activityOf(p.b), family = p.a.family, day = formatDay(B.start);
    const out: FindingFigure[] = [];
    if (p.twoSports) {
      const za = p.a.detail.zones, zb = p.b.detail.zones;
      const hard = (z: typeof za) => { const total = z.reduce((s, x) => s + x.seconds, 0); return total > 0 ? z.slice(3).reduce((s, x) => s + x.seconds, 0) / total : null; };
      const ha = hard(za), hb = hard(zb);
      if (ha != null && hb != null) out.push({ label: t("Above threshold"), value: `${Math.round(ha * 100)}%`, note: t("was {value}", { value: `${Math.round(hb * 100)}%` }), winner: "same" });
      return out;
    }
    if (FOOT.includes(family)) {
      // On different routes: pace at the heart rate both held, and how each held up to the finish, before the rest.
      if (effort) {
        const [na, nb] = effort.atBpm;
        if (effort.bpm != null && na != null && nb != null) out.push(figure(t("Pace at {bpm} bpm", { bpm: effort.bpm }), `${clock(Math.round(paceIn(na * 1000)))} ${paceUnitLabel()}`, clock(Math.round(paceIn(nb * 1000))), na * 1000, nb * 1000, "lower", 0.5));
        const [fa, fb] = effort.fade;
        if (fa != null && fb != null) out.push(figure(t("Second-half fade"), `${(fa * 100).toFixed(1)}%`, `${(fb * 100).toFixed(1)}%`, fa, fb, "lower", 0.002));
      }
      const pb = perBeat(p);
      if (pb) out.push(figure(t("Metres a heartbeat"), `${heightIn(pb[0]).toFixed(3)} ${heightUnit()}`, heightIn(pb[1]).toFixed(3), pb[0], pb[1], "higher", 0.001));
      const steps = (d: typeof p.a.detail) => d.steps ?? [];
      const sa = steps(p.a.detail), sb = steps(p.b.detail);
      if (sa.length >= 3 && sa.length === sb.length && sa.every((s, i) => (s.name ?? "") === (sb[i].name ?? ""))) {
        // The workout's main step: the longest that isn't the first or the last.
        const mid = sa.slice(1, -1).map((s, i) => ({ s, i: i + 1 })).sort((x, y) => (y.s.distanceM ?? 0) - (x.s.distanceM ?? 0))[0];
        const pa = mid && mid.s.distanceM ? mid.s.durationS / mid.s.distanceM * 1000 : null, pbb = mid && sb[mid.i].distanceM ? sb[mid.i].durationS / (sb[mid.i].distanceM as number) * 1000 : null;
        if (mid && pa != null && pbb != null) out.push(figure(mid.s.name ?? t("Main set"), `${clock(Math.round(paceIn(pa)))} ${paceUnitLabel()}`, clock(Math.round(paceIn(pbb))), pa, pbb, "lower", 0.5));
      }
      // The last 2 km only mean the same stretch when the two covered about the same distance.
      if (ca && cb && similarDistance(p)) {
        const end = Math.min(lastValue(ca.dist), lastValue(cb.dist));
        const span = 2 * distanceStep();
        if (end >= 1.5 * span) {
          const x = spanSeconds(ca, end - span, end), y = spanSeconds(cb, end - span, end), d = x - y;
          out.push({ label: t("Last {distance}", { distance: `2 ${distanceUnit()}` }), value: secondsText(d), note: Math.abs(d) < 0.5 ? t("level with {day}", { day }) : d < 0 ? t("quicker than on {day}", { day }) : t("slower than on {day}", { day }), winner: Math.abs(d) < 0.5 ? "same" : d < 0 ? "this" : "other" });
        }
      }
    } else if (family === "ride") {
      if (A.avgPowerW && B.avgPowerW && A.avgHr && B.avgHr) out.push(figure(t("Power a heartbeat"), `${(A.avgPowerW / A.avgHr).toFixed(3)} W`, (B.avgPowerW / B.avgHr).toFixed(3), A.avgPowerW / A.avgHr, B.avgPowerW / B.avgHr, "higher", 0.0005));
      const pa = p.a.detail.streams?.power, pbw = p.b.detail.streams?.power;
      if (ca && cb && pa && pbw) {
        const [twentyA, fiveA] = bestPower(ca.powerTime, pa, [1200, 300]), [twentyB, fiveB] = bestPower(cb.powerTime, pbw, [1200, 300]);
        if (twentyA != null && twentyB != null) out.push(figure(t("Best {time}", { time: t("{n} min", { n: 20 }) }), `${Math.round(twentyA)} W`, String(Math.round(twentyB)), twentyA, twentyB, "higher", 0.5));
        else if (fiveA != null && fiveB != null) out.push(figure(t("Best {time}", { time: t("{n} min", { n: 5 }) }), `${Math.round(fiveA)} W`, String(Math.round(fiveB)), fiveA, fiveB, "higher", 0.5));
      }
      const za = p.a.detail.thresholds?.ftp;
      if (za && pa && pbw && ca && cb) {
        const above = (pw: readonly number[], dt: readonly number[]) => timeInZones(pw, dt, (v) => (v >= za ? 1 : 0), 2)[1];
        const x = above(pa, ca.dt), y = above(pbw, cb.dt);
        out.push(figure(t("Above FTP"), clock(Math.round(x)), clock(Math.round(y)), x, y, "none"));
      }
    } else if (family === "swim") {
      const sa = p.a.detail.extras?.swim, sb = p.b.detail.extras?.swim;
      const na = sa?.lengths.length ? swimNumbers(sa) : null, nb = sb?.lengths.length ? swimNumbers(sb) : null;
      if (na?.perStrokeM != null && nb?.perStrokeM != null) out.push(figure(t("Per stroke"), `${swimIn(na.perStrokeM).toFixed(2)} ${swimUnit()}`, swimIn(nb.perStrokeM).toFixed(2), na.perStrokeM, nb.perStrokeM, "higher", 0.005));
      if (na?.swolf != null && nb?.swolf != null) out.push(figure("SWOLF", na.swolf.toFixed(1), nb.swolf.toFixed(1), na.swolf, nb.swolf, "lower", 0.05));
      if (sets?.main?.now && sets.main.was) out.push(figure(t("Main set"), `${clock(Math.round(swimPaceIn(sets.main.now.avgRepS)))}`, clock(Math.round(swimPaceIn(sets.main.was.avgRepS))), sets.main.now.avgRepS, sets.main.was.avgRepS, "lower", 0.25));
    } else if (family === "strength" && liftsA && liftsB) {
      const pairs = matchLifts(liftsA, liftsB).filter((x) => x.now?.oneRepMax != null && x.was?.oneRepMax != null);
      const steps = pairs.map((x) => ({ x, d: (x.now!.oneRepMax as number) - (x.was!.oneRepMax as number) })).sort((m, n) => n.d - m.d);
      if (steps[0] && steps[0].d > 0.25) out.push({ label: t("Biggest step"), value: `+${Number(weightIn(steps[0].d).toFixed(1))} ${weightUnit()}`, note: t("{exercise}, est. 1RM", { exercise: steps[0].x.name }), winner: "this" });
      const held = matchLifts(liftsA, liftsB).find((x) => x.now?.top && x.was?.top && x.now.top.weightKg === x.was.top.weightKg && x.now.top.reps === x.was.top.reps && (x.now.top.weightKg ?? 0) > 0);
      if (held?.now?.top) out.push({ label: t("Held"), value: `${Number(weightIn(held.now.top.weightKg as number).toFixed(1))} ${weightUnit()} × ${held.now.top.reps}`, note: held.name, winner: "same" });
      const perSet = (list: typeof liftsA) => {
        const sets = (list ?? []).flatMap((x) => x.sets.filter((y) => !y.warmUp));
        const kg = sets.reduce((s, y) => s + (y.weightKg ?? 0) * (y.reps ?? 0), 0);
        return sets.length && kg > 0 ? kg / sets.length : null;
      };
      const sa = perSet(liftsA), sb = perSet(liftsB);
      if (sa != null && sb != null) out.push(figure(t("Volume a set"), `${Math.round(weightIn(sa))} ${weightUnit()}`, String(Math.round(weightIn(sb))), sa, sb, "higher", 0.5));
      const va = A.durationS, vb = B.durationS;
      out.push(figure(t("Time"), clock(Math.round(va)), clock(Math.round(vb)), va, vb, "none"));
    } else {
      const za = p.a.detail.zones, zb = p.b.detail.zones;
      const hard = (z: typeof za) => z.slice(3).reduce((s, x) => s + x.seconds, 0);
      if (za.length === 5 && zb.length === 5) out.push(figure(t("Above threshold"), clock(Math.round(hard(za))), clock(Math.round(hard(zb))), hard(za), hard(zb), "none"));
      // Lower is only better for the same work: here, about the same time.
      if (A.avgHr && B.avgHr) out.push(figure(t("Avg heart rate"), `${A.avgHr} bpm`, String(B.avgHr), A.avgHr, B.avgHr, within(A.durationS, B.durationS, 0.05) ? "lower" : "none", 2));
      if (A.load != null && B.load != null) out.push(figure(t("Load"), String(A.load), String(B.load), A.load, B.load, "none"));
    }
    return out.slice(0, 3);
  }, [p, ca, cb, sets, liftsA, liftsB, effort]);
}
