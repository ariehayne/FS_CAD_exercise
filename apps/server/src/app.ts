// HTTP API. All routes are relative; the web app reaches them through /api.
//
//   POST /drawings?name=plan.dxf      body: the DXF bytes  -> 201 DrawingMeta
//   GET  /drawings                    -> DrawingMeta[] (newest first)
//   GET  /drawings/:id                -> DrawingMeta
//   GET  /drawings/:id/file           -> the original bytes (the viewer loads these)
//   GET  /drawings/:id/entities       -> DxfDocumentJson: supported entities, layers,
//                                        styles, warnings, counts of skipped types
//   POST /drawings/:id/save           body: { commands: EditCommand[] }
//                                     -> the edited DXF as a download; the stored
//                                        original is not changed (422 if a command
//                                        cannot be applied)
//
// Errors are { error: string } with a 4xx status.

import Fastify, { type FastifyReply } from "fastify";
import {
  EditError,
  parseDxf,
  saveDxf,
  type DxfDocumentJson,
  type EditCommand,
} from "@cad/dxf-core";
import { DrawingStore } from "./store.js";

export interface AppOptions {
  /** Where drawings are stored. */
  dataDir: string;
  logger?: boolean;
  /** Largest upload in bytes. */
  maxUploadBytes?: number;
}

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
const saveSchema = {
  body: {
    type: "object",
    required: ["commands"],
    additionalProperties: false,
    properties: {
      commands: {
        type: "array",
        maxItems: 100_000,
        items: {
          type: "object",
          required: ["kind", "handle"],
          properties: {
            kind: { enum: ["move", "delete", "setProp", "moveDimText", "addDimension"] },
            handle: { type: "string" },
          },
        },
      },
    },
  },
} as const;

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: "No such drawing" });

export function buildApp(options: AppOptions) {
  const app = Fastify({
    logger: options.logger ?? false,
    // Parsing is synchronous and holds the whole file in memory, so keep this modest.
    bodyLimit: options.maxUploadBytes ?? 30 * 1024 * 1024,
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

  app.get<{ Params: { id: string } }>("/drawings/:id/entities", async (req, reply) => {
    const cached = documents.get(req.params.id);
    if (cached) {
      remember(req.params.id, cached); // most recently used goes last
      return cached;
    }
    const bytes = await store.original(req.params.id);
    if (!bytes) return notFound(reply);
    const doc = parseDxf(bytes).document;
    remember(req.params.id, doc);
    return doc;
  });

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
