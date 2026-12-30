import { isCoreCommand } from "../../application/extending/index.ts";
import { commandRequestSchema } from "../protocol/commands.ts";
import { skillText } from "../shared/about.ts";
import type { UseCases } from "../shared/atelier.ts";
import {
  checkCommandScope,
  parseCommand,
} from "../shared/command-arguments.ts";
import { unknownCommand } from "../shared/command-line.ts";
import { serveCommand } from "../shared/shell-quote.ts";
import { runCommand, runContributor } from "./run-command.ts";

export function commandRoute(options: {
  readonly workspaceDir: string;
  readonly useCases: UseCases;
  readonly session: string;
  readonly codeChanged: () => boolean;
  readonly extensionFailures: readonly string[];
}) {
  const { useCases, workspaceDir, extensionFailures } = options;
  return async function handleCommand(request: Request): Promise<Response> {
    let stdout = "";
    let stderr = "";
    let failed = false;
    const output = {
      log(text: string) {
        stdout += `${text}\n`;
      },
      error(text: string) {
        stderr += `${text}\n`;
      },
      fail() {
        failed = true;
      },
    };
    try {
      const { argv, session, workspace } = commandRequestSchema.parse(
        await request.json(),
      );
      if (session !== options.session) {
        throw new Error(
          "The web app changed before the command ran. No changes were saved. Run the command again.",
        );
      }
      if (options.codeChanged()) {
        throw new Error(
          `The web app's code changed. Nothing was changed. Restart it with: ${serveCommand(workspaceDir)}`,
        );
      }
      await useCases.checkVersions.checkVersions();
      for (const warning of extensionFailures) output.error(warning);
      const [command = "", ...rest] = argv;
      const registry = useCases.loadPlaybooks.registry;
      if (command === "--skill") {
        stdout = await skillText(registry);
      } else {
        const parsed = parseCommand(command, rest, registry.list());
        const { name, values } = parsed;
        checkCommandScope(name, values);
        const context = {
          ...parsed,
          command,
          values: { ...values, workspace },
          useCases,
          workspaceDir,
          output,
        };
        const run = async () => {
          if (isCoreCommand(command)) return runCommand(name, context);
          const contributor = (
            await useCases.listContributions.listContributors()
          ).find((c) => c.id === command);
          if (!contributor) throw unknownCommand([command]);
          if (parsed.optionProblem) throw parsed.optionProblem;
          await runContributor(context, contributor);
        };
        await useCases.contentChanges.asCommand(() =>
          values.initiative === undefined
            ? run()
            : useCases.contentChanges.inInitiative(values.initiative, run),
        );
      }
      return Response.json({ stdout, stderr, failed });
    } catch (error) {
      return Response.json({
        stdout,
        stderr,
        failed: true,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
