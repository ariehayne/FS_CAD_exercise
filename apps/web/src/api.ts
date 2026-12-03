// Client for the server API (see apps/server/src/app.ts). Vite proxies /api
// to the server, so there is no CORS setup.

import type { DxfDocumentJson, EditCommand } from "@cad/dxf-core";
import type { Step } from "./edits";
import { ConflictError } from "./historySync";

export interface DrawingMeta {
  id: string;
  name: string;
  size: number;
  sha256: string;
  uploadedAt: string;
}

const API = "/api";

/** Throws the server's { error } message, or the HTTP status when there is none. */
async function check(res: Response): Promise<Response> {
  if (res.ok) return res;
  let message = `${res.status} ${res.statusText}`;
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) message = body.error;
  } catch {
    // not JSON: keep the status text
  }
  throw new Error(message);
}

export async function uploadDrawing(file: File): Promise<DrawingMeta> {
  // The raw bytes, not a form: the server stores exactly what it receives.
  const res = await fetch(`${API}/drawings?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: file,
  });
  return (await check(res)).json();
}

export async function listDrawings(): Promise<DrawingMeta[]> {
  return (await check(await fetch(`${API}/drawings`))).json();
}

export async function getDrawing(id: string): Promise<DrawingMeta> {
  return (await check(await fetch(`${API}/drawings/${id}`))).json();
}

export async function getDocument(id: string): Promise<DxfDocumentJson> {
  return (await check(await fetch(`${API}/drawings/${id}/entities`))).json();
}

export interface StoredHistory {
  revision: number;
  done: Step[];
  undone: Step[];
}

/** The edit history the server keeps for the drawing. */
export async function getHistory(id: string): Promise<StoredHistory> {
  return (await check(await fetch(`${API}/drawings/${id}/history`))).json();
}

/** Replaces the server's history; throws ConflictError when another client wrote since `revision`. */
export async function putHistory(
  id: string,
  body: { revision: number; done: readonly Step[]; undone: readonly Step[] },
): Promise<{ revision: number }> {
  const json = JSON.stringify(body);
  const res = await fetch(`${API}/drawings/${id}/history`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: json,
    // Finishes even if the page is reloaded meanwhile (browsers allow this up to 64 KB).
    keepalive: json.length < 60_000,
  });
  if (res.status === 409) {
    throw new ConflictError(
      "These edits were changed in another tab or browser; reload to continue from there. " +
        "Edits made here are no longer kept.",
    );
  }
  return (await check(res)).json();
}

/** The original file, for the viewer to load. */
export const fileUrl = (id: string) => `${API}/drawings/${id}/file`;

/** The file name from a Content-Disposition header (the UTF-8 filename* when present). */
export function dispositionName(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1]!.trim());
    } catch {
      // malformed: fall back to the plain name
    }
  }
  return /filename="([^"]*)"/i.exec(header)?.[1] ?? null;
}

/** The original with the commands applied, as the server writes it. */
export async function saveDrawing(
  id: string,
  commands: readonly EditCommand[],
): Promise<{ blob: Blob; name: string | null }> {
  const res = await check(
    await fetch(`${API}/drawings/${id}/save`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commands }),
    }),
  );
  return { blob: await res.blob(), name: dispositionName(res.headers.get("content-disposition")) };
}
