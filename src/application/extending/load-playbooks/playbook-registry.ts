import {
  type AccessContribution,
  type AccessSource,
  accessOf,
  type CollectionSpec,
  collectionsOf,
  findPermission,
  type Operation,
  type OwnedOperation,
  type OwnedValidator,
  type PermissionCatalog,
  type PermissionName,
  type PlaybookBundle,
  permissionCatalogOf,
  type RoleCatalog,
  roleCatalogOf,
  SEND_WORK,
  validatorsOf,
} from "../../../model/index.ts";
import { applyChangeSet } from "../../workspace/index.ts";
import { type Contributor, contributorOf } from "../contributors.ts";
import {
  contributorIdProblem,
  helperToolProblem,
  operationNameProblem,
  operationToolName,
  toolNameProblem,
} from "../core-commands.ts";

const CORE = "";

const ownedBy = (owner: string, operation: Operation): OwnedOperation =>
  owner === CORE ? operation : { ...operation, playbook: owner };

function permissionIn(
  catalog: PermissionCatalog,
  name: PermissionName,
  source: AccessSource,
): PermissionName {
  const found = findPermission(catalog, name, source);
  if (found) return found.name;
  throw new Error(
    `There is no permission "${name}". Use one of Core, or one from \`access\` of "${source.id || "Core"}".`,
  );
}

/**
 * Core PlaybookRegistry: treats the Embedded Playbook and external/project Extensions
 * identically through `registerPlaybookBundle()`. Core itself never imports any concrete Playbook.
 */
export class PlaybookRegistry {
  readonly #bundles = new Map<string, PlaybookBundle>();
  readonly #operations = new Map<string, readonly Operation[]>();
  readonly #access = new Map<string, AccessContribution>();
  /** What comes with Atelier. Everything else is from an extension. */
  readonly #shipped: ReadonlySet<string>;

  constructor(initialBundles: readonly PlaybookBundle[] = []) {
    this.#shipped = new Set(initialBundles.map(({ manifest }) => manifest.id));
    this.registerOperations(CORE, [applyChangeSet]);
    for (const bundle of initialBundles) {
      this.register(bundle);
    }
  }

  /** Whether a role, which has the id of its Playbook or extension in front, is from outside. */
  isFromExtension(roleId: string): boolean {
    const [owner = ""] = roleId.split(".");
    return owner !== roleId && !this.#shipped.has(owner);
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
    this.#checkPermissions(
      bundle.operations ?? [],
      this.#permissionsWith(bundle),
      accessOf(bundle),
    );
    this.#bundles.set(id, bundle);
  }

  /** Registers operations that work with every Playbook. The owner is the id of an extension. */
  registerOperations(owner: string, operations: readonly Operation[]): void {
    const problem = owner === CORE ? null : contributorIdProblem(owner);
    if (problem) throw new Error(problem);
    this.#assertNewOperations(operations, null, owner);
    this.#checkPermissions(operations, this.permissions(), { id: owner });
    this.#operations.set(owner, operations);
  }

  /** Registers the permissions of an extension that has no Playbook of its own. */
  registerAccess(owner: string, access: AccessContribution): void {
    const problem = contributorIdProblem(owner);
    if (problem) throw new Error(problem);
    if (this.#bundles.get(owner)?.access) {
      throw new Error(
        `"${owner}" has \`access\` in its Playbook and next to it. Keep one of them.`,
      );
    }
    permissionCatalogOf([...this.#accessOfAll(owner), { id: owner, access }]);
    this.#access.set(owner, access);
  }

  /** The permissions and sets of Core and of everything that is registered. */
  permissions(): PermissionCatalog {
    return permissionCatalogOf(this.#accessOfAll());
  }

  /**
   * The whole name of a permission that the code of a Playbook or an extension names. It throws
   * for one that does not exist, because nobody could have that.
   */
  permissionOf(owner: string, name: PermissionName): PermissionName {
    const bundle = this.#bundles.get(owner);
    return permissionIn(
      this.permissions(),
      name,
      bundle ? accessOf(bundle) : { id: owner },
    );
  }

  /** What somebody needs to run an operation. */
  needOf({ permission = SEND_WORK, playbook }: OwnedOperation): PermissionName {
    return this.permissionOf(playbook ?? CORE, permission);
  }

  #checkPermissions(
    operations: readonly Operation[],
    catalog: PermissionCatalog,
    source: AccessSource,
  ): void {
    for (const { permission } of operations) {
      if (permission) permissionIn(catalog, permission, source);
    }
  }

  #accessOfAll(without?: string) {
    return [
      ...this.list().map(accessOf),
      ...Array.from(this.#access, ([id, access]) => ({ id, access })),
    ]
      .filter(({ id }) => id !== without)
      .map((source) => ({
        ...source,
        fromExtension: !this.#shipped.has(source.id),
      }));
  }

  /** Throws if the permissions of a Playbook do not fit the ones that it is used with. */
  #permissionsWith(bundle: PlaybookBundle): PermissionCatalog {
    return permissionCatalogOf([
      ...this.#accessOfAll(bundle.manifest.id),
      accessOf(bundle),
    ]);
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
    const { roles } = roleCatalogOf(
      [...others, bundle],
      extendsPlaybookId ?? id,
    );
    for (const role of roles) {
      const problem = helperToolProblem(role);
      if (problem) throw new Error(problem);
    }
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
