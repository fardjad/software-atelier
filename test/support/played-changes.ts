/**
 * What an agent changed in a project that is only in the test. `test/real/changes.real.ts` checks
 * that Git finds the same in a real one.
 */
type Files = ReadonlyMap<string, string>;
interface TaskChanges {
  readonly before: Files;
  readonly after: Files;
}

export function playedChanges() {
  const files = new Map<string, string>();
  const claims = new Map<string, Files>();
  const tasks = new Map<string, TaskChanges>();
  const namesIn = ({ before, after }: TaskChanges) =>
    [...new Set([...before.keys(), ...after.keys()])]
      .filter((name) => before.get(name) !== after.get(name))
      .sort();
  const patch = (task: TaskChanges, only?: string) =>
    namesIn(task)
      .filter((name) => only === undefined || name === only)
      .map(
        (name) =>
          `${name}\n-${task.before.get(name) ?? ""}\n+${task.after.get(name) ?? ""}\n`,
      )
      .join("");
  return {
    /** An agent writes a file of the project. */
    write: (name: string, text: string) => void files.set(name, text),
    remember: async (claimId: string) => {
      claims.set(claimId, new Map(files));
    },
    detect: async (claimId: string) => {
      const before = claims.get(claimId);
      if (!before) return null;
      const task = { before, after: new Map(files) };
      return {
        changes: {
          files: namesIn(task),
          artifacts: [],
          size: patch(task).length,
        },
        keep: async (taskIds: readonly string[]) => {
          for (const id of taskIds) tasks.set(id, task);
          claims.set(claimId, task.after);
        },
      };
    },
    read: async (taskId: string, only?: string) => {
      const task = tasks.get(taskId);
      return task ? patch(task, only) : null;
    },
  };
}

export type PlayedChanges = ReturnType<typeof playedChanges>;
