import { describe, expect, it } from "vitest";
import { applySplices } from "./writer";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe("applySplices", () => {
  it("returns an equal copy with no splices", () => {
    const original = bytes("abc");
    const out = applySplices(original, []);
    expect(out).toEqual(original);
    expect(out).not.toBe(original);
  });

  it("replaces, removes and inserts", () => {
    const out = applySplices(bytes("0123456789"), [
      { start: 8, end: 10, bytes: bytes("XY") }, // replace at the end
      { start: 0, end: 0, bytes: bytes("<") }, // insert at the start
      { start: 2, end: 5, bytes: bytes("") }, // remove
    ]);
    expect(text(out)).toBe("<0156" + "7XY");
  });

  it("keeps the given order for insertions at the same offset", () => {
    const out = applySplices(bytes("ab"), [
      { start: 1, end: 1, bytes: bytes("1") },
      { start: 1, end: 1, bytes: bytes("2") },
    ]);
    expect(text(out)).toBe("a12b");
  });

  it("rejects overlapping or out-of-range splices", () => {
    const b = bytes("0123456789");
    const r = (start: number, end: number) => ({ start, end, bytes: bytes("") });
    expect(() => applySplices(b, [r(2, 5), r(4, 6)])).toThrow(/Overlapping/);
    expect(() => applySplices(b, [r(8, 11)])).toThrow(/out of range/);
  });
});
