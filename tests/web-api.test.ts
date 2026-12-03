// The web client reads the saved file's name from the server's header.

import { describe, expect, it } from "vitest";
import { attachment, editedName } from "../apps/server/src/app";
import { dispositionName } from "../apps/web/src/api";

describe("dispositionName", () => {
  it("reads back the names the server writes, Hebrew and quotes included", () => {
    for (const name of ["plan.dxf", "תוכנית קומה 3.dxf", `a "b" (c)'s.dxf`]) {
      expect(dispositionName(attachment(editedName(name)))).toBe(editedName(name));
    }
  });

  it("falls back to the plain name, or null", () => {
    expect(dispositionName(`attachment; filename="x.dxf"`)).toBe("x.dxf");
    expect(dispositionName(`attachment; filename="x.dxf"; filename*=UTF-8''%E0%A4`)).toBe("x.dxf");
    expect(dispositionName(null)).toBeNull();
  });
});
