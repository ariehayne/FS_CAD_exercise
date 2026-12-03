// Keeps the server's copy of the edit history up to date, so a reload (or
// another browser) continues with the same edits.
//  - Writes go one at a time; when the history changes while one is on its
//    way, only the latest is sent next.
//  - A write that fails (network, server error) is tried again, later and
//    later, with the newest history; nothing waits for the next edit.
//  - A write the server refuses because another client wrote first
//    (conflict) stops the syncing: the edits here are not lost, but no
//    longer kept, and the page says so.
//  - When the page closes, what is queued is still sent (close()); a page
//    opening the same drawing waits for that first (settled()), so it reads
//    the history as it ends up.

import type { History, Step } from "./edits";

export type SyncStatus =
  | { kind: "kept" }
  | { kind: "sending" }
  | { kind: "failed"; message: string }
  | { kind: "conflict"; message: string };

/** The server said another client wrote the history first. */
export class ConflictError extends Error {}

export type PutHistory = (body: {
  revision: number;
  done: readonly Step[];
  undone: readonly Step[];
}) => Promise<{ revision: number }>;

/** Waits before each retry of a failed write, the last one repeating. */
const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

export class HistorySync {
  private pending: History | null = null;
  private sending = false;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  /** After a conflict: nothing more is sent. */
  private stopped = false;
  /** The page is gone: queued writes still go, but no new ones and no status. */
  private closed = false;
  private waiting: (() => void)[] = [];

  constructor(
    private revision: number,
    private readonly put: PutHistory,
    private readonly onStatus: (s: SyncStatus) => void,
    private readonly retryMs: readonly number[] = RETRY_MS,
  ) {}

  /** Sends `h` once the write before it (if any) is done. */
  push(h: History): void {
    if (this.stopped || this.closed) return;
    this.pending = h;
    if (!this.sending && !this.retry) void this.drain();
  }

  /** Whether some edits are not on the server yet. */
  busy(): boolean {
    return !this.stopped && (this.sending || this.pending !== null);
  }

  /** Takes no more changes; what is queued is still sent (a few tries at most). */
  close(): void {
    this.closed = true;
    this.settleIfIdle();
  }

  /** Resolves once nothing is queued or being sent. */
  settled(): Promise<void> {
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      this.settleIfIdle();
    });
  }

  private status(s: SyncStatus): void {
    if (!this.closed) this.onStatus(s);
  }

  private settleIfIdle(): void {
    if (this.busy()) return;
    for (const resolve of this.waiting.splice(0)) resolve();
  }

  private async drain(): Promise<void> {
    this.sending = true;
    this.status({ kind: "sending" });
    while (this.pending && !this.stopped) {
      const h = this.pending;
      this.pending = null;
      try {
        const res = await this.put({ revision: this.revision, done: h.done, undone: h.undone });
        this.revision = res.revision;
        this.failures = 0;
      } catch (e) {
        this.sending = false;
        if (e instanceof ConflictError) {
          this.stopped = true;
          this.pending = null;
          this.status({ kind: "conflict", message: e.message });
          this.settleIfIdle();
          return;
        }
        // Try again with the newest history: this one, unless a newer came meanwhile.
        this.pending ??= h;
        this.failures++;
        this.status({ kind: "failed", message: (e as Error).message });
        if (this.closed && this.failures > this.retryMs.length) {
          // The page is gone and the server still fails: give up.
          this.pending = null;
          this.settleIfIdle();
          return;
        }
        const wait = this.retryMs[Math.min(this.failures, this.retryMs.length) - 1]!;
        this.retry = setTimeout(() => {
          this.retry = null;
          void this.drain();
        }, wait);
        return;
      }
    }
    this.sending = false;
    if (!this.stopped) this.status({ kind: "kept" });
    this.settleIfIdle();
  }
}

// The latest sync of each drawing, also after its page closed.
const syncs = new Map<string, HistorySync>();

/** Records the sync of a drawing's page, for settled(). */
export function trackSync(id: string, sync: HistorySync): void {
  syncs.set(id, sync);
}

/** Resolves once a closed page's writes to this drawing are done (or after `limitMs`). */
export function settled(id: string, limitMs = 10_000): Promise<void> {
  const sync = syncs.get(id);
  if (!sync) return Promise.resolve();
  return Promise.race([sync.settled(), new Promise<void>((r) => setTimeout(r, limitMs))]);
}
