// The public Mapbox token the activity map asks for its tiles with: the one the athlete saved in Connections, Maps
// (desktop/main/maps/mapbox.ts), else MAPBOX_TOKEN from the environment (for development). It is a `pk.` token, made
// to be seen by browsers. With neither, routes go on MapLibre over open tiles.
import { json, notReady, readAccount } from "@/server/local/http";
import { savedMapToken } from "@/server/local/mapToken";

export async function GET(): Promise<Response> {
  if (!(await readAccount())) return notReady();
  const token = (await savedMapToken()) ?? process.env.MAPBOX_TOKEN?.trim();
  // Only a public token ever leaves the main process: a secret `sk.` one set by mistake is treated as none.
  return json({ token: token && token.startsWith("pk.") ? token : null });
}
