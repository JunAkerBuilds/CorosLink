// Shared types for Apple Calendar (iCloud CalDAV), Google Calendar (OAuth 2.0) and .ics export.
// Kept free of Node/Electron imports so both desktop/main and desktop/renderer can share it cleanly.

export type CalendarProviderId = "apple" | "google";
export type LookbackDays = 30 | 90 | 365 | 0;

export interface RemoteCalendar {
  id: string;
  name: string;
  primary?: boolean;
  color?: string;
}

export interface SyncCounts {
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  total: number;
}

export interface CalendarSyncOptions {
  includePlanned: boolean;
  includeCompleted: boolean;
  autoSync: boolean;
  lookbackDays: LookbackDays;
}

export interface AppleCalendarStatus {
  connected: boolean;
  email: string | null;
  calendarId: string | null;
  calendarName: string | null;
  calendars: RemoteCalendar[];
  lastSyncAt: string | null;
  lastSyncCounts: SyncCounts | null;
  lastError: string | null;
  syncing: boolean;
}

export interface GoogleCalendarStatus {
  connected: boolean;
  hasCredentials: boolean;
  clientId: string | null;
  email: string | null;
  calendarId: string | null;
  calendarName: string | null;
  calendars: RemoteCalendar[];
  lastSyncAt: string | null;
  lastSyncCounts: SyncCounts | null;
  lastError: string | null;
  syncing: boolean;
}

export interface CalendarSyncStatus {
  options: CalendarSyncOptions;
  apple: AppleCalendarStatus;
  google: GoogleCalendarStatus;
  /** Number of C-LINK calendar items currently matching the chosen options. */
  itemCount: number;
}

export interface CalendarExportResult {
  saved: boolean;
  cancelled?: boolean;
  file?: string;
  count?: number;
}

export interface CalendarSyncRunResult {
  status: CalendarSyncStatus;
  results: Partial<Record<CalendarProviderId, SyncCounts | { error: string }>>;
}
