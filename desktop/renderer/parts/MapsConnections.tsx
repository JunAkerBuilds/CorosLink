// Connections' Maps area: the OpenRouteService key Route Studio can route with, the CARTO key for CARTO's Light and
// Dark base maps, and the Mapbox token activity maps draw with. Keys go to the main process, which keeps them
// encrypted (desktop/main/maps/routesService.ts, carto.ts, mapbox.ts); only Mapbox's public token goes back to the page.
import { useEffect, useState, type FormEvent } from "react";
import { ConnectArea, ConnectRow, Problem } from "@/app/(app)/connect/parts";
import { Button, Field, Switch } from "@/components/ui";
import { t } from "@/lib/i18n";
import type { RoutingConfig } from "../../maps/types";
import {
  CARTO_KEY_PAGE, CARTO_KEYS_PAGE, cartoConfig, checkCartoKey, checkMapboxKey, checkOrsKey, MAPBOX_TOKEN_PAGE, mapboxConfig, ORS_KEY_PAGE, routingConfig, said,
  setCartoKey, setMapboxKey, setRouting, type CartoConfig, type MapboxConfig,
} from "../maps";

const MAP_ICON = "M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14";

export function MapsArea() {
  return (
    <ConnectArea id="maps" title={t("Maps")} icon={MAP_ICON}>
      <CartoRow />
      <OrsRow />
      <MapboxRow />
    </ConnectArea>
  );
}

function OrsRow() {
  const [config, setConfig] = useState<RoutingConfig | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => { routingConfig().then(setConfig, (e: unknown) => setProblem(said(e))); }, []);

  const run = (work: () => Promise<RoutingConfig>) => {
    setBusy(true); setProblem(null); setNote(null);
    work().then(
      (next) => {
        setConfig(next);
        setNote(next.checked === "ok" ? t("OpenRouteService accepted the key.") : next.checked === "unreachable" ? t("Saved. OpenRouteService couldn't be reached to check the key; it's tried on your next route.") : null);
      },
      (e: unknown) => setProblem(said(e)),
    ).finally(() => setBusy(false));
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const clean = key.trim();
    if (clean) run(async () => { const next = await setRouting("ors", clean); setKey(""); return next; });
  };
  const remove = () => {
    if (confirm(t("Remove your OpenRouteService key from this computer? Routing goes back to keyless."))) run(() => setRouting("keyless", null));
  };

  const using = config?.engine === "ors";
  // Optional: Route Studio routes without it, so not having one never counts against the page.
  return (
    <ConnectRow id="ors" mono="OR" hue="mint" name="OpenRouteService" how={t("API key")} busy={busy || !config}
      standing={!config ? "quiet" : config.hasOrsKey ? "ok" : "quiet"}
      status={!config ? t("Checking…") : using ? t("In use") : config.hasOrsKey ? t("Key saved") : t("Not needed")}
      openLabel={config?.hasOrsKey ? t("Manage") : t("Add key")}>
      {config?.hasOrsKey ? (
        <dl className="cn-rows">
          <div className="cn-row-switch"><dt>{t("Use for Route Studio")}</dt><dd><Switch checked={using} disabled={busy} label={t("Use OpenRouteService for Route Studio")} onChange={(on) => run(() => setRouting(on ? "ors" : "keyless"))} /></dd></div>
        </dl>
      ) : null}
      <form className="cn-form" onSubmit={save}>
        <Field type="password" autoComplete="off" spellCheck={false} aria-label={t("OpenRouteService key")} disabled={busy || !config}
          placeholder={config?.hasOrsKey ? t("Key saved · paste a new one to replace it") : t("OpenRouteService key")} value={key} onChange={(e) => { setKey(e.target.value); setNote(null); }} />
        <Problem text={problem} />
        {note ? <p role="status" className="cn-note">{note}</p> : null}
        <div className="cn-card-actions">
          <Button type="submit" variant="primary" disabled={busy || !key.trim()}>{busy && key.trim() ? t("Checking…") : config?.hasOrsKey ? t("Replace key") : t("Save key")}</Button>
          {config?.hasOrsKey ? <Button disabled={busy} onClick={() => run(checkOrsKey)}>{t("Check key")}</Button> : null}
          {config?.hasOrsKey ? <Button disabled={busy} onClick={remove}>{t("Remove key")}</Button> : null}
          {config?.hasOrsKey ? null : <a className="btn btn-glass" href={ORS_KEY_PAGE} target="_blank" rel="noreferrer">{t("Get a free key")}</a>}
        </div>
      </form>
    </ConnectRow>
  );
}

function CartoRow() {
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => { cartoConfig().then((c) => setHasKey(c.hasKey), (e: unknown) => setProblem(said(e))); }, []);

  const run = (work: () => Promise<CartoConfig>) => {
    setBusy(true); setProblem(null); setNote(null);
    work().then(
      (c) => {
        setHasKey(c.hasKey); setKey("");
        setNote(!c.hasKey ? t("CARTO key removed.")
          : c.checked === "unreachable" ? t("Saved. CARTO couldn't be reached to check the key.")
          : t("CARTO accepted the key. CARTO Light and CARTO Dark are in Route Studio's base maps."));
      },
      (e: unknown) => setProblem(said(e)),
    ).finally(() => setBusy(false));
  };
  const save = (e: FormEvent) => { e.preventDefault(); const clean = key.trim(); if (clean) run(() => setCartoKey(clean)); };
  const remove = () => { if (confirm(t("Remove your CARTO key from this computer? Its base maps go away until you add one again."))) run(() => setCartoKey(null)); };

  return (
    <ConnectRow id="carto" mono="CA" hue="blue" name={t("CARTO Basemaps")} how={t("API key")} busy={busy || hasKey === null}
      standing={hasKey ? "ok" : "quiet"} status={hasKey === null ? t("Checking…") : hasKey ? t("Key saved") : t("Not needed")}
      openLabel={hasKey ? t("Manage") : t("Add key")}>
      <form className="cn-form" onSubmit={save}>
        <Field type="password" autoComplete="off" spellCheck={false} aria-label={t("CARTO key")} disabled={busy || hasKey === null}
          placeholder={hasKey ? t("Key saved · paste a new one to replace it") : t("Paste the key from CARTO's email")} value={key} onChange={(e) => { setKey(e.target.value); setNote(null); }} />
        <Problem text={problem} />
        {note ? <p role="status" className="cn-note">{note}</p> : null}
        <div className="cn-card-actions">
          <Button type="submit" variant="primary" disabled={busy || !key.trim()}>{busy && key.trim() ? t("Checking…") : hasKey ? t("Replace key") : t("Save key")}</Button>
          {hasKey ? <Button disabled={busy} onClick={() => run(checkCartoKey)}>{t("Check key")}</Button> : null}
          {hasKey ? <Button disabled={busy} onClick={remove}>{t("Remove key")}</Button> : null}
          <a className="btn btn-glass" href={hasKey ? CARTO_KEYS_PAGE : CARTO_KEY_PAGE} target="_blank" rel="noreferrer">{hasKey ? t("Manage keys") : t("Get a free key")}</a>
        </div>
      </form>
    </ConnectRow>
  );
}

function MapboxRow() {
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => { mapboxConfig().then((c) => setHasKey(c.hasKey), (e: unknown) => setProblem(said(e))); }, []);

  const run = (work: () => Promise<MapboxConfig>) => {
    setBusy(true); setProblem(null); setNote(null);
    work().then(
      (c) => {
        setHasKey(c.hasKey); setKey("");
        setNote(!c.hasKey ? t("Mapbox token removed. Activity maps use the open map.")
          : c.checked === "unreachable" ? t("Saved. Mapbox couldn't be reached to check the token.")
          : t("Mapbox accepted the token. Activity routes are drawn on Mapbox maps."));
      },
      (e: unknown) => setProblem(said(e)),
    ).finally(() => setBusy(false));
  };
  const save = (e: FormEvent) => { e.preventDefault(); const clean = key.trim(); if (clean) run(() => setMapboxKey(clean)); };
  const remove = () => { if (confirm(t("Remove your Mapbox token from this computer? Activity maps go back to the open map."))) run(() => setMapboxKey(null)); };

  // Optional: activity maps draw on MapLibre without it.
  return (
    <ConnectRow id="mapbox" mono="MB" hue="grey" name="Mapbox" how={t("Public token")} busy={busy || hasKey === null}
      standing={hasKey ? "ok" : "quiet"} status={hasKey === null ? t("Checking…") : hasKey ? t("Token saved") : t("Not needed")}
      openLabel={hasKey ? t("Manage") : t("Add token")}>
      <form className="cn-form" onSubmit={save}>
        <Field type="password" autoComplete="off" spellCheck={false} aria-label={t("Mapbox public token")} disabled={busy || hasKey === null}
          placeholder={hasKey ? t("Token saved · paste a new one to replace it") : t("Public token, starting pk.")} value={key} onChange={(e) => { setKey(e.target.value); setNote(null); }} />
        <Problem text={problem} />
        {note ? <p role="status" className="cn-note">{note}</p> : null}
        <div className="cn-card-actions">
          <Button type="submit" variant="primary" disabled={busy || !key.trim()}>{busy && key.trim() ? t("Checking…") : hasKey ? t("Replace token") : t("Save token")}</Button>
          {hasKey ? <Button disabled={busy} onClick={() => run(checkMapboxKey)}>{t("Check token")}</Button> : null}
          {hasKey ? <Button disabled={busy} onClick={remove}>{t("Remove token")}</Button> : null}
          <a className="btn btn-glass" href={MAPBOX_TOKEN_PAGE} target="_blank" rel="noreferrer">{hasKey ? t("Manage tokens") : t("Get a token")}</a>
        </div>
      </form>
    </ConnectRow>
  );
}
