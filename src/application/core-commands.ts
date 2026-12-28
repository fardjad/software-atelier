/**
 * The commands of Core with their actions. The CLI and its help have to know all of them. A
 * Playbook or an extension becomes a command itself, so its id cannot be one of these names.
 */
export const CORE_COMMANDS = {
  serve: [],
  init: [],
  listen: [],
  finish: [],
  controller: [],
  outline: [],
  search: [],
  validate: [],
  drift: [],
  reconcile: [],
  export: [],
  initiative: ["list", "get", "create", "open", "update"],
  page: ["list", "get", "upsert", "patch", "delete", "scaffold"],
  artifact: ["get"],
  iteration: ["list", "close"],
  impact: ["get", "save"],
  signal: ["finish", "renew", "release"],
  result: ["list", "get"],
  role: ["list", "tools", "set-tools"],
  agent: ["list"],
  playbook: ["list"],
  operation: ["list", "describe", "run"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

const ACTIONS: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries(CORE_COMMANDS),
);

/** What the command of every Playbook and extension has besides its operations. */
export const CONTRIBUTOR_COMMANDS = {
  record: ["list", "get", "upsert", "delete"],
  template: ["list"],
  phase: ["list"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/** Routes that Core creates below the one of a Playbook or an extension. */
export const CONTRIBUTOR_ROUTES = [
  "records",
  "operations",
  "templates",
  "phases",
] as const;

export const isCoreCommand = (name: string): boolean => ACTIONS.has(name);

export const actionsOf = (command: string): readonly string[] =>
  ACTIONS.get(command) ?? [];

const VALID_ID = /^[a-z0-9][a-z0-9-]*$/;

/** What is wrong with the id of a Playbook or an extension, or null. */
export function contributorIdProblem(id: string): string | null {
  if (!VALID_ID.test(id)) {
    return `"${id}" cannot be the id of a Playbook or an extension. Use lowercase letters, digits, and hyphens.`;
  }
  return isCoreCommand(id)
    ? `"${id}" cannot be the id of a Playbook or an extension, because \`atelier ${id}\` is a command of Atelier. Choose another id.`
    : null;
}

/** What is wrong with the name of an operation, or null. */
export function operationNameProblem(name: string): string | null {
  if (!VALID_ID.test(name)) {
    return `"${name}" cannot be the name of an operation. Use lowercase letters, digits, and hyphens.`;
  }
  return Object.hasOwn(CONTRIBUTOR_COMMANDS, name)
    ? `An operation cannot be called "${name}", because the command of every Playbook and extension already has \`${name}\`. Choose another name.`
    : null;
}
