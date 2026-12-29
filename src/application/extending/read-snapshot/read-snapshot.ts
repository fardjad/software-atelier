/** Everything about one initiative at once: its files, and what the running programs add. */
import type { IterationSearchEntry } from "../../../model/index.ts";
import { openInbox } from "../../signals/index.ts";
import type { SnapshotAgents } from "./ports/agents.ts";
import type { SnapshotContributions } from "./ports/contributions.ts";
import type { SnapshotPlaybooks } from "./ports/playbooks.ts";
import type { SnapshotStore } from "./ports/store.ts";
import type { InitiativeSnapshot } from "./snapshot.ts";

export type { InitiativeSnapshot } from "./snapshot.ts";

export class ReadSnapshot {
  readonly #store: SnapshotStore;
  readonly #agents: SnapshotAgents;
  readonly #contributions: SnapshotContributions;
  readonly #playbooks: SnapshotPlaybooks;

  constructor(ports: {
    readonly store: SnapshotStore;
    readonly agents: SnapshotAgents;
    readonly contributions: SnapshotContributions;
    readonly playbooks: SnapshotPlaybooks;
  }) {
    this.#store = ports.store;
    this.#agents = ports.agents;
    this.#contributions = ports.contributions;
    this.#playbooks = ports.playbooks;
  }

  getSnapshot(): Promise<InitiativeSnapshot> {
    return this.#store.readTogether(() => this.#read());
  }

  async #read(): Promise<InitiativeSnapshot> {
    const [snapshot, holdups, active, external, playbookOf] = await Promise.all(
      [
        this.#store.getSnapshot(),
        this.#agents.holdups(),
        this.#store.getActiveAgents(),
        this.#agents.listExternalAgents(),
        this.#contributions.actionOwners(),
      ],
    );
    const entry = active[snapshot.initiative.id];
    const archive =
      this.#playbooks.activeBundle(snapshot.playbook.id)?.archive ??
      snapshot.playbook.archive;
    let iterationSearchEntries:
      | Record<string, readonly IterationSearchEntry[]>
      | undefined;
    if (archive?.searchEntries) {
      for (const iteration of snapshot.iterations) {
        const entries = archive.searchEntries(iteration);
        if (entries?.length) {
          iterationSearchEntries ??= {};
          iterationSearchEntries[iteration.id] = entries;
        }
      }
    }
    return {
      ...snapshot,
      ...(iterationSearchEntries ? { iterationSearchEntries } : {}),
      inbox: openInbox(
        snapshot.inbox,
        snapshot.records,
        this.#playbooks.activeBundle(snapshot.playbook.id),
      ),
      pages: snapshot.pages.map((page) => {
        const type = snapshot.templates.find((t) => t.id === page.pageType);
        return type?.playbook ? { ...page, playbook: type.playbook } : page;
      }),
      signals: snapshot.signals.map((signal) => ({
        ...signal,
        tasks: signal.tasks.map(playbookOf),
      })),
      agents: {
        catalog: this.#playbooks.roles(snapshot.playbook.id),
        running:
          entry && Date.parse(entry.expiresAt) > Date.now()
            ? entry.roles.map((a) => a.id)
            : [],
        external: external.filter(
          (a) => a.initiativeId === snapshot.initiative.id,
        ),
      },
      ...holdups,
    };
  }
}
