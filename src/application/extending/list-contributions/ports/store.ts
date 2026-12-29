import type { Playbook } from "../../../../model/index.ts";

export interface ContributionStore {
  getInitiative(): Promise<{
    readonly id: string;
    readonly playbookId: string;
  }>;
  listPlaybooks(): Promise<readonly Playbook[]>;
  /** The Playbooks that extensions describe in files. */
  listExtensionPlaybooks(): Promise<readonly Playbook[]>;
}
