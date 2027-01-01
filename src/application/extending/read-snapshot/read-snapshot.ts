/** Everything about one initiative at once: its files, and what the running programs add. */
import type {
  ActorId,
  EvaluatedImpact,
  IterationSearchEntry,
} from "../../../model/index.ts";
import { openInbox } from "../../signals/index.ts";
import type { SnapshotAgents } from "./ports/agents.ts";
import type { SnapshotContributions } from "./ports/contributions.ts";
import type { SnapshotInitiatives } from "./ports/initiatives.ts";
import type { SnapshotPlaybooks } from "./ports/playbooks.ts";
import type { SnapshotSenders } from "./ports/senders.ts";
import type { SnapshotStore } from "./ports/store.ts";
import type { InitiativeSnapshot, StoredSnapshot, Unsent } from "./snapshot.ts";

type SnapshotImpact = (snapshot: StoredSnapshot) => EvaluatedImpact;

export class ReadSnapshot {
  readonly #store: SnapshotStore;
  readonly #initiatives: SnapshotInitiatives;
  readonly #agents: SnapshotAgents;
  readonly #contributions: SnapshotContributions;
  readonly #playbooks: SnapshotPlaybooks;
  readonly #senders: SnapshotSenders;
  readonly #impact: SnapshotImpact;
  /** Who asks, if somebody signed in. */
  readonly #person: () => ActorId | undefined;

  constructor(ports: {
    readonly store: SnapshotStore;
    readonly initiatives: SnapshotInitiatives;
    readonly agents: SnapshotAgents;
    readonly contributions: SnapshotContributions;
    readonly playbooks: SnapshotPlaybooks;
    readonly senders: SnapshotSenders;
    readonly impact: SnapshotImpact;
    readonly person: () => ActorId | undefined;
  }) {
    this.#store = ports.store;
    this.#initiatives = ports.initiatives;
    this.#agents = ports.agents;
    this.#contributions = ports.contributions;
    this.#playbooks = ports.playbooks;
    this.#senders = ports.senders;
    this.#impact = ports.impact;
    this.#person = ports.person;
  }

  getSnapshot(): Promise<InitiativeSnapshot> {
    return this.#store.readTogether(() => this.#read());
  }

  async #read(): Promise<InitiativeSnapshot> {
    const [snapshot, openId, holdups, active, external, playbookOf] =
      await Promise.all([
        this.#store.getSnapshot(),
        this.#initiatives.getOpenInitiativeId(),
        this.#agents.holdups(),
        this.#store.getActiveAgents(),
        this.#agents.listExternalAgents(),
        this.#contributions.actionOwners(),
      ]);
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
    const initiatives = this.#initiatives.reachable(snapshot.initiatives);
    const unsent = await this.#unsent(snapshot);
    const { refusedInitiatives, initiative } = snapshot;
    return {
      ...snapshot,
      initiatives,
      // Somebody who may not see the open one does not hear of it.
      openInitiativeId:
        initiatives.find((i) => i.id === openId)?.id ?? initiative.id,
      refusedInitiatives: this.#initiatives.reachesAll()
        ? refusedInitiatives
        : [],
      impact: this.#impact(snapshot),
      ...(iterationSearchEntries ? { iterationSearchEntries } : {}),
      inbox: openInbox(
        snapshot.inbox,
        snapshot.records,
        this.#playbooks.activeBundle(snapshot.playbook.id),
        this.#person(),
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
      ...(unsent ? { unsent } : {}),
    };
  }

  async #unsent({
    comments,
    signals,
  }: StoredSnapshot): Promise<Unsent | undefined> {
    const login = this.#senders.login();
    if (!login) return undefined;
    const ids = await this.#senders.queuedByOthers(comments);
    const actors = [
      ...comments
        .filter((c) => ids.includes(c.id))
        .flatMap((c) => [c.actor, c.editedBy]),
      ...signals
        .flatMap((s) => s.tasks)
        .filter((t) => t.waitsForSenderSince)
        .flatMap((t) => t.sender),
    ];
    return {
      comments: ids,
      keyNames: await login.namesOfKeys(
        actors.flatMap((actor) => actor?.keyId ?? []),
      ),
    };
  }
}
