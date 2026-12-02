/**
 * Guards around ExtractionJob bookkeeping for `/extract`.
 *
 * Kept free of the Prisma client and config imports so it can be tested
 * without a database or env: callers pass in the client they want used.
 */

/** Minimal slice of the Prisma client these helpers need. */
export interface JobStore {
  extractionJob: {
    findFirst(args: {
      where: { channelId: string; status: string };
      select: { id: true };
    }): Promise<{ id: string } | null>;
    updateMany(args: {
      where: { status: string; createdAt: { lt: Date } };
      data: { status: string; error: string; finishedAt: Date };
    }): Promise<{ count: number }>;
  };
}

export const INTERRUPTED_ERROR = "interrupted by restart";

/** Channels with an extraction running in this process. */
const activeChannels = new Set<string>();

export type ChannelLock =
  | { ok: true; release: () => void }
  | { ok: false; reason: "busy"; jobId?: string };

/**
 * Claim a channel for one extraction. Returns `ok: false` when another run on
 * the same channel is already in progress, either in this process (checked
 * synchronously, so two commands that arrive together cannot both pass) or
 * as a `running` job row written by another bot process.
 *
 * The caller must call `release()` when the run ends, success or failure.
 */
export async function acquireChannelLock(db: JobStore, channelId: string): Promise<ChannelLock> {
  if (activeChannels.has(channelId)) return { ok: false, reason: "busy" };
  activeChannels.add(channelId);

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeChannels.delete(channelId);
  };

  try {
    const running = await db.extractionJob.findFirst({
      where: { channelId, status: "running" },
      select: { id: true },
    });
    if (running) {
      release();
      return { ok: false, reason: "busy", jobId: running.id };
    }
  } catch (err) {
    release();
    throw err;
  }

  return { ok: true, release };
}

/**
 * Mark jobs left `running` by a previous process as failed. Only rows created
 * before `bootedAt` are touched, so a job this process has already started is
 * never caught by it.
 */
export async function failInterruptedJobs(db: JobStore, bootedAt: Date): Promise<number> {
  const { count } = await db.extractionJob.updateMany({
    where: { status: "running", createdAt: { lt: bootedAt } },
    data: { status: "failed", error: INTERRUPTED_ERROR, finishedAt: new Date() },
  });
  return count;
}

/**
 * Text shown in Discord when a run fails. The reply is public, so it never
 * carries the raw error (which can include database or storage internals);
 * the full error stays in the bot log and on the job row.
 */
export function publicFailureText(jobId: string): string {
  return `Something went wrong while extracting. Job \`${jobId}\` has the details in the bot log.`;
}

/** For tests only. */
export function _resetChannelLocks(): void {
  activeChannels.clear();
}
