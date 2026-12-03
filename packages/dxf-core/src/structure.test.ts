import { describe, expect, it } from "vitest";
import { listFixtures, loadExpected, readFixture } from "../../../tests/helpers/fixtures";
import { readStructure } from "./structure";

const SUPPORTED = new Set(["LINE", "CIRCLE", "ARC", "TEXT", "MTEXT", "DIMENSION"]);
const read = (name: string) => readStructure(new Uint8Array(readFixture(name)));
const fromText = (s: string) => readStructure(new TextEncoder().encode(s));

describe("readStructure", () => {
  it("finds header variables, sections, tables and entities", () => {
    const s = fromText(
      [
        "0",
        "SECTION",
        "2",
        "HEADER",
        "9",
        "$ACADVER",
        "1",
        "AC1032",
        "9",
        "$EXTMIN",
        "10",
        "1.0",
        "20",
        "2.0",
        "0",
        "ENDSEC",
        "0",
        "SECTION",
        "2",
        "TABLES",
        "0",
        "TABLE",
        "2",
        "LAYER",
        "0",
        "LAYER",
        "2",
        "Walls",
        "0",
        "ENDTAB",
        "0",
        "ENDSEC",
        "0",
        "SECTION",
        "2",
        "ENTITIES",
        "0",
        "LINE",
        "5",
        "2a",
        "8",
        "Walls",
        "0",
        "CIRCLE",
        "5",
        "2B",
        "8",
        "0",
        "67",
        "1",
        "0",
        "ENDSEC",
        "0",
        "EOF",
        "",
      ].join("\n"),
    );
    expect(s.warnings).toEqual([]);
    expect(s.sections.map((x) => x.name)).toEqual(["HEADER", "TABLES", "ENTITIES"]);
    expect(s.header.get("$ACADVER")![0]!.value).toBe("AC1032");
    expect(s.header.get("$EXTMIN")!.map((t) => t.code)).toEqual([10, 20]);
    expect(s.tables.get("LAYER")!.map((r) => r.type)).toEqual(["LAYER"]);
    expect(s.encoding).toBe("utf-8");
    // The paper-space CIRCLE (67=1) is left out; handles are kept as written.
    expect(s.entities.map((e) => [e.type, e.handle, e.layer])).toEqual([["LINE", "2a", "Walls"]]);
  });

  it("reads the layer after an {ACAD_REACTORS ...} app group", () => {
    const s = fromText(
      "0\nSECTION\n2\nENTITIES\n0\nLINE\n5\n2A\n102\n{ACAD_REACTORS\n330\n1F\n102\n}\n330\n1F\n8\nWalls\n0\nENDSEC\n0\nEOF\n",
    );
    expect(s.entities.map((e) => [e.handle, e.layer])).toEqual([["2A", "Walls"]]);
  });

  it("gives entities without a handle a synthetic L<line> handle, with one warning", () => {
    const s = fromText(
      "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n0\nLINE\n8\n0\n0\nENDSEC\n0\nEOF\n",
    );
    expect(s.entities.map((e) => [e.handle, e.hasHandle])).toEqual([
      ["L5", false],
      ["L9", false],
    ]);
    expect(s.warnings).toHaveLength(1);
    expect(s.warnings[0]!.message).toContain("2 entities have no handle");
  });

  it("replaces a duplicate handle with a synthetic one and warns", () => {
    const s = fromText(
      "0\nSECTION\n2\nENTITIES\n0\nLINE\n5\nA\n0\nLINE\n5\na\n0\nENDSEC\n0\nEOF\n",
    );
    expect(s.entities.map((e) => e.handle)).toEqual(["A", "L9"]);
    expect(s.warnings[0]!.message).toContain("Duplicate handle a");
  });

  it("warns about a missing ENDSEC and a missing ENTITIES section", () => {
    const s = fromText("0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n0\nEOF\n");
    expect(s.warnings.map((w) => w.message)).toEqual([
      "Section HEADER has no ENDSEC",
      "The file has no ENTITIES section",
    ]);
  });

  it("warns about an unknown code page in a pre-R2007 file, and trims $ACADVER", () => {
    const head = (ver: string, cp: string) =>
      fromText(
        `0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\n${ver}\n9\n$DWGCODEPAGE\n3\n${cp}\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n`,
      );
    expect(head("AC1015", "DOS866").warnings[0]!.message).toContain("Unknown code page DOS866");
    expect(head(" AC1032 ", "DOS866").warnings).toEqual([]); // R2007+: UTF-8, code page irrelevant
    expect(head(" AC1032 ", "DOS866").encoding).toBe("utf-8");
  });

  it("does not let a 102 group without its closing } swallow the rest of the entity", () => {
    const s = fromText(
      "0\nSECTION\n2\nENTITIES\n0\nLINE\n5\n2A\n102\n{ACAD_BROKEN\n8\nWalls\n0\nENDSEC\n0\nEOF\n",
    );
    expect(s.entities[0]).toMatchObject({ handle: "2A", layer: "Walls" });
  });

  it("decodes cp1255 text and \\U+ escapes in an R2000 file", () => {
    const s = read("generated/hebrew_r2000_cp1255.dxf");
    expect(s.encoding).toBe("windows-1255");
    const values = s.tokens.filter((t) => t.code === 1).map((t) => t.value);
    expect(values).toContain("שלום עולם");
    expect(values).toContain("%%c50 קוטר ⌀50");
  });
});

/**
 * Entities we list that ezdxf does not, each for a known reason. Anything not
 * listed here must match ezdxf exactly.
 */
const KNOWN_EXTRA: Record<string, { reason: string; handles: string[] }> = {
  "external/ezdxf/mtext_columns_R2000.dxf": {
    reason: "R2000 stores each extra MTEXT column as its own MTEXT record; ezdxf merges them",
    handles: ["2E", "2F", "31", "32", "34", "35"],
  },
  "external/qcad/flange.dxf": {
    reason: "ezdxf's auditor deletes DIMENSIONs without a geometry block; QCAD writes none",
    handles: ["10EC", "10ED", "10EE", "10EF", "10F0", "1193"],
  },
};

describe("readStructure on every readable test file matches ezdxf", () => {
  const readable = listFixtures().filter((f) => loadExpected(f).readable);
  it.each(readable)("%s: handles, types and layers of supported entities", (name) => {
    const extra = new Set(KNOWN_EXTRA[name]?.handles ?? []);
    const ours = read(name)
      .entities.filter((e) => SUPPORTED.has(e.type))
      .map((e) => ({ handle: e.handle, type: e.type, layer: e.layer }));
    expect(ours.filter((e) => extra.has(e.handle)).map((e) => e.handle)).toEqual([...extra]);
    const theirs = loadExpected(name).entities!.map(({ handle, type, layer }) => ({
      handle,
      type,
      layer,
    }));
    expect(ours.filter((e) => !extra.has(e.handle))).toEqual(theirs);
  });

  it.each(readable)("%s: no structural warnings", (name) => {
    expect(read(name).warnings).toEqual([]);
  });
});

describe("edge_cases.dxf (unreadable by ezdxf)", () => {
  const s = read("generated/edge_cases.dxf");

  it("still finds every entity, including the unknown type", () => {
    expect(s.entities.map((e) => e.type)).toEqual([
      "LINE",
      "CIRCLE",
      "CIRCLE",
      "CIRCLE",
      "LINE",
      "ARC",
      "TEXT",
      "LWPOLYLINE",
      "SPLINE",
      "ELLIPSE",
      "POINT",
      "HATCH",
      "INSERT",
      "MY_CUSTOM_ENTITY",
    ]);
  });

  it("gives the LINE without a handle a synthetic one and warns once", () => {
    const line = s.entities[0]!;
    expect(line.hasHandle).toBe(false);
    expect(line.handle).toBe(`L${line.line}`);
    expect(s.warnings).toHaveLength(1);
  });

  it("reads the right-padded LINE's handle and layer", () => {
    expect(s.entities[4]).toMatchObject({ type: "LINE", hasHandle: true, layer: "0" });
  });
});
