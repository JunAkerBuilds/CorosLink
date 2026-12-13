"use client";
// "Compare with…": up to three more of the same sport to put beside an activity. Suggestions first (the last time on
// this route, a year ago on it, the same distance elsewhere), then every one of that sport, filtered and searched.
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui";
import { Dialog } from "@/components/ui/Dialog";
import { loadCompareChoices, type CompareChoices } from "@/data/compare";
import { useLoaded } from "@/data/core";
import { formatDay, formatDistance, formatPaceValue, paceOver } from "@/lib/activities";
import { exact } from "@/lib/activityDetail";
import { compareHref, filterCandidates, MAX_OTHERS, type Candidate, type PickFilter, type SuggestionWhy } from "@/lib/compare";
import { locale, msg, t } from "@/lib/i18n";
import { Swatch, sideColors } from "./parts";
import "@/app/(app)/activities/compare.css";

const WHY: Record<SuggestionWhy, string> = {
  lastRoute: msg("Last time on this route"), yearAgo: msg("A year ago, same route"), sameDistance: msg("Same distance, other route"), before: msg("Earlier"),
};
/** One row of the list, in pixels: the list draws only the rows in view. */
const ROW = 52;
const VIEW = 5 * ROW;

export default function ComparePicker({ id, picked, onClose }: { id: string; picked?: readonly string[]; onClose: () => void }) {
  const state = useLoaded(() => loadCompareChoices(id), id);
  const name = state.status === "ready" && state.data ? state.data.subject.name : "";
  return (
    <Dialog wide className="cmp-pick" title={name ? t("Compare {name} with…", { name }) : t("Compare")} onClose={onClose}>
      {(close) => state.status === "loading" ? <div className="skeleton" style={{ minHeight: 420 }} aria-busy="true" />
        : state.status === "error" ? <p className="dlg-error" role="alert">{state.error.message}</p>
        : !state.data ? <p className="dlg-error" role="alert">{t("Activity not found")}</p>
        : <Picker choices={state.data} preset={picked} close={close} />}
    </Dialog>
  );
}

function Picker({ choices, preset, close }: { choices: CompareChoices; preset?: readonly string[]; close: () => void }) {
  const router = useRouter();
  const { subject: a, family, candidates, suggested } = choices;
  const routes = candidates.filter((c) => c.sameRoute).length, similar = candidates.filter((c) => c.similar).length;
  const [filter, setFilter] = useState<PickFilter>(routes ? "route" : similar ? "distance" : "all");
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<readonly string[]>(() => (preset?.length ? preset.filter((x) => x !== a.id) : suggested.slice(0, 1).map((s) => s.id)).slice(0, MAX_OTHERS));
  const [top, setTop] = useState(0);
  const tag = locale();
  const labels = useMemo(() => new Map(candidates.map((c) => [tag + c.start, formatDay(c.start)])), [tag, candidates]);
  const shown = useMemo(() => filterCandidates(candidates, filter, query, (start) => labels.get(tag + start) ?? ""),
    [candidates, filter, query, labels, tag]);
  const byId = useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates]);
  const full = sel.length >= MAX_OTHERS;
  const toggle = (cid: string) => setSel((now) => (now.includes(cid) ? now.filter((x) => x !== cid) : now.length >= MAX_OTHERS ? now : [...now, cid]));
  const pace = (c: Pick<Candidate, "distanceM" | "durationS">) => formatPaceValue(a.sport, paceOver(a.sport, c.distanceM, c.durationS));
  const distance = (c: Pick<Candidate, "distanceM">) => (c.distanceM ? formatDistance({ sport: a.sport, distanceM: c.distanceM }) : "—");
  const go = () => { close(); router.push(compareHref([a.id, ...sel])); };
  const filters: [PickFilter, string, number][] = a.distanceM ? [["route", t("Same route"), routes], ["distance", t("Similar distance"), similar], ["all", t("All"), candidates.length]] : [["all", t("All"), candidates.length]];

  const first = Math.max(0, Math.floor(top / ROW) - 3), last = Math.min(shown.length, Math.ceil((top + VIEW) / ROW) + 3);
  return (
    <div className="cmp-pick-body" style={sideColors(family)}>
      <p className="cmp-pick-sub"><Swatch side="this" /><b>{formatDay(a.start)}</b>{[a.distanceM ? formatDistance(a) : null, exact(a.durationS), a.distanceM ? pace(a) : null].filter(Boolean).map((x) => ` · ${x}`).join("")}</p>

      {suggested.length ? (
        <>
          <span className="cmp-pick-label">{t("Suggested")}</span>
          <div className="cmp-sugs">
            {suggested.map((s) => {
              const c = byId.get(s.id);
              if (!c) return null;
              const on = sel.includes(c.id);
              return (
                <button key={c.id} type="button" className="cmp-sug" aria-pressed={on} disabled={!on && full} onClick={() => toggle(c.id)}>
                  <span className="cmp-sug-why">{s.why === "sameDistance" && !c.routed ? t("Same distance") : t(WHY[s.why])}<i aria-hidden="true" data-on={on || undefined} /></span>
                  <b>{c.name}</b>
                  <small>{formatDay(c.start)} {c.start.slice(0, 4)}</small>
                  {s.sketch ? <svg aria-hidden="true" className="cmp-sketch" viewBox="0 0 200 44" preserveAspectRatio="xMidYMid meet"><path d={s.sketch} /></svg> : null}
                  <span className="cmp-sug-figs">
                    {c.distanceM ? <span><small>{t("Distance")}</small><b className="num">{distance(c)}</b></span> : null}
                    <span><small>{t("Time")}</small><b className="num">{exact(c.durationS)}</b></span>
                    {c.distanceM && pace(c) !== "—" ? <span><small>{a.sport === "Ride" ? t("Avg speed") : t("Avg pace")}</small><b className="num">{pace(c)}</b></span> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      ) : null}

      <div className="cmp-pick-tools">
        <div role="group" aria-label={t("Show")} className="cmp-seg">
          {filters.map(([value, label, count]) => (
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => { setFilter(value); setTop(0); }}>{label}<span>{count}</span></button>
          ))}
        </div>
        <label className="act-search cmp-search">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2, strokeLinecap: "round", flex: "none" }}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
          <input type="search" aria-label={t("Search by name or date")} placeholder={t("Search by name or date")} value={query} onChange={(e) => { setQuery(e.target.value); setTop(0); }} />
        </label>
      </div>

      <div className="cmp-list" role="list" aria-label={t("Activities")} style={{ height: Math.min(VIEW, Math.max(ROW, shown.length * ROW)) }} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
        {shown.length === 0 ? <p className="cmp-none">{t("Nothing matches.")}</p> : (
          <div style={{ height: shown.length * ROW, position: "relative" }}>
            {shown.slice(first, last).map((c, k) => {
              const on = sel.includes(c.id);
              return (
                <label key={c.id} role="listitem" className="cmp-row" data-on={on || undefined} data-plain={a.distanceM ? undefined : ""} style={{ top: (first + k) * ROW }}>
                  <input type="checkbox" className="act-check" checked={on} disabled={!on && full} onChange={() => toggle(c.id)} aria-label={`${c.name}, ${formatDay(c.start)}`} />
                  <span className="cmp-row-day">{formatDay(c.start)}{c.start.slice(0, 4) !== a.start.slice(0, 4) ? ` ${c.start.slice(0, 4)}` : ""}</span>
                  <span className="cmp-row-name"><b>{c.name}</b><small>{c.sameRoute ? t("Same route") : c.similar ? t("Similar distance") : ""}</small></span>
                  {a.distanceM ? <span className="num ad-r">{distance(c)}</span> : null}
                  <span className="num ad-r">{exact(c.durationS)}</span>
                  {a.distanceM ? <span className="num ad-r">{c.distanceM ? pace(c) : ""}</span> : null}
                </label>
              );
            })}
          </div>
        )}
      </div>

      <div className="cmp-pick-foot">
        <span><b>{t("{n} picked", { n: sel.length })}</b><small>{t("Pick up to 3. Only this sport is offered, so every number lines up.")}</small></span>
        <span className="dlg-foot">
          <Button onClick={close}>{t("Cancel")}</Button>
          <Button variant="primary" disabled={sel.length === 0} onClick={go}>{t("Compare")}</Button>
        </span>
      </div>
    </div>
  );
}
