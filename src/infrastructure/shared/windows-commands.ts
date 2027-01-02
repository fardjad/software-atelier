/**
 * The commands of an instance on Windows. The controller puts each instance into a job object, which
 * then has everything that the instance starts. The mark in the environment, as on other systems,
 * is missing in a program that one of Git Bash started from another one.
 */
import type { InstanceCommands, OwnCommands } from "./commands.ts";
import { Job, resume } from "./windows.ts";

/** The instance finds its own job by this name. The mark is random, so nobody else has it. */
const jobName = (mark: string): string => `Local\\atelier-${mark}`;

const PAUSE_MS = 10;
const ENDS_IN_MS = 2_000;

/** Fails if Windows does not let the process into a job object. */
export function windowsCommandsOfInstance(
  mark: string,
  pid: number,
  sweepMs: number,
): InstanceCommands {
  const job = Job.create(jobName(mark));
  if (!job.add(pid)) {
    job.close();
    throw new Error(
      "Windows does not let Atelier end what this agent starts, so the agent does not start",
    );
  }
  const suspended = new Map<number, bigint>();
  let sweep: ReturnType<typeof setInterval> | undefined;
  return {
    freeze: (frozen) => {
      clearInterval(sweep);
      sweep = undefined;
      if (!frozen) return resume(suspended);
      const standStill = () => job.suspendMembers({ pid }, suspended);
      standStill();
      // Something that was about to start can be new.
      sweep = setInterval(standStill, sweepMs);
    },
    end: async () => {
      clearInterval(sweep);
      job.end();
      resume(suspended);
      const end = performance.now() + ENDS_IN_MS;
      while (!job.isEmpty() && performance.now() < end) {
        await Bun.sleep(PAUSE_MS);
      }
      job.close();
    },
  };
}

/** Puts a process that just started into a job of its own. */
function heldJob(pid: number): Job | null {
  const job = Job.create();
  if (job.add(pid)) return job;
  // It ended already.
  job.close();
  return null;
}

export function windowsHoldProcess(pid: number): () => void {
  let job = heldJob(pid);
  return () => {
    job?.end();
    job?.close();
    job = null;
  };
}

export function windowsOwnCommands(mark: string): OwnCommands {
  const servers = new Set<Job>();
  const endMembers = async (jobs: readonly Job[]) => {
    // Only open for now, or the job would outlive a controller that is killed.
    const job = Job.open(jobName(mark));
    if (!job) return;
    try {
      const end = performance.now() + ENDS_IN_MS;
      while (
        job.endMembers({ pid: process.pid, jobs }) > 0 &&
        performance.now() < end
      ) {
        await Bun.sleep(PAUSE_MS);
      }
    } finally {
      job.close();
    }
  };
  return {
    end: () => endMembers([...servers]),
    endAll: () => endMembers([]),
    holdServer: (pid) => {
      const job = heldJob(pid);
      if (!job) return () => {};
      servers.add(job);
      return () => {
        if (!servers.delete(job)) return;
        job.end();
        job.close();
      };
    },
  };
}
