// Where /api/map/token finds the Mapbox token the athlete saved in Connections (desktop/main/maps/mapbox.ts). The main
// process sets the source at launch; before then, and in tests, there is none.
type MapTokenSource = () => Promise<string | null>;
const local = globalThis as typeof globalThis & { __clinkMapToken?: MapTokenSource };

export const setMapTokenSource = (source: MapTokenSource): void => { local.__clinkMapToken = source; };

/** The saved token, or null when none is saved (or it can't be read). */
export async function savedMapToken(): Promise<string | null> {
  try {
    return (await local.__clinkMapToken?.()) ?? null;
  } catch {
    return null;
  }
}
