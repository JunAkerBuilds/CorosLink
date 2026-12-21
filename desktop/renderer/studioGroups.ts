// Groups of layers in Studio: hours, minutes and seconds that move as one. They are the design's own `editorGroups`
// (saved with the face, one set per display), which the MCP commands and CorosLink's files use too. The watch never
// sees them. A group holds layer ids; a spot (Bluetooth: on, off, airplane…) is held by all its images' ids.
import { language, t, tx } from "@/lib/i18n";
import { syncLegacyWatchfaceGroups } from "../watchface/engine/watchfaceEditorLayout";
import type { Design, EditorLayer } from "./studioFace";
import { canMove, isLocked, lockIds, nudge } from "./studioEdits";

export interface LayerGroupRow { id: string; name: string; layers: EditorLayer[] }

/** The groups as the editor shows them, their layers in panel order. One left with a single row isn't shown. */
export function groupsOf(design: Design, rows: EditorLayer[]): LayerGroupRow[] {
  return (syncLegacyWatchfaceGroups(design).editorGroups ?? [])
    .map((g) => ({ id: g.id, name: g.name, layers: rows.filter((r) => lockIds(r).some((id) => g.layerIds.includes(id))) }))
    .filter((g) => g.layers.length > 1);
}

export const groupOfLayer = (groups: LayerGroupRow[], id: string | null | undefined) => groups.find((g) => g.layers.some((l) => l.id === id)) ?? null;

/** The group that is exactly this selection. */
export const groupSelected = (groups: LayerGroupRow[], selected: EditorLayer[]) =>
  groups.find((g) => g.layers.length === selected.length && g.layers.every((l) => selected.some((s) => s.id === l.id))) ?? null;

/** What a click on a layer picks: its group, or the layer alone when one part of that group is already picked. */
export function unitOf(groups: LayerGroupRow[], layer: EditorLayer, selected: EditorLayer[]): EditorLayer[] {
  const group = groupOfLayer(groups, layer.id);
  if (!group || (selected.length === 1 && group.layers.some((l) => l.id === selected[0]!.id))) return [layer];
  return group.layers;
}

/** The selection as things to line up: a group with other layers beside it is one, and keeps its own arrangement. */
export function unitsOf(groups: LayerGroupRow[], selected: EditorLayer[]): EditorLayer[][] {
  if (groupSelected(groups, selected)) return selected.map((l) => [l]);
  const done = new Set<string>();
  return selected.flatMap((l) => {
    if (done.has(l.id)) return [];
    const unit = groupOfLayer(groups, l.id)?.layers.filter((m) => selected.some((s) => s.id === m.id)) ?? [l];
    for (const m of unit) done.add(m.id);
    return [unit];
  });
}

/** The selected layers a drag or an arrow key moves. A whole group with a locked part stays put rather than come apart. */
export function moversOf(design: Design, groups: LayerGroupRow[], selected: EditorLayer[]): EditorLayer[] {
  const has = (l: EditorLayer) => selected.some((s) => s.id === l.id);
  const held = groups.filter((g) => g.layers.every(has) && g.layers.some((l) => isLocked(design, l)));
  return selected.filter((l) => canMove(l) && !isLocked(design, l) && !groupOfLayer(held, l.id));
}

/** Moves layers together. Two that share one place on the watch move once, not twice. */
export function nudgeAll(design: Design, layers: EditorLayer[], dx: number, dy: number): Design {
  const places = new Set<string>();
  return layers.reduce((d, l) => {
    const place = l.capabilities.position ? l.layoutGroupId : undefined;
    if (place && places.has(place)) return d;
    if (place) places.add(place);
    return nudge(d, l, dx, dy);
  }, design);
}

/** What the group is called to begin with: "Time and battery", or "Group 2" when its parts are of many kinds. */
export function groupName(layers: EditorLayer[], groups: LayerGroupRow[]): string {
  const kinds = [...new Set(layers.map(kindName))];
  if (kinds.length === 1 && kinds[0]) return kinds[0];
  if (kinds.length === 2 && kinds[0] && kinds[1]) return t("{a} and {b}", { a: kinds[0], b: language() === "de" ? kinds[1] : kinds[1].toLocaleLowerCase() });
  let n = groups.length + 1;
  while (groups.some((g) => g.name === t("Group {n}", { n }))) n++;
  return t("Group {n}", { n });
}
function kindName(l: EditorLayer): string | null {
  const about = `${l.kind} ${l.nativeDataId ?? ""} ${l.configAssetId ?? ""} ${l.metricId ?? ""}`;
  if (/battery/i.test(about)) return tx("face group", "Battery");
  if (/weather/i.test(about)) return tx("face group", "Weather");
  if (l.kind === "date" || l.kind === "weekday") return tx("face group", "Date");
  if (l.kind === "time" || l.kind === "seconds" || l.staticSeparatorId === "colon" || l.ampmIndicator) return tx("face group", "Time");
  return null;
}

/** Groups these rows. Any group they already belong to gives them up. */
export function groupLayers(design: Design, layers: EditorLayer[], name: string): Design {
  const rows = layers.filter(canMove);
  if (rows.length < 2) return design;
  const layerIds = rows.flatMap(lockIds);
  const rest = without(design, layerIds).editorGroups ?? [];
  let n = rest.length + 1;
  while (rest.some((g) => g.id === `group-${n}`)) n++;
  return syncLegacyWatchfaceGroups({ ...design, editorGroups: [...rest, { id: `group-${n}`, name, layerIds }] });
}

const groupsIn = (design: Design) => syncLegacyWatchfaceGroups(design).editorGroups ?? [];

export const ungroup = (design: Design, id: string): Design =>
  syncLegacyWatchfaceGroups({ ...design, editorGroups: groupsIn(design).filter((g) => g.id !== id) });

export function renameGroup(design: Design, id: string, name: string): Design {
  const next = name.trim(), was = groupsIn(design).find((g) => g.id === id);
  if (!next || !was || was.name === next) return design;
  return syncLegacyWatchfaceGroups({ ...design, editorGroups: groupsIn(design).map((g) => (g.id === id ? { ...g, name: next } : g)) });
}

/** Takes layers out of their groups; a group left with one layer goes. */
function without(design: Design, ids: string[]): Design {
  const groups = groupsIn(design);
  if (!groups.some((g) => g.layerIds.some((id) => ids.includes(id)))) return design;
  return syncLegacyWatchfaceGroups({ ...design, editorGroups: groups.map((g) => ({ ...g, layerIds: g.layerIds.filter((id) => !ids.includes(id)) })) });
}
export const leaveGroups = (design: Design, layer: EditorLayer): Design => without(design, lockIds(layer));
