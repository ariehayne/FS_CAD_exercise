// Saving keeps lineweights and linetypes: moving or editing an entity leaves
// its style codes alone, and the tables they refer to are untouched.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDxf } from "./document";
import type { EditCommand } from "./commands";
import { saveDxf } from "./save";
import { lineStyle } from "./styles";

const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../../../fixtures/${name}`, import.meta.url))),
  );

describe("saving keeps line styles", () => {
  for (const name of ["external/qcad/linetypes.dxf", "external/qcad/lineweights.dxf"]) {
    it(name, () => {
      const bytes = fixture(name);
      const before = parseDxf(bytes).document;
      const lines = before.entities.filter((e) => e.type === "LINE");
      // Move every line and change the end of the first; delete the last.
      const commands: EditCommand[] = lines.map((e) => ({
        kind: "move",
        handle: e.handle,
        dx: 3,
        dy: -2,
      }));
      commands.push({
        kind: "setProp",
        handle: lines[0]!.handle,
        prop: "end",
        value: { x: 1, y: 1 },
      });
      commands.push({ kind: "delete", handle: lines.at(-1)!.handle });

      const after = parseDxf(saveDxf(bytes, commands)).document;
      expect(after.linetypes).toEqual(before.linetypes);
      expect(after.layers).toEqual(before.layers);
      expect([after.ltscale, after.lwdefault]).toEqual([before.ltscale, before.lwdefault]);
      const kept = new Map(after.entities.map((e) => [e.handle, e]));
      for (const e of before.entities) {
        if (e.handle === lines.at(-1)!.handle) continue;
        const a = kept.get(e.handle)!;
        expect(a, e.handle).toBeDefined();
        expect([a.lineweight, a.linetype, a.linetypeScale]).toEqual([
          e.lineweight,
          e.linetype,
          e.linetypeScale,
        ]);
        expect(lineStyle(after, a)).toEqual(lineStyle(before, e));
      }
    });
  }
});
