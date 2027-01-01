/** What somebody can be allowed to do, and the sets that allow several things at once. */
import { nameIn, SHORT_NAME } from "./names.ts";

export type PermissionName = string;
export type SetName = string;

export interface Permission {
  readonly name: PermissionName;
  readonly description: string;
  /** Which Playbook or extension it is from. One of Core has none. */
  readonly source?: string;
  /** Such a one counts only after an admin confirmed who gets it. */
  readonly fromExtension?: boolean;
  /** The names that it had before an update renamed or split it. */
  readonly replaces?: readonly PermissionName[];
}

export interface PermissionSet {
  readonly name: SetName;
  readonly title: string;
  readonly source?: string;
  readonly permissions: readonly PermissionName[];
}

/** All permissions and sets that a workspace has. */
export interface PermissionCatalog {
  readonly permissions: readonly Permission[];
  readonly sets: readonly PermissionSet[];
}

/** What a Playbook or an extension adds. All names are short, and Core adds the namespace. */
export interface AccessContribution {
  readonly permissions?: readonly {
    readonly name: string;
    readonly description: string;
    /** After a rename or a split, the old names. Whoever had one of them gets this one. */
    readonly replaces?: readonly string[];
  }[];
  /**
   * They can name only permissions from the same place. If an extension names a set of the
   * Playbook that it extends, its permissions are added to that set.
   */
  readonly sets?: readonly {
    readonly name: string;
    readonly title: string;
    readonly permissions: readonly string[];
  }[];
}

/** The part of `PlaybookBundle`, and of the server module of an extension, about permissions. */
export interface AccessBundle {
  readonly access?: AccessContribution;
}

/** Who may send work can also see what comes of it, unless a block list takes that away. */
export const SEND_WORK = "send-work";
export const SEE_OUTPUT = "see-output";

export const READ_AND_COMMENT = "read-and-comment";
export const EDIT = "edit";
export const DECIDE_AND_SEND_WORK = "decide-and-send-work";

export const CORE_PERMISSIONS: PermissionCatalog = {
  permissions: [
    { name: "read", description: "Read pages, records, and results" },
    { name: "comment", description: "Write comments and replies" },
    {
      name: "write",
      description:
        "Change pages, records, and initiatives, and turn skills, MCP tools, and extensions of Pi on or off for a role",
    },
    {
      name: "decide",
      description: "Accept what is proposed, and answer what agents ask",
    },
    {
      name: SEND_WORK,
      description: "Send comments and other work to agents",
    },
    {
      name: SEE_OUTPUT,
      description: "Read the consoles of agents and what they print",
    },
    { name: "take-work", description: "Listen for tasks, and finish them" },
  ],
  sets: [
    {
      name: READ_AND_COMMENT,
      title: "Read and comment",
      permissions: ["read", "comment"],
    },
    { name: EDIT, title: "Edit", permissions: ["read", "comment", "write"] },
    {
      name: DECIDE_AND_SEND_WORK,
      title: "Decide and send work",
      permissions: [
        "read",
        "comment",
        "write",
        "decide",
        SEND_WORK,
        SEE_OUTPUT,
        "take-work",
      ],
    },
  ],
};

export interface AccessSource {
  readonly id: string;
  /** The Playbook that an extension adds to. */
  readonly extendsId?: string | undefined;
  /** False for Core and for what comes with Atelier, which an update of it can change. */
  readonly fromExtension?: boolean;
}

/**
 * What code means with a name: something of its own, of the Playbook that it extends, or of
 * Core.
 */
function findNamed<T extends { readonly name: string }>(
  all: readonly T[],
  name: string,
  { id, extendsId }: AccessSource,
): T | undefined {
  const names = [
    nameIn(id, name),
    ...(extendsId ? [nameIn(extendsId, name)] : []),
    name,
  ];
  return names
    .map((n) => all.find((one) => one.name === n))
    .find((one) => one !== undefined);
}

export const findSet = (
  { sets }: PermissionCatalog,
  name: string,
  source: AccessSource,
): PermissionSet | undefined => findNamed(sets, name, source);

export const findPermission = (
  { permissions }: PermissionCatalog,
  name: string,
  source: AccessSource,
): Permission | undefined => findNamed(permissions, name, source);

/** Adds what a Playbook or an extension brings. Throws if a name does not fit, and adds nothing. */
export function extendPermissions(
  base: PermissionCatalog,
  added: AccessContribution,
  source: AccessSource,
): PermissionCatalog {
  const { id, extendsId, fromExtension } = source;
  const check = (what: string, name: string) => {
    if (!SHORT_NAME.test(name)) {
      throw new Error(
        `Invalid name "${name}" for a ${what}: must match ${SHORT_NAME}. Atelier puts "${id}." in front.`,
      );
    }
    return nameIn(id, name);
  };
  const permissions = [...base.permissions];
  for (const { name, description, replaces } of added.permissions ?? []) {
    const full = check("permission", name);
    if (permissions.some((p) => p.name === full)) {
      throw new Error(`There is already a permission "${full}".`);
    }
    permissions.push({
      name: full,
      description,
      source: id,
      ...(fromExtension ? { fromExtension } : {}),
      ...(replaces
        ? { replaces: replaces.map((old) => check("permission", old)) }
        : {}),
    });
  }

  const sets = [...base.sets];
  for (const set of added.sets ?? []) {
    const names = set.permissions.map((name) => {
      const full = check("permission", name);
      if (!permissions.some((p) => p.name === full)) {
        throw new Error(
          `The set "${set.name}" of "${id}" names the permission "${name}", which "${id}" does not have. A set can only name permissions of its own Playbook or extension.`,
        );
      }
      return full;
    });
    const full = check("permission set", set.name);
    if (sets.some((s) => s.name === full)) {
      throw new Error(`There is already a permission set "${full}".`);
    }
    const extended = extendsId
      ? sets.findIndex((s) => s.name === nameIn(extendsId, set.name))
      : -1;
    const existing = sets[extended];
    if (existing) {
      sets[extended] = {
        ...existing,
        permissions: [...existing.permissions, ...names],
      };
    } else {
      sets.push({
        name: full,
        title: set.title,
        source: id,
        permissions: names,
      });
    }
  }
  return { permissions, sets };
}
