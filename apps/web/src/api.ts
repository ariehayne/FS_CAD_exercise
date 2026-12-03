// Client for the server API (see apps/server/src/app.ts). Vite proxies /api
// to the server, so there is no CORS setup.

import type { DxfDocumentJson } from "@cad/dxf-core";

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

/** The original file, for the viewer to load. */
export const fileUrl = (id: string) => `${API}/drawings/${id}/file`;
