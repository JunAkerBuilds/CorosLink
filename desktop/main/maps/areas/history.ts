// What Maps keeps about the watch, as JSON in its folder: the map areas put on the watch from here (with their
// files, so they can be taken off again over USB, and the Wi-Fi task id, so the watch's list can be labelled), and
// the routes sent to it (track ID and CRC16, so "on watch" can be told without asking it), the map areas downloaded
// to this computer for a later USB copy, and the watch last seen, so areas can be downloaded with none connected.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AreaHistory, SavedAreas } from "../../../maps/types";
import type { AreaFile } from "./client";

export interface AreaRecord extends AreaHistory { files: AreaFile[]; taskId?: string; model: string }
export interface RouteRecord { routeId: string; trackId: string; crc: number; name: string; at: string }

export interface SavedRecord extends SavedAreas { files: AreaFile[]; model: string }
export interface WatchRecord { name: string; model: string }

interface Kept { areas: AreaRecord[]; routes: RouteRecord[]; saved: SavedRecord[]; watch?: WatchRecord }

const MAX_AREAS = 200;

export class AreasHistory {
  private readonly file: string;
  private kept: Kept = { areas: [], routes: [], saved: [] };

  constructor(folder: string) {
    mkdirSync(folder, { recursive: true });
    this.file = path.join(folder, "history.json");
    try {
      const read = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Kept>;
      this.kept = {
        areas: Array.isArray(read.areas) ? read.areas : [], routes: Array.isArray(read.routes) ? read.routes : [],
        saved: Array.isArray(read.saved) ? read.saved : [],
        ...(typeof read.watch?.name === "string" && read.watch.name.trim() && typeof read.watch.model === "string" && read.watch.model.trim()
          ? { watch: { name: read.watch.name.trim(), model: read.watch.model.trim() } } : {}),
      };
    } catch { /* starts empty */ }
  }

  private save(): void {
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.kept, null, 2));
    renameSync(temp, this.file);
  }

  /** Newest first, as the page lists them (without the file lists). */
  areas(): AreaHistory[] {
    return this.kept.areas.map(({ id, label, tiles, fileCount, sizeBytes, via, at }) => ({ id, label, tiles, fileCount, sizeBytes, via, at }));
  }

  area(id: string): AreaRecord | undefined { return this.kept.areas.find((a) => a.id === id); }

  /** The label C-LINK gave a Wi-Fi task. */
  labelFor(taskId: string): string | undefined { return this.kept.areas.find((a) => a.taskId === taskId)?.label; }

  addArea(record: AreaRecord): void {
    this.kept.areas = [record, ...this.kept.areas.filter((a) => a.id !== record.id)].slice(0, MAX_AREAS);
    this.save();
  }

  removeArea(id: string): void {
    this.kept.areas = this.kept.areas.filter((a) => a.id !== id);
    this.save();
  }

  /** Files another kept area still uses: removing one area never takes a square another still needs. */
  filesInUseBesides(id: string): Set<string> {
    return new Set(this.kept.areas.filter((a) => a.id !== id).flatMap((a) => a.files.map((f) => `${f.layer}/${f.name}`)));
  }

  /** Downloaded to this computer, newest first (without the file lists). */
  saved(): SavedAreas[] {
    return this.kept.saved.map(({ id, label, tiles, fileCount, sizeBytes, at }) => ({ id, label, tiles, fileCount, sizeBytes, at }));
  }

  savedArea(id: string): SavedRecord | undefined { return this.kept.saved.find((a) => a.id === id); }

  addSaved(record: SavedRecord): void {
    this.kept.saved = [record, ...this.kept.saved.filter((a) => a.id !== record.id)].slice(0, MAX_AREAS);
    this.save();
  }

  removeSaved(id: string): void {
    this.kept.saved = this.kept.saved.filter((a) => a.id !== id);
    this.save();
  }

  /** Files another saved download still uses. */
  savedFilesBesides(id: string): Set<string> {
    return new Set(this.kept.saved.filter((a) => a.id !== id).flatMap((a) => a.files.map((f) => `${f.layer}/${f.name}`)));
  }

  /** The watch last connected or picked. */
  watch(): WatchRecord | undefined { return this.kept.watch; }

  noteWatch(watch: WatchRecord): void {
    if (this.kept.watch?.name === watch.name && this.kept.watch.model === watch.model) return;
    this.kept.watch = watch;
    this.save();
  }

  route(routeId: string): RouteRecord | undefined { return this.kept.routes.find((r) => r.routeId === routeId); }

  routeByTrack(trackId: string): RouteRecord | undefined { return this.kept.routes.find((r) => r.trackId === trackId); }

  noteRoute(record: RouteRecord): void {
    this.kept.routes = [record, ...this.kept.routes.filter((r) => r.routeId !== record.routeId)].slice(0, 500);
    this.save();
  }
}
