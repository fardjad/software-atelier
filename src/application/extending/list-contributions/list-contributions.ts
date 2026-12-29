/** What Playbooks and extensions bring, and which of it an initiative can use. */
import type {
  NewTask,
  OwnedOperation,
  Playbook,
  ResultField,
} from "../../../model/index.ts";
import {
  type Contributor,
  contributorOf,
  OtherPlaybookError,
} from "../contributors.ts";
import { contributorIdProblem } from "../core-commands.ts";
import type { ContributionPlaybooks } from "./ports/playbooks.ts";
import type { ContributionRegistry } from "./ports/registry.ts";
import type { ContributionStore } from "./ports/store.ts";

export class ListContributions {
  readonly #store: ContributionStore;
  readonly #registry: ContributionRegistry;
  readonly #playbooks: ContributionPlaybooks;

  constructor(ports: {
    readonly store: ContributionStore;
    readonly registry: ContributionRegistry;
    readonly playbooks: ContributionPlaybooks;
  }) {
    this.#store = ports.store;
    this.#registry = ports.registry;
    this.#playbooks = ports.playbooks;
  }

  /** What each Playbook and extension brings, in every initiative. */
  async listContributors(): Promise<readonly Contributor[]> {
    const known = this.#registry.contributors();
    // An extension can also describe a Playbook in a file, without any code.
    const declared = (await this.#store.listExtensionPlaybooks()).filter(
      ({ id }) => !contributorIdProblem(id) && !this.#registry.get(id),
    );
    const inFiles = new Set(declared.map((p) => p.id));
    return [
      ...known.filter((c) => !inFiles.has(c.id)),
      ...declared.map((p) =>
        contributorOf(
          p.id,
          p,
          undefined,
          known.find((c) => c.id === p.id)?.operationsForAll,
        ),
      ),
    ];
  }

  /** Fails if the initiative does not use the Playbook that this belongs to. */
  async checkContributor(contributor: Contributor): Promise<void> {
    if (!contributor.playbookId) return;
    const initiative = await this.#store.getInitiative();
    if (initiative.playbookId !== contributor.playbookId) {
      throw new OtherPlaybookError(contributor, initiative);
    }
  }

  /** The operations an agent can run in this initiative. */
  async listOperations(): Promise<readonly OwnedOperation[]> {
    const { playbookId } = await this.#store.getInitiative();
    return this.#registry.operations(playbookId);
  }

  /** The result fields of the task origins of this initiative's Playbook. */
  async listResultFields(): Promise<readonly ResultField[]> {
    const { playbookId } = await this.#store.getInitiative();
    const origins = this.#playbooks.activeBundle(playbookId)?.taskOrigins ?? [];
    return origins.flatMap((origin) => origin.resultFields ?? []);
  }

  /** Adds the Playbook to a task if its action is from one. */
  async actionOwners(): Promise<
    <T extends NewTask>(task: T) => T & { readonly playbook?: string }
  > {
    const contributors = await this.listContributors();
    return (task) => {
      const from = contributors.find((c) =>
        c.signalActions.includes(task.action),
      );
      return from ? { ...task, playbook: from.id } : task;
    };
  }

  async listPlaybooks(): Promise<readonly Playbook[]> {
    return this.#store.listPlaybooks();
  }
}
