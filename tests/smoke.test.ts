import { describe, expect, it } from "vitest";
import { SUPPORTED_TYPES } from "@cad/dxf-core";
import { buildApp } from "../apps/server/src/app";

describe("workspace wiring", () => {
  it("imports dxf-core across workspaces", () => {
    expect(SUPPORTED_TYPES).toContain("LINE");
  });

  it("server answers /health", async () => {
    const app = buildApp({ dataDir: "unused-no-uploads" });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.json()).toEqual({ ok: true });
  });
});
