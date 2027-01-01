import {
  authoredBy,
  type Initiative,
  type InitiativeSummary,
  localNameOf,
  normalizeEnabledPhases,
  type PhaseId,
} from "../../../model/index.ts";
import { InitiativeNotFoundError, WorkspaceNotEmptyError } from "../errors.ts";
import type { InitiativeRef, RefusedInitiative } from "./initiative-ref.ts";
import type { InitiativeHost } from "./ports/host.ts";
import type { InitiativeLifecycle } from "./ports/lifecycle.ts";
import type { InitiativePlaybooks } from "./ports/playbooks.ts";
import type { InitiativeStore } from "./ports/store.ts";

export type { InitiativeRef, RefusedInitiative } from "./initiative-ref.ts";

export class ManageInitiatives {
  readonly #store: InitiativeStore;
  readonly #host: InitiativeHost;
  readonly #playbooks: InitiativePlaybooks;
  readonly #lifecycle: InitiativeLifecycle;

  constructor(ports: {
    readonly store: InitiativeStore;
    readonly host: InitiativeHost;
    readonly playbooks: InitiativePlaybooks;
    readonly lifecycle: InitiativeLifecycle;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
    this.#lifecycle = ports.lifecycle;
  }

  /** Those that are there for whoever asks. */
  async listInitiatives(): Promise<readonly InitiativeSummary[]> {
    return this.reachable(await this.#store.listInitiatives());
  }

  reachable(
    initiatives: readonly InitiativeSummary[],
  ): readonly InitiativeSummary[] {
    return initiatives.filter((i) => this.#host.reaches(localNameOf(i)));
  }

  reachesAll(): boolean {
    return this.#host.reachesAll();
  }

  /** Nobody knows whose they are, so only those who may see everything see them. */
  async listRefusedInitiatives(): Promise<readonly RefusedInitiative[]> {
    return this.#host.reachesAll() ? this.#store.listRefusedInitiatives() : [];
  }

  /** Null if the workspace has no initiative. */
  getOpenInitiativeId(): Promise<string | null> {
    return this.#store.getOpenInitiativeId(this.#host.person());
  }

  /** Null if it is not here, for example because of another branch. */
  findInitiative(idOrName: string): Promise<InitiativeRef | null> {
    return this.#store.findInitiative(idOrName);
  }

  /** Fails if it is not here. */
  async requireInitiative(idOrName: string): Promise<void> {
    if (!(await this.#store.findInitiative(idOrName))) {
      throw new InitiativeNotFoundError(idOrName);
    }
  }

  getInitiative(): Promise<Initiative> {
    return this.#store.getInitiative();
  }

  async createInitiative(input: {
    readonly title: string;
    readonly goal?: string;
    readonly playbookId?: string;
    /** Without it, the id is made from the title. */
    readonly id?: string;
    /** Fails if the workspace has an initiative already. */
    readonly onlyFirst?: boolean;
  }): Promise<Initiative> {
    const title = input.title.trim();
    if (!title) throw new Error("The initiative needs a title.");
    return this.#store.runExclusive(async () => {
      const [first] = input.onlyFirst
        ? await this.#store.listInitiatives()
        : [];
      if (first) throw new WorkspaceNotEmptyError(first);
      const playbookId = input.playbookId ?? this.#playbooks.newPlaybookId();
      const actor = this.#host.actor();
      const initiative = await this.#store.createInitiative({
        title,
        ...(actor ? { actor } : {}),
        goal: input.goal ?? "",
        ...(playbookId ? { playbookId } : {}),
        ...(input.id ? { id: input.id } : {}),
      });
      this.#host.notify("workspace-updated", `Created "${title}"`);
      return initiative;
    });
  }

  async openInitiative(id: string): Promise<Initiative> {
    return this.#store.runExclusive(async () => {
      await this.#store.openInitiative(id, this.#host.person());
      this.#host.notify("workspace-updated");
      // Another one can be open for everybody else.
      return this.#store.runInInitiative(id, () => this.#store.getInitiative());
    });
  }

  async deleteInitiative(id: string): Promise<void> {
    return this.#store.runExclusive(async () => {
      const all = await this.#store.listInitiatives();
      const title = all.find((i) => i.id === id)?.title ?? id;
      await this.#store.deleteInitiative(id);
      await this.#lifecycle.refreshStored();
      this.#host.notify("workspace-updated", `Deleted "${title}"`);
    });
  }

  async updateInitiative(patch: {
    readonly title?: string;
    readonly goal?: string;
    readonly enabledPhases?: readonly PhaseId[];
    /** Null removes the limit. */
    readonly agentLimitPerDay?: number | null;
  }): Promise<Initiative> {
    return this.#host.change(async () => {
      const { initiative, playbook } = await this.#store.getSnapshot();
      const { agentLimitPerDay: limitBefore, ...config } = initiative;
      const limit =
        patch.agentLimitPerDay === undefined
          ? limitBefore
          : (patch.agentLimitPerDay ?? undefined);
      const orderedPhases = [...playbook.phases]
        .sort((a, b) => a.order - b.order)
        .map((p) => p.id);
      const nextEnabled = patch.enabledPhases
        ? normalizeEnabledPhases(
            patch.enabledPhases,
            orderedPhases,
            playbook.requiredPhases ?? [],
          )
        : initiative.enabledPhases;

      const updated: Initiative = {
        ...config,
        ...(limit === undefined ? {} : { agentLimitPerDay: limit }),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.goal !== undefined ? { goal: patch.goal } : {}),
        enabledPhases: nextEnabled,
        updatedAt: new Date().toISOString(),
        ...authoredBy(this.#host.actor(), initiative),
      };
      await this.#store.saveInitiative(updated);
      this.#host.notify(
        "workspace-updated",
        `Changed the settings of "${updated.title}"`,
      );
      return updated;
    });
  }
}
