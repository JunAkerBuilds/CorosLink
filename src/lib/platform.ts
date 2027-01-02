// Parts the desktop app (desktop/renderer/main.tsx) puts into the screens in src/, set before the first render.
import type { ComponentType, ReactNode } from "react";
import type { Origin } from "@/data/core";
import type { PlacedPoint } from "@/data/activities";
import type { Span } from "@/lib/activities";

export const platformSlots: {
  /** The profile at the top of Connections (the desktop's This computer). */
  connectProfile?: ComponentType;
  /** Under the COROS sign-in on Connections, while signed in (the desktop's activities from the COROS account). */
  hubSignedIn?: ComponentType;
  /** More rows in Connections' Training data area (`ConnectRow`s from connect/parts). */
  connectTraining?: ComponentType;
  /** Rows in Connections' Health area, before Apple Health (the desktop's sleep and daily health from COROS MCP). */
  connectHealth?: ComponentType;
  /** Connections' Coach AI rows, in place of the one-key row (the desktop's providers, from its Coach settings). */
  connectCoach?: ComponentType;
  /** Areas of their own in Connections, after Coach AI (the desktop's MCP, Maps, Media, Watch faces, Privacy). */
  connectMore?: ComponentType;
  /** Under "Nothing from your phone yet" on Health and Sleep: another way to get them (the desktop's COROS MCP). */
  healthEmpty?: ComponentType;
  /** Which "where these numbers come from" badges to show; every one when unset. Sample data always shows. */
  originShown?: (origin: Origin) => boolean;
  /** Where the host app picks Coach's AI, instead of pasting an Anthropic key here. */
  aiSettingsHref?: string;
  /** In Coach's message box: the host app's own AI, model and power level picker, in place of the read-only label. */
  coachAI?: ComponentType;
  /** Coach's first screen while no AI is set up: the host app's ways to set one up, in place of one "Set up AI" button. */
  coachSetup?: ComponentType;
  /** Over Coach's message box: something the athlete should know about Coach (the desktop's new COROS tools). `busy`
   *  while an answer is on its way. */
  coachNote?: ComponentType<{ busy: boolean }>;
  /** In the dashboard's header, before the weather (the desktop's C-LINK Mobile beta invite while no phone is paired). */
  dashboardNote?: ComponentType;
  /** The host app's Settings page, linked from the account menu. */
  settingsHref?: string;
  /** A row the host app adds to the account menu, after Settings (the desktop's Updates, with its flyout). */
  accountItem?: ComponentType;
  /** A mark on the account button, such as a dot when the host app wants attention (an update is waiting). */
  accountBadge?: ComponentType;
  /** Something the host app shows at the top of the sidebar, before the brand (the desktop's back and forward arrows).
   *  It is handed the panel's fold button and shows it with its own controls; the brand row then goes without it. */
  railTop?: ComponentType<{ toggle: ReactNode }>;
  /** Something the host app shows at the foot of the sidebar, above the watch and account (the desktop's Local-Only chip). */
  railNote?: ComponentType;
  /** Sidebar items only the host app has (the desktop's Media), placed after the web app's own in their group. */
  nav?: readonly NavItem[];
  /** A line on Watch under the sync line, saying how the watch is linked to this device right now (the desktop's USB). */
  watchLink?: ComponentType;
  /** Under that line on Watch: how the watch syncs with this device and its own actions (the desktop's Local mode). */
  watchPanel?: ComponentType;
  /** Cards at the top of Watch's board, before the watch's settings (the desktop's Last sync, On this computer). */
  watchCards?: ComponentType;
  /** Cards at the foot of Watch's board (the desktop's Watch tools). */
  watchTools?: ComponentType;
  /** On an activity's page, beside export: the host app's trimming of the recording (the desktop's Trim activity).
   *  `map` is the pill in the map controls beside "Show the whole route"; default is a header button for routes without a map. */
  activityTrim?: ComponentType<{ id: string; variant?: "map" | "default" }>;
  /** On an activity's page, in place of Export FIT: the host app's export (the desktop's FIT, GPX, TCX, KML, CSV). */
  activityExport?: ComponentType<{ id: string }>;
  /** An activity's route on a real map when the site has no Mapbox token (the desktop's MapLibre over open tiles). */
  activityMap?: ComponentType<ActivityMapProps>;
  /** On Activities, beside Export CSV and in the picked bar: the host app's export of those activities' files. */
  activitiesExport?: ComponentType<{ ids: readonly string[] }>;
  /** On Calendar, in the page header: syncing with Apple Calendar / Google Calendar and exporting .ics. */
  calendarSync?: ComponentType;
} = {};

export interface ActivityMapProps {
  route: readonly PlacedPoint[];
  distanceM: number;
  /** Metres from the start at the marker, when the recording says. */
  at: number | null;
  /** A chosen split or lap, in metres, drawn brighter. */
  span: Span | null;
  hue: string;
  /** Keep the marker in the middle as it moves. */
  follow: boolean;
  /** Goes up each time the whole route should be brought back into view. */
  fit: number;
  /** The map can't be drawn: show the sketch. */
  onFail: () => void;
}

export interface NavItem { href: string; label: string; group: number; icon: string }
