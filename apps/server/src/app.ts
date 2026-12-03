// HTTP API. The web app reaches it through /api: Vite's proxy strips that
// prefix in development, and the server itself strips it otherwise (it also
// answers without it). With `webDir` (the built web app, as in Docker) it
// serves the app too, on the same port.
//
//   POST /drawings?name=plan.dxf      body: the DXF bytes  -> 201 DrawingMeta
//   GET  /drawings                    -> DrawingMeta[] (newest first)
//   GET  /drawings/:id                -> DrawingMeta
//   GET  /drawings/:id/file           -> the original bytes (the viewer loads these)
//   GET  /drawings/:id/entities       -> DxfDocumentJson: supported entities, layers,
//                                        styles, warnings, counts of skipped types
//   GET  /drawings/:id/history        -> { revision, done, undone }: the editor's
//                                        history, so a reload keeps unsaved edits
//   PUT  /drawings/:id/history        body: { revision, done, undone }, revision
//                                     being the one the client last saw
//                                     -> { revision }: the new one (409 when another
//                                        client wrote in between; 422 if the commands
//                                        do not apply)
//   POST /drawings/:id/save           body: { commands: EditCommand[] }
//                                     -> the edited DXF as a download; the stored
//                                        original is not changed (422 if a command
//                                        cannot be applied)
//
// Errors are { error: string } with a 4xx status.

import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import Fastify, { type FastifyReply } from "fastify";
import {
  applyCommands,
  EditError,
  parseDxf,
  saveDxf,
  type DxfDocumentJson,
  type EditCommand,
} from "@cad/dxf-core";
import { DrawingStore, type StoredHistory } from "./store.js";

export interface AppOptions {
  /** Where drawings are stored. */
  dataDir: string;
  logger?: boolean;
  /** Largest upload in bytes. */
  maxUploadBytes?: number;
  /** The built web app (apps/web/dist), to serve at / and /assets/. */
  webDir?: string;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json",
};

/**
 * Content-Disposition for a download. Header values are Latin-1, so a Hebrew
 * name goes in filename* (RFC 5987, UTF-8); filename is an ASCII fallback.
 */
export function attachment(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** "plan.dxf" -> "plan-edited.dxf" */
export const editedName = (name: string) => name.replace(/(\.dxf)?$/i, "") + "-edited.dxf";

/** Shape check only; applyCommands checks the values and says what is wrong. */
const commandSchema = {
  type: "object",
  required: ["kind", "handle"],
  properties: {
    kind: { enum: ["move", "delete", "setProp", "moveDimText", "addDimension", "addEntity"] },
    handle: { type: "string" },
  },
} as const;

const commandsSchema = { type: "array", maxItems: 100_000, items: commandSchema } as const;

/** History steps: a command, or a group of them undone together. */
const stepsSchema = {
  type: "array",
  maxItems: 100_000,
  items: {
    anyOf: [commandSchema, { type: "array", maxItems: 100_000, items: commandSchema }],
  },
} as const;

type Step = EditCommand | EditCommand[];
const commandsOf = (steps: Step[]) => steps.flatMap((s) => (Array.isArray(s) ? s : [s]));

const saveSchema = {
  body: {
    type: "object",
    required: ["commands"],
    additionalProperties: false,
    properties: { commands: commandsSchema },
  },
} as const;

const historySchema = {
  body: {
    type: "object",
    required: ["revision", "done", "undone"],
    additionalProperties: false,
    properties: {
      revision: { type: "integer", minimum: 0 },
      done: stepsSchema,
      undone: stepsSchema,
    },
  },
} as const;

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: "No such drawing" });
const noFile = (reply: FastifyReply) => reply.code(404).send({ error: "No such file" });

export function buildApp(options: AppOptions) {
  const app = Fastify({
    logger: options.logger ?? false,
    // Parsing is synchronous and holds the whole file in memory, so keep this modest.
    bodyLimit: options.maxUploadBytes ?? 30 * 1024 * 1024,
    // /api/drawings is /drawings: the prefix the web app uses.
    rewriteUrl: (req) => (/^\/api(\/|$)/.test(req.url ?? "") ? req.url!.slice(4) || "/" : req.url!),
  });
  const store = new DrawingStore(options.dataDir);

  // Originals never change, so a parsed document stays valid. Keep the last
  // few: the browser asks for the entities right after uploading.
  const documents = new Map<string, DxfDocumentJson>();
  const remember = (id: string, doc: DxfDocumentJson) => {
    documents.delete(id);
    documents.set(id, doc);
    if (documents.size > 4) documents.delete(documents.keys().next().value!);
  };

  // Uploads are the raw file bytes, whatever the browser calls the type
  // (.dxf is sent as application/dxf, image/vnd.dxf, octet-stream or nothing).
  // JSON keeps Fastify's own parser.
  // text/plain would be decoded to a string, losing the exact bytes, so it
  // goes through the same parser. A form upload (multipart) is refused rather
  // than stored with its boundaries as if they were part of the file.
  app.removeContentTypeParser("text/plain");
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  app.addContentTypeParser(/^multipart\//, (_req, _payload, done) =>
    done(
      Object.assign(new Error("Send the DXF file itself as the request body, not a form"), {
        statusCode: 415,
      }),
    ),
  );

  // Every error has the same shape, { error }. Client errors say what was
  // wrong (bad JSON, schema, too large); server errors are logged, not shown.
  app.setErrorHandler((err: { statusCode?: number; message: string }, req, reply) => {
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) req.log.error(err);
    return reply
      .code(status)
      .send({ error: status === 500 ? "Internal server error" : err.message });
  });

  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ error: `No route ${req.method} ${req.url}` }),
  );

  app.get("/health", async () => ({ ok: true }));

  const { webDir } = options;
  if (webDir) {
    const root = resolve(webDir);
    const sendFile = async (reply: FastifyReply, dir: string, rel: string, cache: string) => {
      const base = resolve(root, dir);
      const file = resolve(base, rel);
      // Nothing outside its folder, whatever the path says.
      if (!file.startsWith(base + sep)) return noFile(reply);
      let bytes: Buffer;
      try {
        bytes = await readFile(file);
      } catch {
        return noFile(reply);
      }
      return reply
        .type(CONTENT_TYPES[extname(file)] ?? "application/octet-stream")
        .header("cache-control", cache)
        .send(bytes);
    };
    // The page itself is checked every time; assets have hashed names, so they never change.
    app.get("/", (_req, reply) => sendFile(reply, ".", "index.html", "no-cache"));
    app.get<{ Params: { "*": string } }>("/assets/*", (req, reply) =>
      sendFile(reply, "assets", req.params["*"], "public, max-age=31536000, immutable"),
    );
  }

  const uploadSchema = {
    querystring: {
      type: "object",
      properties: { name: { type: "string", maxLength: 1000 } },
    },
  } as const;

  app.post<{ Querystring: { name?: string } }>(
    "/drawings",
    { schema: uploadSchema },
    async (req, reply) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return reply.code(400).send({ error: "Send the DXF file as the request body" });
      }
      const bytes = new Uint8Array(req.body);
      const { document, structure } = parseDxf(bytes);
      if (structure.sections.length === 0) {
        const reason = structure.warnings[0]?.message ?? "no DXF sections found";
        return reply.code(400).send({ error: `Not a DXF file: ${reason}` });
      }
      const meta = await store.add(req.query.name, bytes);
      remember(meta.id, document);
      return reply.code(201).send(meta);
    },
  );

  app.get("/drawings", async () => store.list());

  app.get<{ Params: { id: string } }>("/drawings/:id", async (req, reply) => {
    const meta = await store.meta(req.params.id);
    return meta ?? notFound(reply);
  });

  app.get<{ Params: { id: string } }>("/drawings/:id/file", async (req, reply) => {
    const bytes = await store.original(req.params.id);
    if (!bytes) return notFound(reply);
    return reply.type("application/dxf").send(Buffer.from(bytes));
  });

  /** The parsed original, or undefined when there is no such drawing. */
  const documentOf = async (id: string): Promise<DxfDocumentJson | undefined> => {
    const cached = documents.get(id);
    if (cached) {
      remember(id, cached); // most recently used goes last
      return cached;
    }
    const bytes = await store.original(id);
    if (!bytes) return undefined;
    const doc = parseDxf(bytes).document;
    remember(id, doc);
    return doc;
  };

  app.get<{ Params: { id: string } }>("/drawings/:id/entities", async (req, reply) => {
    return (await documentOf(req.params.id)) ?? notFound(reply);
  });

  app.get<{ Params: { id: string } }>("/drawings/:id/history", async (req, reply) => {
    return (await store.history(req.params.id)) ?? notFound(reply);
  });

  // Writes to one drawing's history run one at a time, so the revision check
  // and the write cannot interleave with another request's.
  const writing = new Map<string, Promise<unknown>>();
  const oneAtATime = <T>(id: string, work: () => Promise<T>): Promise<T> => {
    const run = (writing.get(id) ?? Promise.resolve()).catch(() => undefined).then(work);
    writing.set(id, run);
    void run.finally(() => writing.get(id) === run && writing.delete(id)).catch(() => undefined);
    return run;
  };

  app.put<{
    Params: { id: string };
    Body: { revision: number; done: Step[]; undone: Step[] };
  }>(
    "/drawings/:id/history",
    { schema: historySchema, bodyLimit: 10 * 1024 * 1024 },
    async (req, reply) => {
      const { id } = req.params;
      const doc = await documentOf(id);
      if (!doc) return notFound(reply);
      const { revision, done, undone } = req.body;
      try {
        // Redo applies the undone commands last-first, after the done ones.
        applyCommands(
          doc.entities,
          [...commandsOf(done), ...commandsOf([...undone].reverse())],
          doc,
        );
      } catch (err) {
        if (err instanceof EditError) return reply.code(422).send({ error: err.message });
        throw err;
      }
      return oneAtATime(id, async () => {
        const current = (await store.history(id))!;
        // This same write again (its answer was lost): it is done already.
        const same =
          current.revision === revision + 1 &&
          JSON.stringify([current.done, current.undone]) === JSON.stringify([done, undone]);
        if (same) return { revision: current.revision };
        if (current.revision !== revision) {
          return reply.code(409).send({
            error: "The edits were changed elsewhere (another tab?) since this page loaded them",
            revision: current.revision,
          });
        }
        const next: StoredHistory = { revision: revision + 1, done, undone };
        await store.setHistory(id, next);
        return { revision: next.revision };
      });
    },
  );

  app.post<{ Params: { id: string }; Body: { commands: EditCommand[] } }>(
    "/drawings/:id/save",
    // The command list is small JSON; it never needs the upload limit.
    { schema: saveSchema, bodyLimit: 10 * 1024 * 1024 },
    async (req, reply) => {
      const meta = await store.meta(req.params.id);
      const bytes = meta && (await store.original(meta.id));
      if (!meta || !bytes) return notFound(reply);
      let saved: Uint8Array;
      try {
        saved = saveDxf(bytes, req.body.commands);
      } catch (err) {
        if (err instanceof EditError) return reply.code(422).send({ error: err.message });
        throw err;
      }
      return reply
        .type("application/dxf")
        .header("content-disposition", attachment(editedName(meta.name)))
        .send(Buffer.from(saved));
    },
  );

  return app;
}
