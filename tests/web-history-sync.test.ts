// Keeping the edit history on the server (apps/web/src/historySync.ts).

import { describe, expect, it } from "vitest";
import type { EditCommand } from "@cad/dxf-core";
import type { History } from "../apps/web/src/edits";
import {
  ConflictError,
  HistorySync,
  type PutHistory,
  type SyncStatus,
} from "../apps/web/src/historySync";

const cmd = (handle: string): EditCommand => ({ kind: "delete", handle });
const h = (...handles: string[]): History => ({ done: handles.map(cmd), undone: [] });

/** A server whose answers the test releases one at a time. */
function server() {
  const calls: { revision: number; done: number; release(fail?: Error): void }[] = [];
  let revision = 0;
  const put: PutHistory = (body) =>
    new Promise((resolve, reject) => {
      calls.push({
        revision: body.revision,
        done: body.done.length,
        release: (fail) => (fail ? reject(fail) : resolve({ revision: ++revision })),
      });
    });
  return { calls, put };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("keeping the history on the server", () => {
  it("sends one write at a time, then only the latest history", async () => {
    const { calls, put } = server();
    const statuses: SyncStatus["kind"][] = [];
    const sync = new HistorySync(0, put, (s) => statuses.push(s.kind));
    sync.push(h("a"));
    sync.push(h("a", "b"));
    sync.push(h("a", "b", "c"));
    expect(calls).toHaveLength(1);
    calls[0]!.release();
    await tick();
    // The middle history is skipped; the next write names the new revision.
    expect(calls.map((c) => [c.revision, c.done])).toEqual([
      [0, 1],
      [1, 3],
    ]);
    calls[1]!.release();
    await tick();
    expect(statuses).toEqual(["sending", "kept"]);
  });

  it("tries a failed write again by itself, with the newest history", async () => {
    const { calls, put } = server();
    const statuses: SyncStatus[] = [];
    const sync = new HistorySync(4, put, (s) => statuses.push(s), [0]);
    sync.push(h("a"));
    sync.push(h("a", "b")); // queued behind the first write
    calls[0]!.release(new Error("offline"));
    await tick();
    expect(statuses.at(-1)).toEqual({ kind: "failed", message: "offline" });
    await tick();
    // Sent again without another edit, and the newest history, not the failed one.
    expect(calls[1]).toMatchObject({ revision: 4, done: 2 });
    calls[1]!.release(new Error("still offline"));
    await tick();
    await tick();
    expect(calls[2]).toMatchObject({ revision: 4, done: 2 });
    calls[2]!.release();
    await tick();
    expect(statuses.at(-1)).toEqual({ kind: "kept" });
    expect(sync.busy()).toBe(false);
  });

  it("still sends what is queued after it is closed, and says when that is done", async () => {
    const { calls, put } = server();
    const statuses: SyncStatus["kind"][] = [];
    const sync = new HistorySync(0, put, (s) => statuses.push(s.kind), [0]);
    sync.push(h("a"));
    sync.push(h("a", "b"));
    sync.close();
    sync.push(h("a", "b", "c")); // after closing: not taken
    let done = false;
    void sync.settled().then(() => (done = true));
    calls[0]!.release();
    await tick();
    expect(done).toBe(false);
    expect(calls[1]).toMatchObject({ revision: 1, done: 2 });
    calls[1]!.release();
    await tick();
    expect(done).toBe(true);
    expect(calls).toHaveLength(2);
    expect(statuses).toEqual(["sending"]); // nothing reported to a closed page
  });

  it("gives up on a closed page's writes after a few failures", async () => {
    const { calls, put } = server();
    const sync = new HistorySync(0, put, () => {}, [0, 0]);
    sync.push(h("a"));
    sync.close();
    for (let i = 0; i < 3; i++) {
      calls[i]!.release(new Error("down"));
      await tick();
      await tick();
    }
    expect(calls).toHaveLength(3);
    expect(sync.busy()).toBe(false);
    await sync.settled();
  });

  it("stops after a conflict: another client wrote first", async () => {
    const { calls, put } = server();
    const statuses: SyncStatus[] = [];
    const sync = new HistorySync(0, put, (s) => statuses.push(s));
    sync.push(h("a"));
    calls[0]!.release(new ConflictError("changed elsewhere"));
    await tick();
    expect(statuses.at(-1)).toEqual({ kind: "conflict", message: "changed elsewhere" });
    sync.push(h("a", "b"));
    expect(calls).toHaveLength(1);
  });
});
