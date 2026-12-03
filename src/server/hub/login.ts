// The saved COROS login, kept by the main process (desktop/main/corosLogin.ts): what lets Training Hub sign in again
// when COROS ends the session, as CorosLink did. Without one (no keychain, "Remember" off, or tests) a session COROS
// ends stays ended until the athlete signs in on Connections.
import type { HubSession } from "./client";

export interface HubLogin {
  /** The saved login's email, or null when none is kept. */
  email(): Promise<string | null>;
  /** Keeps the email and the password's MD5 for signing in again; false where it can't be kept (no keychain). */
  remember(account: string, pwdHash: string): Promise<boolean>;
  forget(): Promise<void>;
  /**
   * A session in place of the one whose token COROS refused: one re-login at a time, written to the store on this
   * computer. Throws when there is no saved login, COROS wants its emailed code, or it refused the login.
   */
  renew(deadToken: string): Promise<{ session: HubSession; email: string }>;
}

const slot = globalThis as typeof globalThis & { __clinkHubLogin?: HubLogin };
export const setHubLogin = (login: HubLogin | undefined): void => { slot.__clinkHubLogin = login; };
export const hubLogin = (): HubLogin | undefined => slot.__clinkHubLogin;
