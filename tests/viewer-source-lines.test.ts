// The viewer fork tags every piece of geometry with the source line of the
// entity that drew it; the app maps that line to dxf-core's entity record (and
// so to the handle edits use). This checks, on every test file, that the two
// readers agree on where each entity starts.

import { describe, expect, it } from "vitest";
import { parseDxf, type DxfEntity } from "@cad/dxf-core";
import DxfParser from "dxf-viewer/src/parser/DxfParser.js";
import { DxfScene, type SerializedBatch } from "dxf-viewer/src/DxfScene.js";
import { listFixtures, readFixture } from "./helpers/fixtures";

/** The app shows model space only, like dxf-core, which leaves paper space out. */
const SCENE_OPTIONS = { suppressPaperSpace: true };

/** Point instance batches are indexed by vertex (one per point), like plain batches. */
const POINT_INSTANCE = 6;
const isPointInstance = (b: SerializedBatch) => b.key.geometryType === POINT_INSTANCE;

/** (line, start, end) triplets from every batch and chunk, plus the size each indexes into. */
function* ranges(batches: SerializedBatch[]) {
  for (const b of batches) {
    if (b.chunks) {
      for (const c of b.chunks) yield { r: c.sourceRanges, size: c.indicesSize };
    } else if (b.sourceRanges) {
      const size = b.transformsSize !== undefined ? b.transformsSize / 6 : b.verticesSize! / 2;
      yield { r: b.sourceRanges, size };
    }
  }
}

async function load(file: Buffer) {
  const bytes = new Uint8Array(file);
  const core = parseDxf(bytes);
  // The viewer must decode with the file's encoding, which dxf-core determines.
  const text = new TextDecoder(core.document.encoding).decode(bytes);
  const dxf = new DxfParser().parseSync(text);
  const scene = new DxfScene({ sceneOptions: SCENE_OPTIONS });
  await scene.Build(dxf, []); // no fonts: text draws nothing yet (fonts come with the text phase)
  return { core, dxf, scene: scene.scene };
}

const quiet = <T>(f: () => Promise<T>) => {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  return f().finally(() => Object.assign(console, { log, warn }));
};

/** All the checks, for one file. */
async function checkFile(file: Buffer) {
  const { core, dxf, scene } = await quiet(() => load(file));
  const records = new Map(core.structure.entities.map((r) => [r.line, r]));

  // 1. Every entity the viewer parsed starts where dxf-core has an entity
  //    of the same type, with the same handle when the file gives one.
  for (const e of dxf.entities.filter((e) => !e.inPaperSpace)) {
    const r = records.get(e.sourceLine!);
    expect(r, `${e.type} at line ${e.sourceLine}`).toBeDefined();
    expect(r!.type).toBe(e.type);
    if (r!.hasHandle) expect(String(e.handle)).toBe(r!.handle);
  }

  // 2. Ranges are well formed and inside their buffers.
  const drawn = new Set<number>();
  for (const { r, size } of ranges(scene.batches)) {
    expect(r.length % 3).toBe(0);
    for (let i = 0; i < r.length; i += 3) {
      const [line, start, end] = [r[i]!, r[i + 1]!, r[i + 2]!];
      expect(records.has(line), `range line ${line}`).toBe(true);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      expect(end).toBeLessThanOrEqual(size);
      drawn.add(line);
    }
  }

  // 3. Every supported non-text entity dxf-core reads is drawn by the
  //    viewer under its own line (text needs fonts, added later). Not drawn,
  //    by design: entities on frozen layers, circles/arcs of radius <= 0
  //    (dxf-core reads those with a warning).
  const lineOf = new Map(core.structure.entities.map((r) => [r.handle, r.line]));
  const frozen = new Set(core.document.layers.filter((l) => l.frozen).map((l) => l.name));
  // Dimensions: drawn from their geometry block; without one upstream can
  // build only linear ones (types 0, 1). Others are drawn in the dimensions phase.
  const drawable = (e: DxfEntity) =>
    e.type === "LINE" ||
    ((e.type === "CIRCLE" || e.type === "ARC") && e.radius > 0) ||
    (e.type === "DIMENSION" && (e.block !== undefined || (e.flags & 7) <= 1));
  const missing = core.document.entities
    .filter(drawable)
    .filter((e) => !frozen.has(e.layer))
    .map((e) => lineOf.get(e.handle)!)
    .filter((line) => !drawn.has(line));
  expect(missing, "entities dxf-core reads but the viewer did not draw").toEqual([]);

  // 4. Nothing drawn is untagged or tagged twice: in every batch, chunk and
  //    instance list that draws directly, the ranges cover each element once.
  //    Block definitions are drawn only through the INSERTs that place them.
  for (const b of scene.batches) {
    const definition =
      b.key.blockName !== null && b.transformsSize === undefined && !isPointInstance(b);
    for (const { r, size } of ranges([b])) {
      if (definition) {
        expect(r.length, `block ${b.key.blockName} definition is not tagged`).toBe(0);
        continue;
      }
      const spans = [];
      for (let i = 0; i < r.length; i += 3) spans.push([r[i + 1]!, r[i + 2]!] as const);
      spans.sort((x, y) => x[0] - y[0]);
      let at = 0;
      for (const [start, end] of spans) {
        expect(start, "a gap (untagged) or an overlap (tagged twice)").toBe(at);
        at = end;
      }
      expect(at, "untagged elements at the end").toBe(size);
    }
  }

  // 5. The tagged vertices are the entity's own: each drawn LINE has exactly
  //    its two end points (scene coordinates are relative to the origin).
  const vertices = new Float32Array(scene.vertices);
  const origin = scene.origin ?? { x: 0, y: 0 };
  const tagged = new Map<number, { x: number; y: number }[]>();
  for (const b of scene.batches) {
    if (b.chunks || b.transformsSize !== undefined || isPointInstance(b)) continue;
    const r = b.sourceRanges!;
    for (let i = 0; i < r.length; i += 3) {
      const list = tagged.get(r[i]!) ?? [];
      for (let v = r[i + 1]!; v < r[i + 2]!; v++) {
        const at = b.verticesOffset! + 2 * v;
        list.push({ x: vertices[at]! + origin.x, y: vertices[at + 1]! + origin.y });
      }
      tagged.set(r[i]!, list);
    }
  }
  // float32 keeps ~7 significant digits of the offset from the origin.
  const near = (got: number, want: number, o: number) =>
    Math.abs(got - want) <= 1e-6 * Math.max(1, Math.abs(want - o));
  for (const e of core.document.entities) {
    if (e.type !== "LINE" || frozen.has(e.layer) || e.extrusion) continue;
    const got = tagged.get(lineOf.get(e.handle)!);
    expect(got, `LINE ${e.handle} vertices`).toHaveLength(2);
    for (const [p, q] of [
      [got![0]!, e.start],
      [got![1]!, e.end],
    ] as const) {
      expect(
        near(p.x, q.x, origin.x) && near(p.y, q.y, origin.y),
        `LINE ${e.handle}: ${JSON.stringify([p, q])}`,
      ).toBe(true);
    }
  }
}

describe("viewer source lines match dxf-core entity records", () => {
  it.each(listFixtures())("%s", async (name) => {
    await checkFile(readFixture(name));
  });
});

describe("blocks drawn as instances", () => {
  // Upstream flattens a block used once, or with at most 1024 vertices over
  // all its uses; no test file goes over that, so this one does: 12 inserts
  // of a block of circles are drawn as instances, each tagged on its own.
  const g = (...pairs: (string | number)[]) => pairs.join("\n");
  const circles = Array.from({ length: 4 }, (_, i) =>
    g(0, "CIRCLE", 8, 0, 10, i * 3, 20, 0, 40, 1 + i / 2),
  ).join("\n");
  const inserts = Array.from({ length: 12 }, (_, i) =>
    g(0, "INSERT", 5, (0x100 + i).toString(16).toUpperCase(), 8, 0, 2, "B", 10, i * 20, 20, 0),
  ).join("\n");
  const file = Buffer.from(
    g(0, "SECTION", 2, "BLOCKS", 0, "BLOCK", 8, 0, 2, "B", 70, 0, 10, 0, 20, 0, 3, "B") +
      "\n" +
      circles +
      "\n" +
      g(0, "ENDBLK", 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES") +
      "\n" +
      inserts +
      "\n" +
      g(0, "ENDSEC", 0, "EOF") +
      "\n",
    "latin1",
  );

  it("draws them as instances and tags every instance", async () => {
    const { scene } = await quiet(() => load(file));
    const instances = scene.batches.filter((b) => b.transformsSize !== undefined);
    expect(instances.reduce((n, b) => n + b.transformsSize! / 6, 0)).toBe(12);
    await checkFile(file);
  });
});

describe("line endings", () => {
  it("a lone CR inside a value is not a line break (as in dxf-core)", async () => {
    const lines = [
      "0",
      "SECTION",
      "2",
      "ENTITIES",
      "0",
      "TEXT",
      "5",
      "A1",
      "8",
      "0",
      "10",
      "0",
      "20",
      "0",
      "40",
      "2.5",
      "1",
      "a\rb",
      "0",
      "LINE",
      "5",
      "A2",
      "8",
      "0",
      "10",
      "0",
      "20",
      "0",
      "11",
      "5",
      "21",
      "5",
      "0",
      "ENDSEC",
      "0",
      "EOF",
      "",
    ];
    const { core, dxf } = await load(Buffer.from(lines.join("\n"), "latin1"));
    const line = dxf.entities.find((e) => e.type === "LINE")!;
    expect(line.sourceLine).toBe(19);
    expect(core.structure.entities.find((r) => r.handle === "A2")!.line).toBe(19);
  });
});
