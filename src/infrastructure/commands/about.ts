/** What `--skill` and `--version` print. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { allOperationsOf } from "../../application/contributors.ts";
import { PlaybookRegistry } from "../../application/playbook-registry.ts";
import type { Operation, PlaybookBundle } from "../../model/index.ts";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";
import {
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
} from "../adapters/extensions/workspace-extensions.ts";
import { resolveWorkspaceDir } from "../shared/command-line.ts";

const PACKAGE_ROOT = dirname(
  dirname(dirname(dirname(fileURLToPath(import.meta.url)))),
);

/** Prints the instructions for agents. With a workspace, they include what its extensions add. */
export async function printSkill(
  playbooks: readonly PlaybookBundle[],
  workspaceFlag: string | undefined,
): Promise<void> {
  const registry = new PlaybookRegistry(playbooks);
  if (workspaceFlag !== undefined) {
    registerExtensionPlaybooks(
      {
        registerPlaybookBundle: (bundle) => registry.register(bundle),
        registerOperations: (owner, operations) =>
          registry.registerOperations(owner, operations),
      },
      await loadWorkspaceExtensions(resolveWorkspaceDir(workspaceFlag)),
    );
  }
  const embedded = getEmbeddedAssets();
  let baseContent = "";
  if (embedded) {
    baseContent = embedded.skillMd;
  } else {
    const skillFile = Bun.file(join(PACKAGE_ROOT, "SKILL.md"));
    if (!(await skillFile.exists())) {
      throw new Error("Embedded SKILL.md not found in Atelier installation.");
    }
    baseContent = await skillFile.text();
  }
  const fragments = [
    formatOperations(registry),
    ...registry.list().map((b) => b.manifest.skillFragment?.trim()),
  ].filter((f): f is string => Boolean(f));
  const full =
    fragments.length > 0
      ? `${baseContent.trimEnd()}\n\n${fragments.join("\n\n")}\n`
      : baseContent.endsWith("\n")
        ? baseContent
        : `${baseContent}\n`;
  process.stdout.write(full);
}

function formatOperations(registry: PlaybookRegistry): string {
  const table = (operations: readonly Operation[]) => [
    "",
    "| Operation | What it does |",
    "| --- | --- |",
    ...operations.map((op) => `| \`${op.name}\` | ${op.description} |`),
  ];
  return [
    "## Operations",
    "",
    "An operation does in one call what otherwise takes several. If it reports a conflict, it changed nothing. Read what the conflict is about, correct the input, and run it again.",
    "",
    "Those of Core work in every initiative. Show the input and the result with `atelier operation describe <name>`, and run one with `atelier operation run <name> --json <path-or-json>`.",
    ...table(registry.coreOperations()),
    ...registry.contributors().flatMap((contributor) => {
      const { id, name, playbookId } = contributor;
      const operations = allOperationsOf(contributor);
      if (operations.length === 0) return [];
      return [
        "",
        `Those of ${name} ${playbookId ? `work in initiatives with the Playbook \`${playbookId}\`` : "work in every initiative"}. Show the input and the result with \`atelier ${id} <operation> --help\`, and run one with \`atelier ${id} <operation> --json <path-or-json>\`.`,
        ...table(operations),
      ];
    }),
  ].join("\n");
}

export async function printVersion(): Promise<void> {
  const embedded = getEmbeddedAssets();
  if (embedded) {
    console.log(`${embedded.name} ${embedded.version}`);
    return;
  }
  const pkg = (await Bun.file(join(PACKAGE_ROOT, "package.json")).json()) as {
    name?: string;
    version?: string;
  };
  console.log(`${pkg.name ?? "software-atelier"} ${pkg.version ?? "0.0.0"}`);
}
