import type { Playbook, PlaybookBundle } from "../../../../model/index.ts";

export interface PlaybookStore {
  /** Injects the registered bundles, so that the repository stays free of any Playbook. */
  setPlaybookBundles?(bundles: readonly PlaybookBundle[]): void;
  getInitiative(): Promise<{ readonly playbookId: string }>;
  /** The Playbooks that extensions describe in files. */
  listExtensionPlaybooks(): Promise<readonly Playbook[]>;
}
