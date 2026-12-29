import type { NewTask } from "../../../../model/index.ts";

export interface SnapshotContributions {
  /** Adds the Playbook to a task if its action is from one. */
  actionOwners(): Promise<
    <T extends NewTask>(task: T) => T & { readonly playbook?: string }
  >;
}
