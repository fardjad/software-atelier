/** What Pi has in place of the shell and the disk of a machine, as far as the test plays them. */
import { basename, join } from "node:path";
import {
  type BashOperations,
  createBashToolDefinition,
  createEditToolDefinition,
  createReadToolDefinition,
  createSyntheticSourceInfo,
  createWriteToolDefinition,
  type ExtensionAPI,
  type ExtensionFactory,
  type LoadSkillsResult,
  parseFrontmatter,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { DISK } from "../../src/infrastructure/adapters/persistence/disk.ts";
import type { InstanceHost } from "../../src/infrastructure/controller/instance/run-instance.ts";
import { testDisk } from "./memory-disk.ts";

/** Pi fails for a path that is not there, and then tries how else it could be spelled. */
const files = {
  access: async (path: string) => void (await testDisk.realPath(path)),
  readFile: async (path: string) => Buffer.from(await testDisk.readBytes(path)),
  writeFile: (path: string, content: string) => testDisk.write(path, content),
  mkdir: (path: string) => testDisk.makeFolder(path),
};

/** The skills in a folder. `test/real/agent-skills.real.ts` shows that Pi finds the same. */
export function skillsIn(folder: string): LoadSkillsResult {
  const found: LoadSkillsResult = { skills: [], diagnostics: [] };
  for (const name of testDisk.isFolder(folder)
    ? testDisk.listNow(folder)
    : []) {
    const baseDir = join(folder, name);
    const path = join(baseDir, "SKILL.md");
    const { description } = parseFrontmatter<{ description?: string }>(
      testDisk.readNow(path),
    ).frontmatter;
    if (!description) {
      const message = "description is required";
      found.diagnostics.push({ type: "warning", message, path });
      continue;
    }
    found.skills.push({
      name,
      description,
      filePath: path,
      baseDir,
      sourceInfo: createSyntheticSourceInfo(path, { source: "test" }),
      disableModelInvocation: false,
    });
  }
  return found;
}

export const playedPi = (options: {
  /** Where the agent works. */
  readonly cwd: string;
  readonly shell: BashOperations;
  readonly skillFolders: readonly string[];
  /** What the code in an extension file does, by the name of the file. */
  readonly extensions: Readonly<Record<string, ExtensionFactory>>;
}): NonNullable<InstanceHost["pi"]> => {
  const { cwd, shell, skillFolders, extensions } = options;
  const addShell = (pi: ExtensionAPI) =>
    pi.registerTool(createBashToolDefinition(cwd, { operations: shell }));
  // On a real disk, Pi does the rest itself.
  if (testDisk === DISK) return { tools: addShell };
  return {
    sessions: SessionManager.inMemory(cwd),
    tools: (pi) => {
      addShell(pi);
      pi.registerTool(createReadToolDefinition(cwd, { operations: files }));
      pi.registerTool(createEditToolDefinition(cwd, { operations: files }));
      pi.registerTool(createWriteToolDefinition(cwd, { operations: files }));
    },
    extensions: (paths) =>
      paths.map((name) => ({
        name,
        factory: (pi) => {
          const run = extensions[basename(name)];
          if (!run) throw new Error(`The test does not play ${name}`);
          return run(pi);
        },
      })),
    skills: () => {
      const found = skillFolders.map(skillsIn);
      return {
        skills: found.flatMap((f) => f.skills),
        diagnostics: found.flatMap((f) => f.diagnostics),
      };
    },
  };
};
