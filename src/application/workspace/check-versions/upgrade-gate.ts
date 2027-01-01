/**
 * Compares the versions of the stored data with those that this program works with. If the data is
 * older, a coding agent converts it with the prompt from here. No code converts anything.
 */
import {
  type DataUpgrade,
  findLocalName,
  type Playbook,
  timeInLocalName,
} from "../../../model/index.ts";
import { CORE_DATA_VERSION, CORE_UPGRADES } from "./core-upgrades.ts";

/** Data without a version is from before versions existed. */
export const OLDEST_DATA_VERSION = 1;

/** Versions of the data in `.atelier/.local/` that belongs to one initiative. */
export interface LocalInitiativeVersions {
  readonly coreDataVersion: number;
  readonly playbookDataVersion: number;
}

/** What `.atelier/.local/versions.json` contains. */
export interface LocalVersions {
  readonly coreDataVersion: number;
  /** By local name. Also has initiatives that are not on the current branch. */
  readonly initiatives: Readonly<Record<string, LocalInitiativeVersions>>;
}

export interface StoredInitiativeVersion {
  readonly id: string;
  /** What its data on this machine is called. */
  readonly localName: string;
  readonly title: string;
  /** Its file in the workspace folder, where the version of the Playbook is. */
  readonly file: string;
  /** Whether that file still has its name from before version 4 of the data. */
  readonly hasOldFile?: boolean;
  readonly playbookId: string;
  /** Missing if it was saved before versions existed. */
  readonly playbookDataVersion?: number;
  /** Whether `.atelier/.local/` has anything about it. Only known if it has no version there. */
  readonly hasLocalData: boolean;
}

/** What a workspace says about its data. */
export interface StoredVersions {
  readonly dir: string;
  /** Missing if there is no version in Git. */
  readonly coreDataVersion?: number;
  /** Whether Git has nothing yet that could be old. */
  readonly isNew: boolean;
  readonly initiatives: readonly StoredInitiativeVersion[];
  readonly local: {
    readonly versions?: LocalVersions;
    readonly isNew: boolean;
    /** Everything that `.atelier/.local/` has data about, by local name or by an old id. */
    readonly names?: readonly string[];
  };
}

export type GatePlaybook = Pick<
  Playbook,
  "id" | "name" | "dataVersion" | "upgrades" | "earlierIds"
>;

interface Step {
  readonly from: number;
  readonly to: number;
}

/** The workspace does not fit this program. Nothing was read or changed. */
export class WorkspaceVersionError extends Error {
  /** For a coding agent. Missing if the workspace is newer, because no agent can help then. */
  readonly prompt: string | undefined;
  readonly headline: string;

  constructor(headline: string, prompt?: string) {
    super(prompt ? `${headline}\n\n${LINE}\n${prompt}\n${LINE}` : headline);
    this.name = "WorkspaceVersionError";
    this.headline = headline;
    this.prompt = prompt;
  }
}

const LINE = "─".repeat(72);

const NEWER =
  "This workspace was saved by a newer version of Atelier. Update Atelier and try again. Nothing was changed.";
const OLDER =
  "This workspace was saved by an older version of Atelier, so its data has to be upgraded first. Nothing was changed. Give the text below to your coding agent. It has all instructions.";

const dataVersionOf = (playbook: GatePlaybook): number =>
  playbook.dataVersion ?? OLDEST_DATA_VERSION;

function findGatePlaybook(
  id: string,
  playbooks: readonly GatePlaybook[],
): GatePlaybook | undefined {
  return (
    playbooks.find((p) => p.id === id) ??
    playbooks.find((p) => p.earlierIds?.includes(id))
  );
}

/** From this version on, the data on this machine has local names. Before, it had the id. */
const LOCAL_NAMES_VERSION = 4;

/** The versions that this initiative has on this machine. */
function localVersionsOf(
  initiative: StoredInitiativeVersion,
  { initiatives, local }: StoredVersions,
  playbooks: readonly GatePlaybook[],
): LocalInitiativeVersions {
  const { id, localName, playbookId, playbookDataVersion } = initiative;
  const versions = local.versions?.initiatives ?? {};
  const name = findLocalName(localName, Object.keys(versions)) ?? id;
  const stored = versions[name];
  if (stored) return stored;
  const oldest = {
    coreDataVersion: OLDEST_DATA_VERSION,
    playbookDataVersion: OLDEST_DATA_VERSION,
  };
  if (initiative.hasLocalData) return oldest;
  // Its data can still have an id from before the upgrade, which nobody can tell from here.
  const hasOldNames =
    (local.versions?.coreDataVersion ?? OLDEST_DATA_VERSION) <
    LOCAL_NAMES_VERSION;
  const unknown = (local.names ?? Object.keys(versions)).filter(
    (n) =>
      n !== "" &&
      timeInLocalName(n) === null &&
      !initiatives.some((i) => i.id === n),
  );
  if (hasOldNames && unknown.length > 0) {
    const found = unknown.map((n) => versions[n] ?? oldest);
    return {
      coreDataVersion: Math.min(...found.map((v) => v.coreDataVersion)),
      playbookDataVersion: Math.min(...found.map((v) => v.playbookDataVersion)),
    };
  }
  const playbook = findGatePlaybook(playbookId, playbooks);
  return {
    coreDataVersion: CORE_DATA_VERSION,
    // Without the Playbook, the version in Git is what new data here will have.
    playbookDataVersion: playbook
      ? dataVersionOf(playbook)
      : (playbookDataVersion ?? OLDEST_DATA_VERSION),
  };
}

/** The entries of all initiatives that are not here now. */
const versionsOfOthers = ({ local, initiatives }: StoredVersions) =>
  Object.entries(local.versions?.initiatives ?? {}).filter(
    ([name]) =>
      !initiatives.some(
        (i) => i.id === name || findLocalName(i.localName, [name]),
      ),
  );

/** The content of the version file on this machine with everything that has no version yet. */
export function completeLocalVersions(
  stored: StoredVersions,
  playbooks: readonly GatePlaybook[],
): LocalVersions {
  return {
    coreDataVersion:
      stored.local.versions?.coreDataVersion ?? CORE_DATA_VERSION,
    initiatives: Object.fromEntries([
      ...versionsOfOthers(stored),
      ...stored.initiatives.map(
        (i) => [i.localName, localVersionsOf(i, stored, playbooks)] as const,
      ),
    ]),
  };
}

/** The version of the shared data in Git. A branch can bring back an older initiative. */
function versionInGit(stored: StoredVersions): number {
  const { coreDataVersion, isNew, initiatives } = stored;
  const version =
    coreDataVersion ?? (isNew ? CORE_DATA_VERSION : OLDEST_DATA_VERSION);
  // Next to newer data, an older initiative cannot be upgraded by this program.
  if (version > CORE_DATA_VERSION) return version;
  return Math.min(
    version,
    ...initiatives.flatMap((i) => {
      if (!i.hasOldFile) return [];
      return i.playbookDataVersion === undefined
        ? [OLDEST_DATA_VERSION]
        : [LOCAL_NAMES_VERSION - 1];
    }),
  );
}

/** Throws if the workspace is older or newer than what this program works with. */
export function assertCurrentVersions(
  stored: StoredVersions,
  playbooks: readonly GatePlaybook[],
): void {
  const git: Step = {
    from: versionInGit(stored),
    to: CORE_DATA_VERSION,
  };
  const shared: Step = {
    from:
      stored.local.versions?.coreDataVersion ??
      (stored.local.isNew ? CORE_DATA_VERSION : OLDEST_DATA_VERSION),
    to: CORE_DATA_VERSION,
  };
  const initiatives = stored.initiatives.map((initiative) => {
    const playbook = findGatePlaybook(initiative.playbookId, playbooks);
    const local = localVersionsOf(initiative, stored, playbooks);
    const from = initiative.playbookDataVersion ?? OLDEST_DATA_VERSION;
    // Without the Playbook, nobody knows its version, so only the data of Core is compared.
    const to = playbook ? dataVersionOf(playbook) : undefined;
    return {
      ...initiative,
      playbook,
      git: { from, to: to ?? from },
      localCore: { from: local.coreDataVersion, to: CORE_DATA_VERSION },
      localPlaybook: {
        from: local.playbookDataVersion,
        to: to ?? local.playbookDataVersion,
      },
    };
  });
  const all = [
    git,
    shared,
    ...initiatives.flatMap((i) => [i.git, i.localCore, i.localPlaybook]),
  ];
  if (all.some((s) => s.from > s.to)) throw new WorkspaceVersionError(NEWER);
  if (!all.some(isOld)) return;
  throw new WorkspaceVersionError(
    OLDER,
    promptFor({ stored, git, shared, initiatives }),
  );
}

const isOld = ({ from, to }: Step): boolean => from < to;

/** The oldest version of several, so that one text covers all of them. */
const oldest = (steps: readonly Step[]): Step | null => {
  const old = steps.filter(isOld);
  const [first] = old;
  return first
    ? { from: Math.min(...old.map((s) => s.from)), to: first.to }
    : null;
};

type InitiativeSteps = StoredInitiativeVersion & {
  readonly playbook: GatePlaybook | undefined;
  readonly git: Step;
  readonly localCore: Step;
  readonly localPlaybook: Step;
};

interface PromptInput {
  readonly stored: StoredVersions;
  readonly git: Step;
  readonly shared: Step;
  readonly initiatives: readonly InitiativeSteps[];
}

const json = (value: unknown): string =>
  `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;

const named = (list: readonly StoredInitiativeVersion[]): string =>
  list.map((i) => `"${i.title}" (\`${i.id}\`)`).join(", ");

/** For the end, when an initiative can have a new id that only the agent knows. */
const namedAfter = (list: readonly StoredInitiativeVersion[]): string =>
  list
    .map((i) => (i.hasOldFile ? `"${i.title}" (its new id)` : named([i])))
    .join(", ");

/** A Playbook can get another id in the upgrade of its own data, which comes after that of Core. */
const playbookIdsAfter = (
  initiatives: readonly (StoredInitiativeVersion & {
    readonly playbook: GatePlaybook | undefined;
  })[],
): string =>
  `If a change needs the id of the Playbook of an initiative, use the one that it has after the whole upgrade: ${initiatives
    .map((i) => `\`${i.playbook?.id ?? i.playbookId}\` for ${named([i])}`)
    .join(
      ", ",
    )}. Do not change \`playbookId\` itself before a section below says so.`;

/** The instructions for older versions are from before local names existed. */
const LOCAL_NAMES_NOTE =
  "In the paths and values below, the id of an initiative means the local name that its data has now, such as `payment-api-20261219T185606388Z`, and the field `initiativeId` can be called `initiative`.";

type Part = "git" | "local" | "localInitiative";

/** The instructions of all versions after the stored one, in their order. */
function changesIn(
  upgrades: readonly (DataUpgrade & { readonly localInitiative?: string })[],
  step: Step | null,
  part: Part,
): readonly string[] {
  if (!step) return [];
  return [...upgrades]
    .sort((a, b) => a.to - b.to)
    .filter((u) => u.to > step.from && u.to <= step.to)
    .flatMap((u) => (u[part] ? [`Version ${u.to}:\n\n${u[part].trim()}`] : []));
}

function promptFor(input: PromptInput): string {
  const { stored, git, shared, initiatives } = input;
  const { dir } = stored;
  const oldInGit = isOld(git) || initiatives.some((i) => isOld(i.git));
  const oldLocally = initiatives.filter(
    (i) => isOld(i.localCore) || isOld(i.localPlaybook),
  );
  const hasOldLocalData = isOld(shared) || oldLocally.length > 0;
  /** Those whose drift the program calculates in another way than the one before. */
  const known = Object.keys(stored.local.versions?.initiatives ?? {});
  const drifting = oldLocally.filter(
    (i) => i.hasLocalData || findLocalName(i.localName, known) !== undefined,
  );
  const missing = initiatives.filter((i) => !i.playbook);

  const sections: string[] = [
    [
      `Upgrade the data of the Atelier workspace in \`${dir}\`.`,
      "",
      "All paths below are in this folder. Follow the sections in their order, because later changes expect the earlier ones. `atelier` stands for the command that showed this text, so run it the same way.",
      "",
      `- Git: ${oldInGit ? "the data is old." : "the data is current. Do not change it. Only the data of this machine in `.local/` is old, for example because the workspace was upgraded on another machine."}`,
      `- This machine: ${
        !hasOldLocalData
          ? "the data in `.local/` is current. Do not change it."
          : isOld(shared)
            ? "the data in `.local/` is old."
            : `in \`.local/\`, only the data of ${named(oldLocally)} is old. Leave the rest as it is.`
      }`,
      "- A change only applies if the old form is there. If something has the new form or the new name already, leave it as it is. Files and folders that do not exist need no change.",
      "- Change nothing else. Keep fields with times, such as `updatedAt`, and the way in which a file is formatted.",
      "- If anything is unclear or does not match what you find, stop and ask the user.",
    ].join("\n"),
    prepare(input, { oldInGit, drifting }),
  ];

  const coreGit = changesIn(CORE_UPGRADES, git, "git");
  const coreLocal = changesIn(CORE_UPGRADES, shared, "local");
  const coreInitiative = changesIn(
    CORE_UPGRADES,
    oldest(initiatives.map((i) => i.localCore)),
    "localInitiative",
  );
  if (coreGit.length > 0) {
    sections.push(
      `## Core: data in Git\n\nThis applies to all initiatives in \`initiatives/\`. ${playbookIdsAfter(initiatives)}\n\n${coreGit.join("\n\n")}`,
    );
  }
  if (coreLocal.length > 0) {
    sections.push(
      `## Core: shared data on this machine\n\nThis applies to the content of all initiatives, also of those that are not in \`initiatives/\` because they are on another branch.\n\n${coreLocal.join("\n\n")}`,
    );
  }
  if (coreInitiative.length > 0) {
    const old = initiatives.filter((i) => isOld(i.localCore));
    sections.push(
      `## Core: data of single initiatives on this machine\n\nThis only applies to ${named(old)}. Leave the data of all others as it is, because they get their upgrade when they are here again. ${LOCAL_NAMES_NOTE}\n\n${coreInitiative.join("\n\n")}`,
    );
  }

  for (const playbook of new Set(initiatives.map((i) => i.playbook))) {
    if (!playbook) continue;
    const own = initiatives.filter((i) => i.playbook === playbook);
    for (const [part, key, where] of [
      ["git", "git", "data in Git"],
      ["local", "localPlaybook", "data on this machine"],
    ] as const) {
      const old = own.filter((i) => isOld(i[key]));
      const changes = changesIn(
        playbook.upgrades ?? [],
        oldest(old.map((i) => i[key])),
        part,
      );
      if (changes.length === 0) continue;
      sections.push(
        `## Playbook "${playbook.name}": ${where}\n\nThis only applies to ${named(old)}.${part === "local" ? ` ${LOCAL_NAMES_NOTE}` : ""}\n\n${changes.join("\n\n")}`,
      );
    }
  }

  const extensions = isOld(git)
    ? CORE_UPGRADES.filter((u) => u.to > git.from && u.extensions).map(
        (u) => `Version ${u.to}:\n\n${u.extensions?.trim()}`,
      )
    : [];
  if (extensions.length > 0) {
    sections.push(
      `## Extensions\n\nThis applies to the code in \`extensions/\`, if there is any.\n\n${extensions.join("\n\n")}`,
    );
  }
  if (missing.length > 0) {
    sections.push(
      `## Playbooks that were not loaded\n\nThe Playbook of ${named(missing)} was not loaded (${[...new Set(missing.map((i) => `\`${i.playbookId}\``))].join(", ")}), so its instructions are missing here. Only the Atelier server loads extensions, and not a command. It cannot load one that still uses old names, so change the extension as described above. When you start the server afterwards, it shows what is left for this Playbook.`,
    );
  }
  sections.push(finish(input, { oldInGit, hasOldLocalData, drifting }));
  return sections.join("\n\n");
}

function prepare(
  { stored, git }: PromptInput,
  {
    oldInGit,
    drifting,
  }: {
    readonly oldInGit: boolean;
    readonly drifting: readonly InitiativeSteps[];
  },
): string {
  const { dir } = stored;
  const steps = [
    `If you run in a sandbox, or if a rule forbids you to write in \`${dir}\`, ask the user to allow it until the upgrade is done.`,
    "Stop everything that uses this workspace: the Atelier server, the controllers, and the listeners. An older version that still runs does not notice the upgrade and can damage the data. If you did not start a program yourself, ask the user to stop it.",
    `Copy the whole folder \`${dir}\`, with \`.local/\`, to a folder outside of this project. Keep the copy until the user says that everything is right.`,
  ];
  if (drifting.length > 0) {
    steps.push(
      "Find out which version of Atelier ran here last. If you are not sure, ask the user. It can be newer than the last release, for example a commit in a clone of its repository.",
    );
  }
  if (oldInGit && stored.coreDataVersion === undefined) {
    steps.push(
      `If that version is older than 0.2.0, open the workspace once with 0.2.0, for example with \`bunx software-atelier@0.2.0 drift --workspace ${dir}\`. It converts the folders to the form that the changes below expect. Then make the copy again.`,
    );
  }
  if (drifting.length > 0) {
    steps.push(
      [
        "List what is drifted now, because a new version can calculate drift in another way, and everything can look drifted after the upgrade. Use the version that ran here last, and only work on a copy, never in this folder:",
        oldInGit
          ? "make a second copy like the first one,"
          : "take the commit of the project from before the upgrade in a separate folder, for example with `git worktree add`, and put a copy of the `.local/` of this machine into its workspace folder,",
        listDrift(stored.coreDataVersion, named(drifting)),
        "If the version is a commit, run `bun src/bin.ts drift` with the same options in a clone of the repository at that commit. Write down the ids. A very long list is a sign of the wrong version.",
      ].join(" "),
    );
  }
  if (oldInGit && stored.coreDataVersion === undefined) {
    steps.push(
      `Create the file \`workspace.json\` with the version that the data has now. From then on, version 0.2.0 cannot open the workspace by accident:\n\n${json({ coreDataVersion: git.from })}`,
    );
  }
  return `## Before you change anything\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
}

/** The first version of the data whose program has a login. */
const LOGIN_VERSION = 10;

/** The first version of the data whose program lists drift without a server. */
const LISTS_DRIFT_ITSELF = 9;

function listDrift(version: number | undefined, initiatives: string): string {
  const drift = "bunx software-atelier@<version> drift";
  return (version ?? 0) >= LISTS_DRIFT_ITSELF
    ? `and run \`${drift} --without-server --initiative <id> --workspace <copy>\` there for ${initiatives}. It needs no server and no login. In version 0.5.0 and older, the option is called \`--without-web-app\`.`
    : `and run \`${drift} --initiative <id> --workspace <copy>\` there for ${initiatives}. If it says that it cannot connect, run \`bunx software-atelier@<version> serve --workspace <copy>\` in the background with the same version, and stop it afterwards.`;
}

function finish(
  { stored, shared, initiatives }: PromptInput,
  {
    oldInGit,
    hasOldLocalData,
    drifting,
  }: {
    readonly oldInGit: boolean;
    readonly hasOldLocalData: boolean;
    readonly drifting: readonly InitiativeSteps[];
  },
): string {
  const steps: string[] = [];
  if (oldInGit) {
    const old = initiatives.filter((i) => isOld(i.git));
    if (old.length > 0) {
      steps.push(
        `Set \`playbookDataVersion\` in these files:\n${old
          .map(
            (i) =>
              `   - ${i.hasOldFile ? `\`initiatives/<new id>/initiative.json\` of "${i.title}"` : `\`${i.file}\``}: \`${i.git.to}\``,
          )
          .join("\n")}`,
      );
    }
    steps.push(
      `Write this into \`workspace.json\`:\n\n${json({ coreDataVersion: CORE_DATA_VERSION })}`,
    );
  }
  if (hasOldLocalData) {
    const others = versionsOfOthers(stored);
    const after: LocalVersions = {
      coreDataVersion: CORE_DATA_VERSION,
      initiatives: Object.fromEntries([
        ...others,
        ...initiatives.map((i) => [
          i.localName,
          {
            coreDataVersion: CORE_DATA_VERSION,
            playbookDataVersion: i.localPlaybook.to,
          },
        ]),
      ]),
    };
    const oldNames = [
      ...(initiatives.some((i) => i.hasOldFile)
        ? [
            "Use the new id of each initiative in the names, instead of the old one.",
          ]
        : []),
      ...(others.some(([name]) => timeInLocalName(name) === null)
        ? [
            "Some names have no time at the end. They are old ids of initiatives that are not in `initiatives/`. Replace each of them with the local name that you gave its data, and keep its versions. If another name has the same time already, remove the old one.",
          ]
        : []),
    ];
    steps.push(
      `Write this into \`.local/versions.json\`. ${oldNames.length > 0 ? `${oldNames.join(" ")} ` : ""}If initiatives of other branches have data in \`.local/\` but are not in this list, do not add them, because their data is still old:\n\n${json(after)}`,
    );
  }
  if (initiatives.some((i) => i.hasOldFile)) {
    steps.push(
      "From here on, use the new id of each initiative wherever a command needs one.",
    );
  }
  steps.push(
    `The commands below need the Atelier server. Ask the user whether you may start it. If they allow it, run \`atelier serve --workspace ${stored.dir}\` in the background, and stop it when you are done. The first time, it opens the browser of the user with a link that signs them in.`,
    "If the server says that an extension waits, ask the user to look at it in the browser and allow it. The commands cannot use it before.",
    `Get a key with \`atelier auth request --workspace ${stored.dir}\`. It prints a code and waits. Show the code to the user, who types it in the browser.`,
  );
  steps.push(
    `Run \`atelier validate --strict --workspace ${stored.dir}\`. ${stored.initiatives.length > 1 ? "It checks the open initiative, so run it once more for each other one, with `--initiative <id>`. " : ""}If it shows a text like this one again, follow it for what is left. If it shows other problems, such as a diagram that does not exist, they can be from before the upgrade. Compare them with the copy, correct only what the upgrade broke, and tell the user about the rest.`,
  );
  if (drifting.length > 0) {
    steps.push(
      `Run \`atelier drift --initiative <id> --workspace ${stored.dir}\` for ${namedAfter(drifting)}. Everything that was not on your list from before the upgrade only looks drifted because of the upgrade. Mark that with \`atelier reconcile --initiative <id> --id <ids> --workspace ${stored.dir}\`. Never reconcile what was on your list, also if it has more reasons now. Somebody still has to check it. The command refuses or leaves out some records. Leave those drifted, and tell the user which ones.`,
    );
  }
  if (shared.from < LOGIN_VERSION) {
    steps.push(
      'Tell the user what is new with the login: each controller and each agent of their own asks for a key once, with a code that they type in the browser. An admin answers once more whether to trust the skills and MCP servers of the project. A role of an extension that names no permission sets starts with "Edit".',
    );
  }
  steps.push(
    "Tell the user what you changed, where the copy is, and that they can start the Atelier server, the controllers, and the listeners again. If they allowed you to write in the workspace folder only for this, remind them to forbid it again. Do not commit anything unless the user or the instructions of the project say so.",
  );
  return `## At the end\n\nThe versions come last, so that Atelier does not open data that is only half upgraded.\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`;
}
