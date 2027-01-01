/** Loads Playbooks and extensions, and says what the Playbook of an initiative brings. */
import type {
  AccessContribution,
  CollectionSpec,
  Operation,
  PlaybookBundle,
  RecordSaveContext,
} from "../../../model/index.ts";
import type { PlaybookRegistry } from "./playbook-registry.ts";
import type { PlaybookStore } from "./ports/store.ts";

export { PlaybookRegistry } from "./playbook-registry.ts";

export class LoadPlaybooks {
  readonly #store: PlaybookStore;
  readonly registry: PlaybookRegistry;

  constructor(ports: {
    readonly store: PlaybookStore;
    readonly registry: PlaybookRegistry;
  }) {
    this.#store = ports.store;
    this.registry = ports.registry;
    this.#passBundlesToStore();
  }

  registerPlaybookBundle(bundle: PlaybookBundle): void {
    this.registry.register(bundle);
    this.#passBundlesToStore();
  }

  registerOperations(owner: string, operations: readonly Operation[]): void {
    this.registry.registerOperations(owner, operations);
  }

  registerAccess(owner: string, access: AccessContribution): void {
    this.registry.registerAccess(owner, access);
  }

  async has(playbookId: string | undefined): Promise<boolean> {
    if (!playbookId || this.registry.get(playbookId)) return true;
    const declared = await this.#store.listExtensionPlaybooks();
    return declared.some((p) => p.id === playbookId);
  }

  /** The bundle whose rules apply to an initiative with this Playbook. */
  activeBundle(playbookId: string): PlaybookBundle | undefined {
    return this.registry.get(playbookId) ?? this.registry.defaultBundle();
  }

  activeCollections(playbookId: string): readonly CollectionSpec[] {
    const { id } = this.activeBundle(playbookId)?.manifest ?? {};
    return id ? this.registry.collections(id) : [];
  }

  /** The Playbook of a new initiative that does not name one. */
  newPlaybookId(): string | undefined {
    return this.registry.defaultBundle()?.manifest.id;
  }

  /** What the Playbook of the current initiative adds, or null if it is not loaded. */
  async currentPlaybook(): Promise<Partial<PlaybookBundle> | null> {
    const { playbookId } = await this.#store.getInitiative();
    return (await this.has(playbookId))
      ? (this.activeBundle(playbookId) ?? {})
      : null;
  }

  /** The check of the Playbook before a record is saved. */
  checkRecordSave(
    playbookId: string,
    record: RecordSaveContext,
  ): Readonly<Record<string, unknown>> {
    const check = this.activeBundle(playbookId)?.checkRecordSave;
    return check ? check(record) : record.data;
  }

  #passBundlesToStore(): void {
    this.#store.setPlaybookBundles?.(this.registry.list());
  }
}
