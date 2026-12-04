// The Route history card's shape: every time the athlete did the same route (or, without GPS, about the same
// distance), oldest first, so the card can chart them over time and list the few that matter.

/** One activity on the route, with its figures already written in the athlete's units. */
export interface RouteRun {
  id: string;
  /** YYYY-MM-DD on the athlete's clock. */
  day: string;
  /** "1 Dec". */
  label: string;
  /** Start, seconds since 1970: places the dot in time. */
  at: number;
  /** Metres per second over the whole activity. Faster is higher on the chart. */
  mps: number;
  /** "5:08.42 /km", "31.2 km/h", "1:52.10 /100 m". */
  paceText: string;
  hr?: number;
  /** Metres per heartbeat, from the averages. */
  perBeat?: number;
  /** The activity Coach was asked about. */
  given?: true;
  /** The fastest of them. */
  best?: true;
  /** One of the two or three listed under the chart. */
  listed?: true;
}

export interface RoutesCard {
  kind: "routes";
  id: string;
  eyebrow: string;
  title: string;
  read?: string;
  /** True when matched on the GPS route; false when only on distance or name. */
  route: boolean;
  activityId: string;
  /** Oldest first. */
  runs: RouteRun[];
  chartLabel: string;
}
