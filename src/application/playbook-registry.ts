import {
  type AgentCatalog,
  CORE_AGENTS,
  extendAgentCatalog,
  type Operation,
  type PlaybookBundle,
} from "../model/index.ts";
import { applyChangeSet } from "./operations/apply-change-set.ts";

const CORE = "";

/**
 * Core PlaybookRegistry: treats the Embedded Playbook and external/project Extensions
 * identically through `registerPlaybookBundle()`. Core itself never imports any concrete Playbook.
 */
export class PlaybookRegistry {
  readonly #bundles = new Map<string, PlaybookBundle>();
  readonly #operations = new Map<string, readonly Operation[]>();

  constructor(initialBundles: readonly PlaybookBundle[] = []) {
    this.registerOperations(CORE, [applyChangeSet]);
    for (const bundle of initialBundles) {
      this.register(bundle);
    }
  }

  register(bundle: PlaybookBundle): void {
    const id = bundle.manifest.id;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      throw new Error(
        `Invalid playbook id "${id}": must match /^[a-z0-9][a-z0-9-]*$/.`,
      );
    }
    this.#assertNewOperations(bundle.operations ?? [], id, null);
    this.#assertAgentsFit(bundle);
    this.#bundles.set(id, bundle);
  }

  /** Registers operations that work with every Playbook. */
  registerOperations(owner: string, operations: readonly Operation[]): void {
    this.#assertNewOperations(operations, null, owner);
    this.#operations.set(owner, operations);
  }

  /** The operations for an initiative, or for all of them if no Playbook is given. */
  operations(playbookId?: string): readonly Operation[] {
    return Array.from(
      new Set([
        ...Array.from(this.#operations.values()).flat(),
        ...this.list()
          .filter(
            ({ manifest }) =>
              playbookId === undefined ||
              manifest.id === playbookId ||
              manifest.extendsPlaybookId === playbookId,
          )
          .flatMap((bundle) => bundle.operations ?? []),
      ]),
    );
  }

  /** The agents for an initiative: those of Core, its Playbook, and the extensions of it. */
  agents(playbookId: string): AgentCatalog {
    return catalogOf(this.#bundlesFor(playbookId, this.list()));
  }

  /** Extensions come after the Playbook that they extend. */
  #bundlesFor(
    playbookId: string,
    bundles: readonly PlaybookBundle[],
  ): readonly PlaybookBundle[] {
    return [
      ...bundles.filter((b) => b.manifest.id === playbookId),
      ...bundles.filter((b) => b.manifest.extendsPlaybookId === playbookId),
    ];
  }

  /** Throws if the agents of a Playbook do not fit the ones that it is used with. */
  #assertAgentsFit(bundle: PlaybookBundle): void {
    const { id, extendsPlaybookId } = bundle.manifest;
    const others = this.list().filter((b) => b.manifest.id !== id);
    catalogOf(this.#bundlesFor(extendsPlaybookId ?? id, [...others, bundle]));
  }

  /** Registering the same owner again replaces its operations, so those do not count as taken. */
  #assertNewOperations(
    operations: readonly Operation[],
    bundleId: string | null,
    owner: string | null,
  ): void {
    const taken = new Map(
      [
        ...Array.from(this.#operations)
          .filter(([id]) => id !== owner)
          .flatMap(([, list]) => list),
        ...this.list()
          .filter(({ manifest }) => manifest.id !== bundleId)
          .flatMap((bundle) => bundle.operations ?? []),
      ].map((op) => [op.name, op]),
    );
    for (const operation of operations) {
      const { name } = operation;
      if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
        throw new Error(
          `Invalid operation name "${name}": must match /^[a-z0-9][a-z0-9-]*$/.`,
        );
      }
      // Two Playbooks can share an operation, but a name always means the same one.
      const other = taken.get(name);
      if (other && other !== operation) {
        throw new Error(`There is already an operation named "${name}".`);
      }
      taken.set(name, operation);
    }
  }

  get(playbookId: string): PlaybookBundle | undefined {
    return this.#bundles.get(playbookId);
  }

  list(): readonly PlaybookBundle[] {
    return Array.from(this.#bundles.values());
  }

  defaultBundle(): PlaybookBundle | undefined {
    return this.#bundles.values().next().value;
  }
}

const catalogOf = (bundles: readonly PlaybookBundle[]): AgentCatalog =>
  bundles.reduce(
    (catalog, { agents }) => extendAgentCatalog(catalog, agents ?? {}),
    CORE_AGENTS,
  );
