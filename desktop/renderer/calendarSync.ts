// Renderer client for /api/desktop/calendar-sync (main: desktop/main/calendar/service.ts).
import { t } from "@/lib/i18n";
import type {
  CalendarExportResult,
  CalendarProviderId,
  CalendarSyncOptions,
  CalendarSyncRunResult,
  CalendarSyncStatus,
} from "../shared/calendarSync";

const ENDPOINT = "/api/desktop/calendar-sync";

export const APPLE_APP_PASSWORD_URL = "https://account.apple.com/account/manage/section/security";
export const GOOGLE_CLOUD_CREDENTIALS_URL = "https://console.cloud.google.com/apis/credentials";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const answer = await fetch(`${ENDPOINT}${path}`, {
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", "X-Clink-Hub": "1", ...init?.headers },
  });
  const body = (await answer.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!answer.ok || !body) throw new Error(body?.error?.message ?? t("That didn't work."));
  return body;
}

const post = <T,>(path: string, body: unknown = {}) =>
  call<T>(path, { method: "POST", body: JSON.stringify(body) });

export const readCalendarSync = () => call<CalendarSyncStatus>("");
export const updateCalendarOptions = (patch: Partial<CalendarSyncOptions>) => post<CalendarSyncStatus>("/options", patch);

export const connectAppleCalendar = (email: string, password: string) =>
  post<CalendarSyncStatus>("/apple/connect", { email, password });
export const refreshAppleCalendars = () => post<CalendarSyncStatus>("/apple/calendars");
export const setAppleCalendar = (calendarId: string) => post<CalendarSyncStatus>("/apple/calendar", { calendarId });
export const createAppleCalendar = (name = "C-LINK") => post<CalendarSyncStatus>("/apple/calendar", { create: name });
export const disconnectAppleCalendar = () => post<CalendarSyncStatus>("/apple/disconnect");

export const saveGoogleCredentials = (clientId: string, clientSecret: string) =>
  post<CalendarSyncStatus>("/google/credentials", { clientId, clientSecret });
export const connectGoogleCalendar = () => post<CalendarSyncStatus>("/google/connect");
export const refreshGoogleCalendars = () => post<CalendarSyncStatus>("/google/calendars");
export const setGoogleCalendar = (calendarId: string) => post<CalendarSyncStatus>("/google/calendar", { calendarId });
export const createGoogleCalendar = (name = "C-LINK") => post<CalendarSyncStatus>("/google/calendar", { create: name });
export const disconnectGoogleCalendar = (clearCredentials = false) =>
  post<CalendarSyncStatus>("/google/disconnect", { clearCredentials });

export const syncCalendarsNow = (provider: CalendarProviderId | "all" = "all") =>
  post<CalendarSyncRunResult>("/sync", { provider });
export const exportCalendarIcs = () => post<CalendarExportResult>("/export-ics");
export const revealExportedIcs = () => void fetch(`${ENDPOINT}/reveal`, { method: "POST", headers: { "X-Clink-Hub": "1" } }).catch(() => undefined);
