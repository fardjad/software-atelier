import {
  type CollectionSpec,
  collectionsOf,
  type Operation,
  type OwnedOperation,
  type OwnedValidator,
  type PlaybookBundle,
  type RoleCatalog,
  roleCatalogOf,
  validatorsOf,
} from "../../../model/index.ts";
import { applyChangeSet } from "../../workspace/index.ts";
import { type Contributor, contributorOf } from "../contributors.ts";
import {
  contributorIdProblem,
  operationNameProblem,
  operationToolName,
  toolNameProblem,
} from "../core-commands.ts";

const CORE = "";

const ownedBy = (owner: string, operation: Operation): OwnedOperation =>
  owner === CORE ? operation : { ...operation, playbook: owner };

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
    const problem = contributorIdProblem(id);
    if (problem) throw new Error(problem);
    const known = this.#bundles.get(id);
    if (known && known !== bundle) {
      throw new Error(`There is already a Playbook or an extension "${id}".`);
    }
    this.#assertNewOperations(bundle.operations ?? [], id, null);
    this.#assertRolesFit(bundle);
    this.#bundles.set(id, bundle);
  }

  /** Registers operations that work with every Playbook. The owner is the id of an extension. */
  registerOperations(owner: string, operations: readonly Operation[]): void {
    const problem = owner === CORE ? null : contributorIdProblem(owner);
    if (problem) throw new Error(problem);
    this.#assertNewOperations(operations, null, owner);
    this.#operations.set(owner, operations);
  }

  /** The operations of Core. */
  coreOperations(): readonly Operation[] {
    return this.#operations.get(CORE) ?? [];
  }

  /** Every Playbook and extension that has something for a command and for routes. */
  contributors(): readonly Contributor[] {
    const ids = new Set([
      ...this.#bundles.keys(),
      ...[...this.#operations.keys()].filter((id) => id !== CORE),
    ]);
    return [...ids].map((id) => {
      const bundle = this.#bundles.get(id);
      return contributorOf(
        id,
        bundle?.manifest,
        bundle,
        this.#operations.get(id),
      );
    });
  }

  /** The collections for an initiative: those of its Playbook, and of the extensions of it. */
  collections(playbookId: string): readonly CollectionSpec[] {
    return collectionsOf(this.list(), playbookId);
  }

  /** The operations for an initiative, or for all of them if no Playbook is given. */
  operations(playbookId?: string): readonly OwnedOperation[] {
    const owned = [
      ...Array.from(this.#operations).flatMap(([owner, list]) =>
        list.map((o) => ownedBy(owner, o)),
      ),
      ...this.list()
        .filter(
          ({ manifest }) =>
            playbookId === undefined ||
            manifest.id === playbookId ||
            manifest.extendsPlaybookId === playbookId,
        )
        .flatMap((b) =>
          (b.operations ?? []).map((o) => ownedBy(b.manifest.id, o)),
        ),
    ];
    // Two Playbooks can share an operation. Then it belongs to the first one.
    return owned.filter(
      ({ name }, i) => owned.findIndex((o) => o.name === name) === i,
    );
  }

  /** The roles for an initiative: those of Core, its Playbook, and the extensions of it. */
  roles(playbookId: string): RoleCatalog {
    return roleCatalogOf(this.list(), playbookId);
  }

  /** The roles of every Playbook. */
  allRoles(): RoleCatalog["roles"] {
    return this.list().flatMap((b) => this.roles(b.manifest.id).roles);
  }

  /** The validators for an initiative: those of its Playbook, and of the extensions of it. */
  validators(playbookId: string): readonly OwnedValidator[] {
    return validatorsOf(this.list(), playbookId);
  }

  /** Throws if the roles of a Playbook do not fit the ones that it is used with. */
  #assertRolesFit(bundle: PlaybookBundle): void {
    const { id, extendsPlaybookId } = bundle.manifest;
    const others = this.list().filter((b) => b.manifest.id !== id);
    roleCatalogOf([...others, bundle], extendsPlaybookId ?? id);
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
    const mine = new Set(operations.map((op) => op.name));
    const tools = new Set(
      this.operations()
        .filter((op) => !mine.has(op.name))
        .map(operationToolName),
    );
    for (const operation of operations) {
      const { name } = operation;
      const problem = operationNameProblem(name);
      if (problem) throw new Error(problem);
      // Two Playbooks can share an operation, but a name always means the same one.
      const other = taken.get(name);
      if (other && other !== operation) {
        throw new Error(`There is already an operation named "${name}".`);
      }
      const own = ownedBy(bundleId ?? owner ?? CORE, operation);
      const toolProblem = toolNameProblem(own, tools);
      if (toolProblem) throw new Error(toolProblem);
      tools.add(operationToolName(own));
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
