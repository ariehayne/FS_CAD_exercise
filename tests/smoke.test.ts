import { describe, expect, it } from "vitest";
import { DXF_CORE_VERSION } from "@cad/dxf-core";
import { buildApp } from "../apps/server/src/app";

describe("workspace wiring", () => {
  it("imports dxf-core across workspaces", () => {
    expect(DXF_CORE_VERSION).toBe("0.0.0");
  });

  it("server answers /health", async () => {
    const res = await buildApp().inject({ method: "GET", url: "/health" });
    expect(res.json()).toEqual({ ok: true });
  });
});
