// Uploaded drawings on disk. Each drawing is a folder named by its id:
//   <dataDir>/<id>/original.dxf   the uploaded bytes, never changed (read-only)
//   <dataDir>/<id>/meta.json      name, size, sha256, upload time
//   <dataDir>/<id>/history.json   the edit history (done and undone commands)
// Saving never writes a DXF here: an edited file is built from the original
// and the edit commands on every save, so the original is always the base.

import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

/** The editor's history, kept so a reload (or another browser) continues where it was. */
export interface StoredHistory {
  /** Goes up by one with every write; a write names the revision it is based on. */
  revision: number;
  done: unknown[];
  undone: unknown[];
}

export const EMPTY_HISTORY: StoredHistory = { revision: 0, done: [], undone: [] };

export interface DrawingMeta {
  id: string;
  /** The uploaded file name, without any folder part. */
  name: string;
  size: number;
  sha256: string;
  uploadedAt: string;
}

/** Ids are UUIDs we create; anything else is not looked up on disk (no path tricks). */
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A safe display name: no folders, no control characters, at most 200 characters. */
export function cleanName(name: string | undefined): string {
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  const base = basename((name ?? "").replace(/\\/g, "/")).replace(/[\x00-\x1f\x7f]/g, "");
  const trimmed = Array.from(base.trim()).slice(0, 200).join("");
  return trimmed || "drawing.dxf";
}

export class DrawingStore {
  constructor(readonly dir: string) {}

  async add(name: string | undefined, bytes: Uint8Array): Promise<DrawingMeta> {
    const meta: DrawingMeta = {
      id: randomUUID(),
      name: cleanName(name),
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      uploadedAt: new Date().toISOString(),
    };
    // Write into a temporary folder, then rename: a drawing is either complete or absent.
    await mkdir(this.dir, { recursive: true });
    const tmp = join(this.dir, `.tmp-${meta.id}`);
    await mkdir(tmp);
    try {
      await writeFile(join(tmp, "original.dxf"), bytes, { mode: 0o444 });
      await writeFile(join(tmp, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
      await rename(tmp, join(this.dir, meta.id));
    } catch (err) {
      await rm(tmp, { recursive: true, force: true });
      throw err;
    }
    return meta;
  }

  /** The drawing's metadata, or undefined when there is no such drawing. */
  async meta(id: string): Promise<DrawingMeta | undefined> {
    if (!ID.test(id)) return undefined;
    try {
      return JSON.parse(await readFile(join(this.dir, id, "meta.json"), "utf8")) as DrawingMeta;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw err;
    }
  }

  /** The original uploaded bytes, or undefined when there is no such drawing. */
  async original(id: string): Promise<Uint8Array | undefined> {
    if (!(await this.meta(id))) return undefined;
    return new Uint8Array(await readFile(join(this.dir, id, "original.dxf")));
  }

  /** The drawing's edit history (empty until one is written), or undefined when there is no such drawing. */
  async history(id: string): Promise<StoredHistory | undefined> {
    if (!(await this.meta(id))) return undefined;
    let text: string;
    try {
      text = await readFile(join(this.dir, id, "history.json"), "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return EMPTY_HISTORY;
      throw err;
    }
    try {
      return JSON.parse(text) as StoredHistory;
    } catch {
      // Unreadable (written by hand, or a disk fault): the drawing still opens, without it.
      return EMPTY_HISTORY;
    }
  }

  /** Replaces the history; written to a temporary file and renamed, so it is never half written. */
  async setHistory(id: string, history: StoredHistory): Promise<void> {
    const file = join(this.dir, id, "history.json");
    const tmp = `${file}.tmp-${randomUUID()}`;
    try {
      // On disk before the rename, so a crash leaves the old file or the new one, whole.
      const handle = await open(tmp, "w");
      try {
        await handle.writeFile(JSON.stringify(history));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, file);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }

  /** All drawings, newest first. */
  async list(): Promise<DrawingMeta[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
    const metas = await Promise.all(names.filter((n) => ID.test(n)).map((n) => this.meta(n)));
    return metas
      .filter((m): m is DrawingMeta => m !== undefined)
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  }
}
