import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXTURES_DIR, listFixtures, readFixture } from "../../../tests/helpers/fixtures";
import { applyCommands, EditError, type EditCommand } from "./commands";
import { parseDxf } from "./document";
import type { DxfEntity, MTextEntity } from "./model";
import { formatNumber, saveDxf, splitMTextChunks } from "./save";

const load = (name: string) => new Uint8Array(readFixture(name));
const byHandle = (bytes: Uint8Array) =>
  new Map(parseDxf(bytes).document.entities.map((e) => [e.handle, e]));

/** Bytes of each entity record, by handle (all types, not only supported ones). */
function recordBytes(bytes: Uint8Array): Map<string, string> {
  const s = parseDxf(bytes).structure;
  return new Map(
    s.entities.map((r) => [
      r.handle,
      Buffer.from(bytes.subarray(s.tokens[r.start]!.start, s.tokens[r.end - 1]!.end)).toString(
        "latin1",
      ),
    ]),
  );
}

/** Bytes before and after the ENTITIES section. */
function outsideEntities(bytes: Uint8Array): [string, string] {
  const s = parseDxf(bytes).structure;
  const sec = s.sections.find((x) => x.name === "ENTITIES")!;
  const b = Buffer.from(bytes);
  return [
    b.subarray(0, s.tokens[sec.start]!.start).toString("latin1"),
    b.subarray(s.tokens[sec.end]!.start).toString("latin1"),
  ];
}

/** One property edit that fits the entity type. */
function propEdit(e: DxfEntity): EditCommand {
  switch (e.type) {
    case "CIRCLE":
    case "ARC":
      return {
        kind: "setProp",
        handle: e.handle,
        prop: "radius",
        value: Math.abs(e.radius) + 1.25,
      };
    case "TEXT":
    case "MTEXT":
      return { kind: "setProp", handle: e.handle, prop: "text", value: "קומה 3 – Level 3" };
    default:
      return { kind: "setProp", handle: e.handle, prop: "layer", value: "EDITED" };
  }
}

describe("formatNumber", () => {
  it("always has a decimal point", () => {
    expect(formatNumber(50)).toBe("50.0");
    expect(formatNumber(-2.5)).toBe("-2.5");
    expect(formatNumber(0.1 + 0.2)).toBe("0.30000000000000004");
    expect(formatNumber(-0)).toBe("0.0");
  });

  it("puts the point in the mantissa for exponent form", () => {
    expect(formatNumber(1e21)).toBe("1.0E+21");
    expect(formatNumber(-1.5e300)).toBe("-1.5E+300");
    expect(formatNumber(1e-7)).toBe("1.0E-7");
    expect(formatNumber(1.2345678901234e-10)).toBe("1.2345678901234E-10");
  });

  it("reads back as exactly the same number, in a form DXF readers accept", () => {
    const values = [
      0,
      1,
      -1,
      0.1,
      1 / 3,
      123456.789,
      1e-25,
      1e-7,
      9.99e20,
      1e21,
      2 ** 53 + 2,
      -1e308,
      5e-324,
    ];
    for (const n of values) {
      const s = formatNumber(n);
      expect(Number(s), s).toBe(n);
      expect(s).toMatch(/^-?\d+\.\d+(E[+-]\d+)?$/);
    }
  });

  it("refuses NaN and infinity", () => {
    expect(() => formatNumber(Number.NaN)).toThrow();
    expect(() => formatNumber(Infinity)).toThrow();
  });
});

describe("saveDxf", () => {
  it.each(listFixtures())("%s: no edits returns the identical file", (name) => {
    const original = load(name);
    expect(Buffer.compare(Buffer.from(saveDxf(original, [])), Buffer.from(original))).toBe(0);
  });

  // Unlike an empty list, these go through parsing, applyCommands and splicing.
  it.each(listFixtures())("%s: no-op edits also return the identical file", (name) => {
    const original = load(name);
    const commands: EditCommand[] = parseDxf(original)
      .document.entities.filter((e) => e.type !== "DIMENSION" && !e.extrusion)
      .slice(0, 20)
      .flatMap((e): EditCommand[] => [
        { kind: "move", handle: e.handle, dx: 0, dy: 0 },
        // Re-setting the same layer (skipped when empty: not a valid name to set).
        ...(e.layer.trim()
          ? [{ kind: "setProp", handle: e.handle, prop: "layer", value: e.layer } as const]
          : []),
      ]);
    const saved = saveDxf(original, commands);
    expect(Buffer.compare(Buffer.from(saved), Buffer.from(original))).toBe(0);
  });

  const editable = listFixtures().filter(
    (f) => parseDxf(load(f)).document.entities.filter((e) => e.type !== "DIMENSION").length >= 3,
  );

  it.each(editable)("%s: move + delete + edit change only those entities", (name) => {
    const original = load(name);
    const before = parseDxf(original).document;
    const [a, b, c] = before.entities.filter((e) => e.type !== "DIMENSION");
    const commands: EditCommand[] = [
      { kind: "move", handle: a!.handle, dx: 1.5, dy: -2.25 },
      { kind: "delete", handle: b!.handle },
      propEdit(c!),
    ];
    const saved = saveDxf(original, commands);

    // The same edits always give the same bytes.
    expect(Buffer.compare(Buffer.from(saveDxf(original, commands)), Buffer.from(saved))).toBe(0);

    // No new warnings when the saved file is read back. Warnings about the
    // edited entities may go away (e.g. a fixed radius); line numbers may shift.
    const touchedNow = [a!.handle, b!.handle, c!.handle];
    const messages = (w: { handle?: string; message: string }[]) =>
      w.filter((x) => !touchedNow.includes(x.handle ?? "")).map((x) => x.message);
    expect(messages(parseDxf(saved).document.warnings)).toEqual(messages(before.warnings));

    // The edits are there.
    const entities = byHandle(saved);
    expect(entities.has(b!.handle)).toBe(false);
    const movedA = entities.get(a!.handle)!;
    const startOf = (e: DxfEntity) =>
      "start" in e ? e.start : "center" in e ? e.center : "insert" in e ? e.insert : e.defPoint;
    expect(startOf(movedA).x).toBeCloseTo(startOf(a!).x + 1.5, 9);
    expect(startOf(movedA).y).toBeCloseTo(startOf(a!).y - 2.25, 9);
    const cmd = commands[2] as Extract<EditCommand, { kind: "setProp" }>;
    expect((entities.get(c!.handle) as unknown as Record<string, unknown>)[cmd.prop]).toEqual(
      cmd.value,
    );

    // Every other entity (supported or not) is byte-for-byte unchanged, and so is
    // everything outside the ENTITIES section.
    const r0 = recordBytes(original);
    const r1 = recordBytes(saved);
    // Dimensions on the edited geometry follow it, and their blocks are redrawn.
    const followed = [...applyCommands(before.entities, commands, before).keys()].filter(
      (h) => !commands.some((c) => c.handle === h),
    );
    for (const h of followed) expect(entities.get(h)!.type).toBe("DIMENSION");
    const touched = new Set([a!.handle, b!.handle, c!.handle, ...followed]);
    for (const [handle, bytes] of r0) {
      if (touched.has(handle)) continue;
      expect(r1.get(handle), `entity ${handle}`).toBe(bytes);
    }
    expect(r1.size).toBe(r0.size - 1);
    if (followed.length === 0) expect(outsideEntities(saved)).toEqual(outsideEntities(original));
  });

  it("writes Hebrew into a cp1255 file as cp1255 bytes, escaping what cp1255 lacks", () => {
    const original = load("generated/hebrew_r2000_cp1255.dxf");
    const text = parseDxf(original).document.entities.find((e) => e.type === "TEXT")!;
    const saved = saveDxf(original, [
      { kind: "setProp", handle: text.handle, prop: "text", value: "חדר 12 ⌀ 🚀" },
    ]);
    const raw = Buffer.from(saved);
    expect(raw.includes(Buffer.from([0xe7, 0xe3, 0xf8]))).toBe(true); // "חדר" in cp1255
    expect(raw.includes(Buffer.from("\\U+2300 \\U+D83D\\U+DE80"))).toBe(true);
    expect((byHandle(saved).get(text.handle) as { text: string }).text).toBe("חדר 12 ⌀ 🚀");
  });

  it("keeps CRLF line endings when editing a CRLF file", () => {
    const original = load("external/qcad/bracket.dxf");
    const line = parseDxf(original).document.entities.find((e) => e.type === "LINE")!;
    const saved = saveDxf(original, [{ kind: "move", handle: line.handle, dx: 10, dy: 10 }]);
    const lone = Buffer.from(saved)
      .toString("latin1")
      .match(/[^\r]\n/g);
    expect(lone).toBeNull();
  });

  it("splits long MTEXT into 250-character chunks (codes 3 ... 1)", () => {
    const original = load("generated/hebrew_mixed.dxf");
    const m = parseDxf(original).document.entities.find(
      (e): e is MTextEntity => e.type === "MTEXT",
    )!;
    const long = "שורה ארוכה 123 – Long line. ".repeat(30); // 840 chars
    const saved = saveDxf(original, [
      { kind: "setProp", handle: m.handle, prop: "text", value: long },
    ]);
    const parsed = parseDxf(saved);
    expect((parsed.document.entities.find((e) => e.handle === m.handle) as MTextEntity).text).toBe(
      long,
    );
    const src = parsed.sources.get(m.handle)!;
    expect(src.chunks).toHaveLength(3);
    expect(parsed.structure.tokens[src.chunks[0]!]!.value).toHaveLength(250);
  });

  it("refuses to edit MTEXT whose chunks are not directly before the code 1, keeping it intact", () => {
    const file = new TextEncoder().encode(
      "0\nSECTION\n2\nENTITIES\n0\nMTEXT\n5\n1A\n8\n0\n10\n0.0\n20\n0.0\n40\n2.5\n" +
        "3\nAAAA\n7\nMYSTYLE\n1\nBBBB\n0\nENDSEC\n0\nEOF\n",
    );
    const doc = parseDxf(file).document;
    expect(doc.entities[0]).toMatchObject({ text: "AAAABBBB", style: "MYSTYLE" });
    expect(() =>
      saveDxf(file, [{ kind: "setProp", handle: "1A", prop: "text", value: "new" }]),
    ).toThrow(/not stored together/);
    // Other edits on it still work, and do not touch the text or style.
    const saved = saveDxf(file, [{ kind: "setProp", handle: "1A", prop: "height", value: 5 }]);
    expect(parseDxf(saved).document.entities[0]).toMatchObject({
      text: "AAAABBBB",
      style: "MYSTYLE",
      height: 5,
    });
  });

  it("never ends an MTEXT chunk on ^, so caret pairs stay together", () => {
    const text = "a".repeat(249) + "^J" + "b";
    const chunks = splitMTextChunks(text);
    expect(chunks.map((c) => c.length)).toEqual([249, 3]);
    expect(chunks.join("")).toBe(text);
    expect(splitMTextChunks("")).toEqual([""]);
    expect(splitMTextChunks("🚀".repeat(251)).map((c) => Array.from(c).length)).toEqual([250, 1]);
  });

  it("can shorten MTEXT back to one chunk", () => {
    const original = load("external/ezdxf/mtext_complex_inline_codes.dxf");
    const doc = parseDxf(original);
    const m = doc.document.entities.find(
      (e) => e.type === "MTEXT" && doc.sources.get(e.handle)!.chunks.length > 0,
    )!;
    const saved = saveDxf(original, [
      { kind: "setProp", handle: m.handle, prop: "text", value: "short \\Pקצר" },
    ]);
    const after = parseDxf(saved);
    expect((after.document.entities.find((e) => e.handle === m.handle) as MTextEntity).text).toBe(
      "short \\Pקצר",
    );
    expect(after.sources.get(m.handle)!.chunks).toHaveLength(0);
  });

  it("edits an entity that has no handle in the file, and keeps a comment after a deleted entity", () => {
    const original = load("generated/edge_cases.dxf");
    const lines = parseDxf(original).document.entities.filter((e) => e.type === "LINE");
    const [noHandle, padded] = lines;
    expect(noHandle!.handle).toMatch(/^L\d+$/);
    const saved = saveDxf(original, [
      { kind: "move", handle: noHandle!.handle, dx: 0, dy: 5 },
      { kind: "delete", handle: padded!.handle },
    ]);
    const text = Buffer.from(saved).toString("utf8");
    expect(text).toContain("999\ncomment between entities\n");
    expect(text).not.toContain("\n0  \nLINE\n");
    const moved = parseDxf(saved).document.entities.find((e) => e.type === "LINE")!;
    expect(moved.type === "LINE" && moved.start).toEqual({ x: 0, y: 5 });
  });

  it("applies commands in order (move twice, then edit)", () => {
    const original = load("external/qcad/bracket.dxf");
    const c = parseDxf(original).document.entities.find((e) => e.type === "CIRCLE")!;
    const saved = saveDxf(original, [
      { kind: "move", handle: c.handle, dx: 1, dy: 0 },
      { kind: "move", handle: c.handle, dx: 1, dy: 0 },
      { kind: "setProp", handle: c.handle, prop: "radius", value: 7 },
    ]);
    const after = byHandle(saved).get(c.handle)!;
    expect(after).toMatchObject({
      radius: 7,
      center: { x: c.type === "CIRCLE" ? c.center.x + 2 : 0 },
    });
  });

  it("rejects commands that cannot apply", () => {
    const original = load("external/qcad/bracket.dxf");
    const doc = parseDxf(original).document;
    const c = doc.entities.find((e) => e.type === "CIRCLE")!;
    const t = doc.entities.find((e) => e.type === "TEXT")!;
    const bad: EditCommand[][] = [
      [{ kind: "move", handle: "NOPE", dx: 1, dy: 1 }],
      [
        { kind: "delete", handle: c.handle },
        { kind: "move", handle: c.handle, dx: 1, dy: 1 },
      ],
      [{ kind: "setProp", handle: c.handle, prop: "radius", value: 0 }],
      [{ kind: "setProp", handle: c.handle, prop: "colour", value: 1 }],
      [{ kind: "setProp", handle: t.handle, prop: "text", value: "two\nlines" }],
      [{ kind: "setProp", handle: c.handle, prop: "layer", value: " " }],
      [{ kind: "move", handle: c.handle, dx: Number.NaN, dy: 0 }],
    ];
    for (const commands of bad)
      expect(() => saveDxf(original, commands), JSON.stringify(commands)).toThrow(EditError);
  });

  it("refuses geometry edits on mirrored (OCS) entities but allows text, layer and delete", () => {
    const original = load("external/ezdxf/text_negative_extrusion.dxf");
    const t = parseDxf(original).document.entities.find((e) => e.extrusion)!;
    expect(t.extrusion).toEqual({ x: 0, y: 0, z: -1 });
    expect(() => saveDxf(original, [{ kind: "move", handle: t.handle, dx: 1, dy: 0 }])).toThrow(
      /extrusion/,
    );
    expect(() =>
      saveDxf(original, [
        { kind: "setProp", handle: t.handle, prop: "insert", value: { x: 1, y: 1 } },
      ]),
    ).toThrow(/extrusion/);
    const saved = saveDxf(original, [
      { kind: "setProp", handle: t.handle, prop: "text", value: "מראה" },
      { kind: "setProp", handle: t.handle, prop: "layer", value: "M" },
    ]);
    expect(byHandle(saved).get(t.handle)).toMatchObject({ text: "מראה", layer: "M" });
  });

  it("moves a DIMENSION: its points, and its block drawn again", () => {
    const original = load("external/cadzinho/linear_dim.dxf");
    const d = parseDxf(original).document.entities.find((e) => e.type === "DIMENSION")!;
    const saved = saveDxf(original, [{ kind: "move", handle: d.handle, dx: 1, dy: 1 }]);
    const moved = byHandle(saved).get(d.handle) as typeof d;
    expect(moved.defPoint).toEqual({ x: d.defPoint.x + 1, y: d.defPoint.y + 1 });
    // Deleting one is fine.
    expect(byHandle(saveDxf(original, [{ kind: "delete", handle: d.handle }])).has(d.handle)).toBe(
      false,
    );
  });
});

// ezdxf, an independent DXF library, must read our saved files and see the edits.
const PYTHON = join(FIXTURES_DIR, "..", ".venv", "bin", "python");
const HAVE_EZDXF = existsSync(PYTHON);
if (!HAVE_EZDXF) {
  // Not silent: these are the only tests that check saved files with an independent reader.
  if (process.env.REQUIRE_EZDXF)
    throw new Error("REQUIRE_EZDXF is set but .venv is missing; run npm run setup:py");
  process.stderr.write(
    "\n*** SKIPPING ezdxf read-back tests: no .venv (run `npm run setup:py`) ***\n",
  );
}
describe.skipIf(!HAVE_EZDXF)("saved files read back by ezdxf", () => {
  const inspect = (bytes: Uint8Array) => {
    const dir = mkdtempSync(join(tmpdir(), "dxf-save-"));
    const file = join(dir, "saved.dxf");
    writeFileSync(file, bytes);
    const script = join(FIXTURES_DIR, "..", "scripts", "inspect_dxf.py");
    return JSON.parse(execFileSync(PYTHON, [script, file], { encoding: "utf8" })) as {
      ok: boolean;
      auditErrors: number;
      entities: Record<string, Record<string, unknown>>;
    };
  };

  it.each([
    "external/qcad/bracket.dxf",
    "external/qcad/flange.dxf",
    "external/ezdxf/text_alignments.dxf",
    "external/cadzinho/title_a1.dxf", // R2007 without $DWGCODEPAGE
    "generated/hebrew_mixed.dxf",
    "generated/hebrew_r2000_cp1255.dxf",
  ])("%s: edits are visible to ezdxf and the file stays valid", (name) => {
    const original = load(name);
    const doc = parseDxf(original).document;
    const [a, b, c] = doc.entities.filter((e) => e.type !== "DIMENSION");
    const before = inspect(original);
    const saved = saveDxf(original, [
      { kind: "move", handle: a!.handle, dx: 3, dy: 4 },
      { kind: "delete", handle: b!.handle },
      propEdit(c!),
    ]);
    const after = inspect(saved);
    expect(after.ok).toBe(true);
    expect(after.auditErrors).toBe(before.auditErrors);
    expect(after.entities[b!.handle]).toBeUndefined();
    const pt = (e: Record<string, unknown>) =>
      (e.start ?? e.center ?? e.insert) as [number, number];
    expect(pt(after.entities[a!.handle]!)[0]).toBeCloseTo(
      pt(before.entities[a!.handle]!)[0] + 3,
      9,
    );
    const cmd = propEdit(c!) as Extract<EditCommand, { kind: "setProp" }>;
    const key = cmd.prop === "text" ? "text" : cmd.prop === "radius" ? "radius" : "layer";
    expect(after.entities[c!.handle]![key]).toEqual(cmd.value);
    // Untouched entities look the same to ezdxf.
    for (const [h, e] of Object.entries(before.entities)) {
      if (h !== a!.handle && h !== b!.handle && h !== c!.handle)
        expect(after.entities[h], h).toEqual(e);
    }
  });
});
