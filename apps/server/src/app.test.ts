import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFixture } from "../../../tests/helpers/fixtures";
import { parseDxf, saveDxf, type EditCommand } from "@cad/dxf-core";
import { attachment, buildApp, editedName } from "./app";
import type { DrawingMeta } from "./store";

let dir: string;
let app: ReturnType<typeof buildApp>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cad-app-"));
  app = buildApp({ dataDir: dir, maxUploadBytes: 1024 * 1024 });
});
afterEach(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

async function upload(
  a: typeof app,
  body: Buffer | string,
  name = "plan.dxf",
  contentType: string | undefined = "application/octet-stream",
) {
  return a.inject({
    method: "POST",
    url: `/drawings?name=${encodeURIComponent(name)}`,
    payload: body,
    headers: contentType ? { "content-type": contentType } : {},
  });
}

describe("POST /drawings", () => {
  it("stores the upload and returns its metadata", async () => {
    const file = readFixture("generated/hebrew_basic.dxf");
    const res = await upload(app, file, "תוכנית.dxf");
    expect(res.statusCode).toBe(201);
    const meta = res.json<DrawingMeta>();
    expect(meta).toMatchObject({ name: "תוכנית.dxf", size: file.length });

    const back = await app.inject({ url: `/drawings/${meta.id}/file` });
    expect(back.statusCode).toBe(200);
    expect(back.headers["content-type"]).toBe("application/dxf");
    expect(Buffer.compare(back.rawPayload, file)).toBe(0);
  });

  it.each(["application/dxf", "image/vnd.dxf", "text/plain;charset=UTF-8", undefined])(
    "accepts the file whatever the browser calls it (%s)",
    async (type) => {
      const res = await upload(app, readFixture("external/qcad/bracket.dxf"), "b.dxf", type);
      expect(res.statusCode).toBe(201);
    },
  );

  it("rejects an empty body, a non-DXF and a binary DXF", async () => {
    expect((await upload(app, "")).statusCode).toBe(400);

    const text = await upload(app, "hello, this is not a drawing\n");
    expect(text.statusCode).toBe(400);
    expect(text.json().error).toMatch(/^Not a DXF file/);

    const binary = await upload(app, Buffer.from("AutoCAD Binary DXF\r\n\x1a\x00rest"));
    expect(binary.statusCode).toBe(400);
    expect(binary.json().error).toMatch(/Binary DXF is not supported/);
  });

  it("keeps text/plain uploads as exact bytes (cp1255 is not UTF-8)", async () => {
    const file = readFixture("generated/hebrew_r2000_cp1255.dxf");
    const { id } = (await upload(app, file, "x.dxf", "text/plain")).json<DrawingMeta>();
    const back = await app.inject({ url: `/drawings/${id}/file` });
    expect(Buffer.compare(back.rawPayload, file)).toBe(0);
  });

  it("refuses a form (multipart) upload instead of storing the form", async () => {
    const boundary = "----x";
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.dxf"\r\n\r\n0\nEOF\n\r\n--${boundary}--\r\n`;
    const res = await upload(app, body, "a.dxf", `multipart/form-data; boundary=${boundary}`);
    expect(res.statusCode).toBe(415);
    expect(res.json().error).toMatch(/not a form/);
    expect((await app.inject({ url: "/drawings" })).json()).toEqual([]);
  });

  it("answers 400, not 500, for a repeated name parameter", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/drawings?name=a.dxf&name=b.dxf",
      payload: readFixture("external/qcad/bracket.dxf"),
      headers: { "content-type": "application/octet-stream" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects files over the size limit", async () => {
    const res = await upload(app, Buffer.alloc(2 * 1024 * 1024, 0x20));
    expect(res.statusCode).toBe(413);
  });
});

describe("GET /drawings", () => {
  it("lists uploads newest first and returns one by id", async () => {
    const a = (await upload(app, readFixture("external/qcad/bracket.dxf"), "a.dxf")).json();
    await new Promise((r) => setTimeout(r, 5));
    const b = (await upload(app, readFixture("external/qcad/bracket.dxf"), "b.dxf")).json();
    const list = (await app.inject({ url: "/drawings" })).json<DrawingMeta[]>();
    expect(list.map((m) => m.name)).toEqual(["b.dxf", "a.dxf"]);
    expect((await app.inject({ url: `/drawings/${a.id}` })).json()).toEqual(a);
    expect(b.id).not.toBe(a.id);
  });

  it("answers 404 for unknown or malformed ids", async () => {
    for (const id of ["00000000-0000-4000-8000-000000000000", "nope", "..%2F..%2Fetc"]) {
      expect((await app.inject({ url: `/drawings/${id}` })).statusCode).toBe(404);
      expect((await app.inject({ url: `/drawings/${id}/file` })).statusCode).toBe(404);
    }
  });
});

describe("GET /drawings/:id/entities", () => {
  it("returns the parsed document, Hebrew text included", async () => {
    const file = readFixture("generated/hebrew_mixed.dxf");
    const { id } = (await upload(app, file)).json<DrawingMeta>();
    const res = await app.inject({ url: `/drawings/${id}/entities` });
    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc).toEqual(JSON.parse(JSON.stringify(parseDxf(new Uint8Array(file)).document)));
    expect(doc.entities.some((e: { text?: string }) => e.text === "קומה 3 – Level 3")).toBe(true);
  });

  it("gives the same document from the cache and after a restart", async () => {
    const file = readFixture("generated/hebrew_basic.dxf");
    const { id } = (await upload(app, file)).json<DrawingMeta>();
    const first = (await app.inject({ url: `/drawings/${id}/entities` })).json();
    const fresh = buildApp({ dataDir: dir }); // new process: empty cache, same disk
    const second = (await fresh.inject({ url: `/drawings/${id}/entities` })).json();
    await fresh.close();
    expect(second).toEqual(first);
  });

  it("reports what it could not read instead of failing", async () => {
    const { id } = (await upload(app, readFixture("generated/edge_cases.dxf"))).json<DrawingMeta>();
    const doc = (await app.inject({ url: `/drawings/${id}/entities` })).json();
    expect(doc.warnings.length).toBeGreaterThan(0);
    expect(doc.skipped).toMatchObject({ LWPOLYLINE: 1, HATCH: 1 });
  });

  it("answers 404 for an unknown drawing", async () => {
    const res = await app.inject({
      url: "/drawings/00000000-0000-4000-8000-000000000000/entities",
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("POST /drawings/:id/save", () => {
  const save = (id: string, body: unknown) =>
    app.inject({ method: "POST", url: `/drawings/${id}/save`, payload: body as object });

  it("returns the identical file when there are no edits", async () => {
    const file = readFixture("external/qcad/bracket.dxf");
    const { id } = (await upload(app, file)).json<DrawingMeta>();
    const res = await save(id, { commands: [] });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/dxf");
    expect(Buffer.compare(res.rawPayload, file)).toBe(0);
  });

  it("applies edits; the saved file reads back with them and the original is kept", async () => {
    const file = readFixture("generated/hebrew_mixed.dxf");
    const { id } = (await upload(app, file, "קומה.dxf")).json<DrawingMeta>();
    const doc = parseDxf(new Uint8Array(file)).document;
    const [a, b, t] = [
      doc.entities.find((e) => e.type === "LINE")!,
      doc.entities.filter((e) => e.type === "LINE")[1]!,
      doc.entities.find((e) => e.type === "TEXT")!,
    ];
    const commands: EditCommand[] = [
      { kind: "move", handle: a.handle, dx: 10, dy: -5 },
      { kind: "delete", handle: b.handle },
      { kind: "setProp", handle: t.handle, prop: "text", value: "שלום – Hello 42" },
    ];
    const res = await save(id, { commands });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toBe(attachment("קומה-edited.dxf"));

    const after = parseDxf(new Uint8Array(res.rawPayload)).document;
    const byHandle = new Map(after.entities.map((e) => [e.handle, e]));
    expect(byHandle.get(a.handle)).toMatchObject({
      start: { x: (a as { start: { x: number } }).start.x + 10 },
    });
    expect(byHandle.has(b.handle)).toBe(false);
    expect(byHandle.get(t.handle)).toMatchObject({ text: "שלום – Hello 42" });

    // Exactly the bytes dxf-core builds (which keeps everything else identical):
    // nothing in the HTTP layer re-encodes the body.
    expect(Buffer.compare(res.rawPayload, saveDxf(new Uint8Array(file), commands))).toBe(0);

    const original = await app.inject({ url: `/drawings/${id}/file` });
    expect(Buffer.compare(original.rawPayload, file)).toBe(0);
  });

  it("saves dimension edits: a moved text and an added dimension", async () => {
    const file = readFixture("generated/dimensions.dxf");
    const { id } = (await upload(app, file)).json<DrawingMeta>();
    const doc = parseDxf(new Uint8Array(file)).document;
    const dim = doc.entities.find((e) => e.type === "DIMENSION")!;
    const commands: EditCommand[] = [
      { kind: "moveDimText", handle: dim.handle, to: { x: 30, y: -20 } },
      {
        kind: "addDimension",
        handle: "new1",
        dimension: { dimType: 4, defPoint: { x: 30, y: 30 }, defPoint4: { x: 42, y: 30 } },
      },
    ];
    const res = await save(id, { commands });
    expect(res.statusCode).toBe(200);
    const after = parseDxf(new Uint8Array(res.rawPayload)).document;
    const dims = after.entities.filter((e) => e.type === "DIMENSION");
    expect(dims).toHaveLength(doc.entities.filter((e) => e.type === "DIMENSION").length + 1);
    expect(dims.find((e) => e.handle === dim.handle)).toMatchObject({
      textMidpoint: { x: 30, y: -20 },
    });
    expect(Buffer.compare(res.rawPayload, saveDxf(new Uint8Array(file), commands))).toBe(0);
  });

  it("answers 422 with the reason when a command cannot be applied", async () => {
    const { id } = (
      await upload(app, readFixture("external/qcad/bracket.dxf"))
    ).json<DrawingMeta>();
    const res = await save(id, { commands: [{ kind: "delete", handle: "NOPE" }] });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/no supported entity with this handle/);
  });

  it("answers 400 { error } for a malformed body", async () => {
    const { id } = (
      await upload(app, readFixture("external/qcad/bracket.dxf"))
    ).json<DrawingMeta>();
    for (const body of [{}, { commands: "x" }, { commands: [{ kind: "explode", handle: "1" }] }]) {
      const res = await save(id, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(Object.keys(res.json())).toEqual(["error"]);
    }
    const bad = await app.inject({
      method: "POST",
      url: `/drawings/${id}/save`,
      payload: "{not json",
      headers: { "content-type": "application/json" },
    });
    expect(bad.statusCode).toBe(400);
    expect(Object.keys(bad.json())).toEqual(["error"]);
  });

  it("answers 404 for an unknown drawing", async () => {
    const res = await save("00000000-0000-4000-8000-000000000000", { commands: [] });
    expect(res.statusCode).toBe(404);
  });
});

describe("the edit history", () => {
  const bracket = () => readFixture("external/qcad/bracket.dxf");
  async function setup(a = app) {
    const meta = (await upload(a, bracket())).json<DrawingMeta>();
    const handles = parseDxf(new Uint8Array(bracket())).document.entities.map((e) => e.handle);
    return { id: meta.id, handles };
  }
  const put = (id: string, body: object, a = app) =>
    a.inject({ method: "PUT", url: `/drawings/${id}/history`, payload: body });

  it("starts empty, and keeps what is written, also after a restart", async () => {
    const { id, handles } = await setup();
    const first = await app.inject({ url: `/drawings/${id}/history` });
    expect(first.json()).toEqual({ revision: 0, done: [], undone: [] });

    const done: EditCommand[] = [{ kind: "move", handle: handles[0]!, dx: 1, dy: 2 }];
    const undone: EditCommand[] = [{ kind: "delete", handle: handles[1]! }];
    const res = await put(id, { revision: 0, done, undone });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ revision: 1 });

    const again = buildApp({ dataDir: dir });
    const back = await again.inject({ url: `/drawings/${id}/history` });
    expect(back.json()).toEqual({ revision: 1, done, undone });
    await again.close();
  });

  it("refuses a write based on an old revision, saying which is current", async () => {
    const { id, handles } = await setup();
    const done = [{ kind: "delete", handle: handles[0]! }];
    expect((await put(id, { revision: 0, done, undone: [] })).statusCode).toBe(200);
    const stale = await put(id, { revision: 0, done: [], undone: [] });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ revision: 1 });
    expect((await app.inject({ url: `/drawings/${id}/history` })).json().done).toEqual(done);
  });

  it("accepts the same write again, as when its answer was lost", async () => {
    const { id, handles } = await setup();
    const body = { revision: 0, done: [{ kind: "delete", handle: handles[0]! }], undone: [] };
    expect((await put(id, body)).json()).toEqual({ revision: 1 });
    const again = await put(id, body);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ revision: 1 });
    // A different write on the old revision is still a conflict.
    expect((await put(id, { ...body, done: [] })).statusCode).toBe(409);
  });

  it("opens a drawing whose history file cannot be read, as without edits", async () => {
    const { id } = await setup();
    writeFileSync(join(dir, id, "history.json"), "{ not json");
    const res = await app.inject({ url: `/drawings/${id}/history` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ revision: 0, done: [], undone: [] });
    expect((await put(id, { revision: 0, done: [], undone: [] })).statusCode).toBe(200);
  });

  it("lets only one of two writes on the same revision through", async () => {
    const { id, handles } = await setup();
    const results = await Promise.all([
      put(id, { revision: 0, done: [], undone: [] }),
      put(id, { revision: 0, done: [{ kind: "delete", handle: handles[0]! }], undone: [] }),
    ]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });

  it("keeps grouped steps, and checks the commands in them", async () => {
    const { id, handles } = await setup();
    const group = [
      { kind: "delete", handle: handles[0]! },
      { kind: "delete", handle: handles[1]! },
    ];
    expect((await put(id, { revision: 0, done: [group], undone: [] })).statusCode).toBe(200);
    expect((await app.inject({ url: `/drawings/${id}/history` })).json().done).toEqual([group]);
    const twice = [group[0], group[0]];
    expect((await put(id, { revision: 1, done: [twice], undone: [] })).statusCode).toBe(422);
  });

  it("answers 422 when the commands, redone ones too, do not apply", async () => {
    const { id, handles } = await setup();
    const del = { kind: "delete", handle: handles[0]! };
    expect((await put(id, { revision: 0, done: [del, del], undone: [] })).statusCode).toBe(422);
    // Redone after the done ones: deleting the same entity again cannot apply.
    expect((await put(id, { revision: 0, done: [del], undone: [del] })).statusCode).toBe(422);
    expect((await put(id, { revision: 0, done: [], undone: [{ kind: "x" }] })).statusCode).toBe(
      400,
    );
  });

  it("answers 404 for an unknown drawing", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    expect((await app.inject({ url: `/drawings/${id}/history` })).statusCode).toBe(404);
    expect((await put(id, { revision: 0, done: [], undone: [] })).statusCode).toBe(404);
  });
});

describe("serving the web app (as in Docker)", () => {
  it("answers the API under /api as well", async () => {
    const meta = (await upload(app, readFixture("external/qcad/bracket.dxf"))).json<DrawingMeta>();
    const res = await app.inject({ url: `/api/drawings/${meta.id}` });
    expect(res.json()).toEqual(meta);
    expect((await app.inject({ url: "/api/health" })).json()).toEqual({ ok: true });
  });

  it("serves the page and its assets, and nothing outside its folder", async () => {
    const web = mkdtempSync(join(tmpdir(), "cad-web-"));
    mkdirSync(join(web, "assets"));
    writeFileSync(join(web, "index.html"), "<!doctype html><title>x</title>");
    writeFileSync(join(web, "assets", "app-1234.js"), "console.log(1)");
    writeFileSync(join(web, "secret.txt"), "no");
    const a = buildApp({ dataDir: dir, webDir: web });
    try {
      const page = await a.inject({ url: "/" });
      expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(page.body).toContain("<title>x</title>");
      const js = await a.inject({ url: "/assets/app-1234.js" });
      expect(js.statusCode).toBe(200);
      expect(js.headers["content-type"]).toBe("text/javascript; charset=utf-8");
      expect(js.headers["cache-control"]).toContain("immutable");
      const missing = await a.inject({ url: "/assets/missing.js" });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ error: "No such file" });
      for (const url of [
        "/assets/..%2Fsecret.txt",
        "/assets/%2E%2E/secret.txt",
        "/assets/..%2F..%2F..%2Fetc%2Fpasswd",
        "/secret.txt",
      ]) {
        expect((await a.inject({ url })).statusCode, url).toBe(404);
      }
    } finally {
      await a.close();
      rmSync(web, { recursive: true, force: true });
    }
  });

  it("serves no page without webDir", async () => {
    expect((await app.inject({ url: "/" })).statusCode).toBe(404);
  });
});

describe("download names", () => {
  it("adds -edited and keeps Hebrew in filename*", () => {
    expect(editedName("plan.DXF")).toBe("plan-edited.dxf");
    expect(editedName("noext")).toBe("noext-edited.dxf");
    expect(attachment('a"b.dxf')).toBe(
      `attachment; filename="a_b.dxf"; filename*=UTF-8''a%22b.dxf`,
    );
    const h = attachment("קומה (1).dxf");
    expect(h).toMatch(/^attachment; filename="____ \(1\)\.dxf"; filename\*=UTF-8''/);
    expect(decodeURIComponent(h.split("''")[1]!)).toBe("קומה (1).dxf");
    expect(h).not.toMatch(/[^\x20-\x7e]/); // header must be ASCII
  });
});

describe("unknown routes", () => {
  it("answer 404 { error } like every other error", async () => {
    const res = await app.inject({ url: "/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "No route GET /nope" });
  });
});
