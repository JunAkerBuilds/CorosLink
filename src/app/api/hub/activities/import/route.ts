// Importing one activity from a file on this computer: its .fit or .tcx, uploaded to the COROS account.
import { hubRoute, withSession } from "@/server/hub/http";
import { HubInvalid, HubNotWired } from "@/server/hub/errors";
import { activityFileOf, MAX_ACTIVITY_FILE, sha256Hex, stsRequestURL, timezoneQuarters, uploadActivityFile } from "@/server/hub/upload";
import { t } from "@/lib/i18n";

async function readCappedBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!request.body) return new Uint8Array(await request.arrayBuffer());
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        throw new HubInvalid(t("That file is too large to send to COROS."));
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

/**
 * The file's bytes as the body, `?timezone=` in quarter hours. Answers `{ importId }`. The file's type is read from
 * its bytes (gzipped or not), and a region COROS uploads aren't connected for is refused before anything is sent.
 */
export const POST = hubRoute({ write: true }, async (request) => {
  const zone = request.nextUrl.searchParams.get("timezone") ?? "";
  const timezone = timezoneQuarters(/^-?\d{1,2}$/.test(zone) ? Number(zone) : undefined);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_ACTIVITY_FILE) throw new HubInvalid(t("That file is too large to send to COROS."));
  const raw = await readCappedBody(request, MAX_ACTIVITY_FILE);
  if (raw.length === 0) throw new HubInvalid(t("That file is empty."));
  return withSession(async (session) => {
    if (!stsRequestURL(session.baseURL)) throw new HubNotWired(t("Sending activities to COROS is connected for the Global and Europe regions only. Your COROS account is in another region."));
    const { ext, bytes } = activityFileOf(raw);
    return uploadActivityFile(session, { name: `clink-file-${sha256Hex(bytes).slice(0, 16)}.${ext}`, bytes }, { timezone, signal: request.signal });
  });
});
