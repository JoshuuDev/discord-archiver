import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  acquireChannelLock,
  failInterruptedJobs,
  publicFailureText,
  INTERRUPTED_ERROR,
  _resetChannelLocks,
  type JobStore,
} from "../src/jobs.js";

type Row = { id: string; channelId: string; status: string; createdAt: Date; error?: string; finishedAt?: Date };

function fakeStore(rows: Row[], opts: { delayMs?: number; failFind?: boolean } = {}): JobStore {
  return {
    extractionJob: {
      async findFirst({ where }) {
        if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
        if (opts.failFind) throw new Error("db down");
        const row = rows.find((r) => r.channelId === where.channelId && r.status === where.status);
        return row ? { id: row.id } : null;
      },
      async updateMany({ where, data }) {
        let count = 0;
        for (const r of rows) {
          if (r.status === where.status && r.createdAt < where.createdAt.lt) {
            Object.assign(r, data);
            count++;
          }
        }
        return { count };
      },
    },
  };
}

beforeEach(() => _resetChannelLocks());

test("two concurrent runs on the same channel: only one gets the lock", async () => {
  const db = fakeStore([], { delayMs: 10 });
  const [a, b] = await Promise.all([acquireChannelLock(db, "c1"), acquireChannelLock(db, "c1")]);
  assert.equal([a, b].filter((l) => l.ok).length, 1);
});

test("different channels can run at the same time", async () => {
  const db = fakeStore([]);
  const a = await acquireChannelLock(db, "c1");
  const b = await acquireChannelLock(db, "c2");
  assert.ok(a.ok && b.ok);
});

test("releasing the lock lets the next run start", async () => {
  const db = fakeStore([]);
  const a = await acquireChannelLock(db, "c1");
  assert.ok(a.ok);
  assert.equal((await acquireChannelLock(db, "c1")).ok, false);
  a.release();
  a.release(); // idempotent
  assert.ok((await acquireChannelLock(db, "c1")).ok);
});

test("a running job row from another process blocks the channel", async () => {
  const db = fakeStore([{ id: "j1", channelId: "c1", status: "running", createdAt: new Date() }]);
  const lock = await acquireChannelLock(db, "c1");
  assert.deepEqual(lock, { ok: false, reason: "busy", jobId: "j1" });
  // and the in-process claim was released, so it does not stay stuck
  const other = fakeStore([]);
  assert.ok((await acquireChannelLock(other, "c1")).ok);
});

test("finished job rows do not block the channel", async () => {
  const db = fakeStore([
    { id: "j1", channelId: "c1", status: "completed", createdAt: new Date() },
    { id: "j2", channelId: "c1", status: "failed", createdAt: new Date() },
  ]);
  assert.ok((await acquireChannelLock(db, "c1")).ok);
});

test("a DB error while checking does not leave the channel locked", async () => {
  await assert.rejects(acquireChannelLock(fakeStore([], { failFind: true }), "c1"), /db down/);
  assert.ok((await acquireChannelLock(fakeStore([]), "c1")).ok);
});

test("restart cleanup fails only jobs started before boot", async () => {
  const boot = new Date("2026-12-02T12:00:00Z");
  const rows: Row[] = [
    { id: "old", channelId: "c1", status: "running", createdAt: new Date("2026-12-02T11:00:00Z") },
    { id: "done", channelId: "c1", status: "completed", createdAt: new Date("2026-12-02T10:00:00Z") },
    { id: "new", channelId: "c2", status: "running", createdAt: new Date("2026-12-02T12:00:01Z") },
  ];
  const count = await failInterruptedJobs(fakeStore(rows), boot);
  assert.equal(count, 1);
  assert.equal(rows[0].status, "failed");
  assert.equal(rows[0].error, INTERRUPTED_ERROR);
  assert.ok(rows[0].finishedAt instanceof Date);
  assert.equal(rows[1].status, "completed");
  assert.equal(rows[2].status, "running");
});

test("public failure text names the job but carries no error detail", () => {
  const text = publicFailureText("job123");
  assert.match(text, /job123/);
  assert.doesNotMatch(text, /prisma|ECONNREFUSED|```/i);
});
