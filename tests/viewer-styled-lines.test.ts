// The data the fork's styled-line shader draws from (StyledLines.js): one
// instance per segment, and each segment's distance along its entity, so a
// dash pattern runs on around circles and polylines and restarts per entity.

import { describe, expect, it } from "vitest";
import {
  MAX_PATTERN,
  PIXELS_PER_MM,
  SegmentDistances,
  SegmentsFromIndexed,
  StyleUniforms,
} from "dxf-viewer/src/StyledLines.js";

describe("styled line segments", () => {
  it("turns an indexed chunk into one (a, b) pair per index pair", () => {
    const vertices = new Float32Array([0, 0, 3, 0, 3, 4]);
    const segments = SegmentsFromIndexed(vertices, new Uint16Array([0, 1, 1, 2]));
    expect([...segments]).toEqual([0, 0, 3, 0, 3, 0, 3, 4]);
  });

  it("accumulates distance along connected segments, restarting at each entity", () => {
    // Entity at line 10: a polyline (0,0)-(3,0)-(3,4); entity at line 20 continues
    // from the same point but must start its pattern afresh; then a separate line.
    const segments = new Float32Array([
      0, 0, 3, 0, 3, 0, 3, 4, 3, 4, 6, 4, 6, 4, 9, 4, 100, 0, 101, 0,
    ]);
    // Ranges in index units, 2 per segment.
    const ranges = new Int32Array([10, 0, 4, 20, 4, 8, 30, 8, 10]);
    expect([...SegmentDistances(segments, ranges, 2)]).toEqual([0, 3, 0, 3, 0]);
    // Without ranges, joined segments still accumulate and a jump restarts.
    expect([...SegmentDistances(segments, null, 2)]).toEqual([0, 3, 7, 10, 0]);
  });

  it("gives lineweights in screen pixels and cuts patterns at the shader's limit", () => {
    const u = StyleUniforms({ lineweight: 50, pattern: [2, -1, 0, -1] });
    expect(u.halfWidth.value).toBeCloseTo((0.5 * PIXELS_PER_MM) / 2);
    expect(u.patternCount.value).toBe(4);
    expect(u.patternLength.value).toBe(4);
    const long = StyleUniforms({ lineweight: 0, pattern: Array(40).fill(1) });
    expect(long.patternCount.value).toBe(MAX_PATTERN);
    expect(StyleUniforms({ lineweight: 0, pattern: [0, 0] }).patternCount.value).toBe(0);
  });
});
