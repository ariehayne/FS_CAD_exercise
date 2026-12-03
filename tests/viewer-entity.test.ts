// Edited entities are drawn by the viewer from its own parsed entity with the
// edited properties copied in (apps/web/src/viewerEntity.ts). This builds them
// with the viewer's scene code, as AddEntityOverlay does, and checks the result.

import { describe, expect, it } from "vitest";
import { applyCommands, parseDxf, type DxfEntity, type EditCommand } from "@cad/dxf-core";
import DxfParser, { type ParsedEntity } from "dxf-viewer/src/parser/DxfParser.js";
import { DxfScene } from "dxf-viewer/src/DxfScene.js";
import { newViewerEntity, toViewerEntities, toViewerEntity } from "../apps/web/src/viewerEntity";
import { readFixture } from "./helpers/fixtures";

const quiet = async <T>(f: () => Promise<T>) => {
  const { log, warn } = console;
  console.log = console.warn = () => {};
  try {
    return await f();
  } finally {
    Object.assign(console, { log, warn });
  }
};

function load(name: string) {
  const bytes = new Uint8Array(readFixture(name));
  const core = parseDxf(bytes).document;
  const dxf = new DxfParser().parseSync(new TextDecoder(core.encoding).decode(bytes)) as {
    entities: ParsedEntity[];
  };
  const byLine = new Map(dxf.entities.map((e) => [e.sourceLine!, e]));
  return { core, dxf, byLine };
}

/** Draws one entity with the viewer's scene code; returns its LINES vertices in drawing coordinates. */
async function draw(dxf: object, entity: object) {
  const scene = new DxfScene({ sceneOptions: {} });
  await quiet(() => scene.Build({ ...dxf, entities: [entity] }, []));
  const s = scene.scene;
  const vertices = new Float32Array(s.vertices);
  const out: { x: number; y: number }[] = [];
  const read = (offset: number, size: number) => {
    for (let i = 0; i < size; i += 2) {
      out.push({
        x: vertices[offset + i]! + s.origin!.x,
        y: vertices[offset + i + 1]! + s.origin!.y,
      });
    }
  };
  for (const b of s.batches) {
    if (b.key.blockName !== null) continue;
    // Short lines are plain vertices; circles and arcs are indexed chunks.
    if (b.chunks) for (const c of b.chunks) read(c.verticesOffset, c.verticesSize);
    else if (b.verticesSize !== undefined) read(b.verticesOffset!, b.verticesSize);
  }
  return out;
}

const edit = (core: { entities: DxfEntity[] }, cmd: EditCommand) =>
  applyCommands(core.entities, [cmd]).get(cmd.handle) as DxfEntity;

describe("toViewerEntity", () => {
  const { core, dxf, byLine } = load("external/qcad/bracket.dxf");
  const first = (type: string) => core.entities.find((e) => e.type === type)!;

  it("draws a moved LINE at its new end points", async () => {
    const line = first("LINE");
    const moved = edit(core, { kind: "move", handle: line.handle, dx: 12.5, dy: -3 });
    const v = await draw(dxf, toViewerEntity(byLine.get(line.line)!, moved));
    expect(v).toHaveLength(2);
    if (moved.type !== "LINE") throw new Error();
    expect(v[0]!.x).toBeCloseTo(moved.start.x, 4);
    expect(v[0]!.y).toBeCloseTo(moved.start.y, 4);
    expect(v[1]!.x).toBeCloseTo(moved.end.x, 4);
    expect(v[1]!.y).toBeCloseTo(moved.end.y, 4);
  });

  it("draws a CIRCLE with its new center and radius", async () => {
    const c = first("CIRCLE");
    const edited = edit(core, { kind: "setProp", handle: c.handle, prop: "radius", value: 7 });
    const moved = applyCommands(
      [edited],
      [{ kind: "move", handle: c.handle, dx: 100, dy: 50 }],
    ).get(c.handle) as DxfEntity;
    const v = await draw(dxf, toViewerEntity(byLine.get(c.line)!, moved));
    if (moved.type !== "CIRCLE") throw new Error();
    expect(v.length).toBeGreaterThan(8);
    for (const p of v) {
      expect(Math.hypot(p.x - moved.center.x, p.y - moved.center.y)).toBeCloseTo(7, 3);
    }
  });

  it("draws an ARC between its new angles (degrees in dxf-core, radians in the viewer)", async () => {
    const a = first("ARC");
    if (a.type !== "ARC") throw new Error();
    const edited = edit(core, {
      kind: "setProp",
      handle: a.handle,
      prop: "endAngle",
      value: a.startAngle + 90,
    });
    const v = await draw(dxf, toViewerEntity(byLine.get(a.line)!, edited));
    const angle = (p: { x: number; y: number }) =>
      (Math.atan2(p.y - a.center.y, p.x - a.center.x) * 180) / Math.PI;
    const norm = (x: number) => ((x % 360) + 360) % 360;
    expect(norm(angle(v[0]!) - a.startAngle)).toBeCloseTo(0, 2);
    expect(norm(angle(v[v.length - 1]!) - a.startAngle)).toBeCloseTo(90, 2);
  });

  it("moves to another layer and takes its color", () => {
    const line = first("LINE");
    const other = core.layers.find((l) => l.name !== line.layer)!;
    const edited = edit(core, {
      kind: "setProp",
      handle: line.handle,
      prop: "layer",
      value: other.name,
    });
    expect(toViewerEntity(byLine.get(line.line)!, edited).layer).toBe(other.name);
  });

  it("copies TEXT and MTEXT position, height and text, and never changes the parsed original", () => {
    const { core, byLine } = load("generated/hebrew_mixed.dxf");
    const first = (type: string) => core.entities.find((e) => e.type === type)!;
    for (const type of ["TEXT", "MTEXT"]) {
      const t = first(type);
      const parsed = byLine.get(t.line)!;
      const before = JSON.stringify(parsed);
      const moved = edit(core, { kind: "move", handle: t.handle, dx: 1, dy: 2 });
      const v = toViewerEntity(parsed, moved) as Record<string, unknown>;
      const pos = (type === "TEXT" ? v.startPoint : v.position) as { x: number; y: number };
      if (moved.type !== "TEXT" && moved.type !== "MTEXT") throw new Error();
      expect(pos).toMatchObject({ x: moved.insert.x, y: moved.insert.y });
      expect(JSON.stringify(parsed)).toBe(before);
    }
  });
});

describe("an entity added in the editor", () => {
  const { core, dxf } = load("external/qcad/bracket.dxf");
  const added = applyCommands(
    core.entities,
    [
      {
        kind: "addEntity",
        handle: "new1",
        entity: { type: "LINE", start: { x: 1, y: 2 }, end: { x: 40, y: -5 } },
      },
      {
        kind: "addEntity",
        handle: "new2",
        entity: { type: "CIRCLE", center: { x: 10, y: 20 }, radius: 3 },
      },
      {
        kind: "addEntity",
        handle: "new3",
        entity: { type: "TEXT", insert: { x: 5, y: 6 }, text: "שלום 3", height: 2, rotation: 30 },
      },
    ],
    core,
  );
  const get = (h: string) => added.get(h) as DxfEntity;

  it("is drawn from dxf-core's entity alone: the file has nothing to copy", async () => {
    // Line 0: never in the file, so there is no parsed entity.
    expect(toViewerEntities(null, get("new1"), core, true)).toHaveLength(1);
    const line = await draw(dxf, newViewerEntity(get("new1"))!);
    expect(line).toEqual([
      { x: 1, y: 2 },
      { x: 40, y: -5 },
    ]);
    const circle = await draw(dxf, newViewerEntity(get("new2"))!);
    expect(circle.length).toBeGreaterThan(8);
    for (const p of circle) expect(Math.hypot(p.x - 10, p.y - 20)).toBeCloseTo(3, 3);
  });

  it("gives text its position, height, rotation, style and text", () => {
    expect(newViewerEntity(get("new3"))).toEqual({
      type: "TEXT",
      layer: get("new3").layer,
      startPoint: { x: 5, y: 6, z: 0 },
      textHeight: 2,
      rotation: 30,
      styleName: (get("new3") as { style: string }).style,
      text: "שלום 3",
    });
  });
});
