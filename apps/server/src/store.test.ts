import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanName, DrawingStore } from "./store";

let dir: string;
let store: DrawingStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cad-store-"));
  store = new DrawingStore(join(dir, "data")); // created on first upload
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const bytes = new Uint8Array([0x30, 0x0a, 0x45, 0x4f, 0x46, 0x0a, 0xff]);

describe("DrawingStore", () => {
  it("stores the exact bytes and returns them", async () => {
    const meta = await store.add("plan.dxf", bytes);
    expect(meta).toMatchObject({ name: "plan.dxf", size: 7 });
    expect(meta.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await store.original(meta.id)).toEqual(bytes);
    expect(await store.meta(meta.id)).toEqual(meta);
  });

  it("keeps the original read-only", async () => {
    const meta = await store.add("plan.dxf", bytes);
    const mode = statSync(join(store.dir, meta.id, "original.dxf")).mode & 0o777;
    expect(mode & 0o222).toBe(0);
  });

  it("returns undefined for unknown ids and ids that are not ours", async () => {
    expect(await store.meta("00000000-0000-4000-8000-000000000000")).toBeUndefined();
    expect(await store.original("../../etc/passwd")).toBeUndefined();
    expect(await store.meta("..")).toBeUndefined();
  });

  it("lists drawings newest first and ignores other files", async () => {
    expect(await store.list()).toEqual([]); // no folder yet
    const a = await store.add("a.dxf", bytes);
    await new Promise((r) => setTimeout(r, 5));
    const b = await store.add("b.dxf", bytes);
    writeFileSync(join(store.dir, "notes.txt"), "x");
    expect((await store.list()).map((m) => m.id)).toEqual([b.id, a.id]);
  });
});

describe("cleanName", () => {
  it("drops folders and control characters, keeps Hebrew", () => {
    expect(cleanName("../../x/תוכנית קומה.dxf")).toBe("תוכנית קומה.dxf");
    expect(cleanName("C:\\Users\\me\\plan.dxf")).toBe("plan.dxf");
    expect(cleanName("a\nb\x00.dxf")).toBe("ab.dxf");
  });

  it("falls back to drawing.dxf and limits the length", () => {
    expect(cleanName(undefined)).toBe("drawing.dxf");
    expect(cleanName("  ")).toBe("drawing.dxf");
    expect(Array.from(cleanName("א".repeat(500))).length).toBe(200);
  });
});
