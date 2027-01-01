import type { Caller } from "../../application/access/index.ts";
import { isCoreCommand } from "../../application/extending/index.ts";
import type { InitiativeRef } from "../../application/workspace/index.ts";
import type { Need } from "../../model/index.ts";
import type { Disk } from "../adapters/persistence/disk.ts";
import { commandRequestSchema } from "../protocol/commands.ts";
import { skillText } from "../shared/about.ts";
import type { UseCases } from "../shared/atelier.ts";
import {
  type CommandArguments,
  checkCommandScope,
  initiativeToOpen,
  isWorkspaceCommand,
  parseCommand,
} from "../shared/command-arguments.ts";
import { unknownCommand } from "../shared/command-line.ts";
import { serveCommand } from "../shared/shell-quote.ts";
import { needOfContributor } from "./contributor-command.ts";
import type { Gate } from "./gate.ts";
import { MAKES_INITIATIVE, needOfCommand } from "./needs.ts";
import { runCommand, runContributor } from "./run-command.ts";

function needOfCoreCommand(
  { loadPlaybooks: { registry } }: UseCases,
  { name, args }: CommandArguments,
): Need {
  if (name === "operation run") {
    const operation = registry.coreOperations().find((o) => o.name === args[0]);
    // Without one, the command only says which there are.
    return operation ? registry.needOf(operation) : "read";
  }
  return needOfCommand(name);
}

/** The initiative that a command is about, if it is about one. */
async function initiativeOf(
  { manageInitiatives }: UseCases,
  { name, args, values }: CommandArguments,
): Promise<InitiativeRef | null> {
  const asked =
    name === "initiative open"
      ? initiativeToOpen(args, values)
      : isWorkspaceCommand(name)
        ? undefined
        : (values.initiative ??
          (await manageInitiatives.getOpenInitiativeId()));
  return asked ? manageInitiatives.findInitiative(asked) : null;
}

const LONGEST_NAME = 100;

/** The name of the agent that runs a command, if it says one. */
const agentIn = ({ agent }: CommandArguments["values"]): string | undefined =>
  agent?.trim().slice(0, LONGEST_NAME) || undefined;

export function commandRoute(options: {
  readonly workspaceDir: string;
  readonly disk: Disk;
  readonly gate: Gate;
  readonly useCases: UseCases;
  readonly session: string;
  readonly codeChanged: () => boolean;
  readonly warnings: () => readonly string[];
}) {
  const { useCases, workspaceDir, disk, warnings, gate } = options;
  return async function handleCommand(
    request: Request,
    caller: Caller,
  ): Promise<Response> {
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
      const { argv, session, workspace, tasks } = commandRequestSchema.parse(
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
      for (const warning of warnings()) output.error(warning);
      const [command = "", ...rest] = argv;
      const registry = useCases.loadPlaybooks.registry;
      if (command === "--skill") {
        gate.check(caller, "read");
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
          disk,
          output,
        };
        const contributor = isCoreCommand(command)
          ? undefined
          : (await useCases.listContributions.listContributors()).find(
              (c) => c.id === command,
            );
        if (!contributor && !isCoreCommand(command)) {
          gate.check(caller, "read");
          throw unknownCommand([command]);
        }
        const need = contributor
          ? needOfContributor(useCases, contributor, parsed.args, values.help)
          : needOfCoreCommand(useCases, parsed);
        // Each person has an open initiative of their own.
        const initiative = await gate.as(
          caller,
          () => null,
          () => initiativeOf(useCases, parsed),
        );
        const isNamed =
          values.initiative !== undefined || name === "initiative open";
        if (!isNamed) gate.checkOpen(caller, initiative);
        gate.check(caller, need, initiative);
        if (MAKES_INITIATIVE.has(name)) gate.checkEverywhere(caller);
        const run = async () => {
          if (!contributor) return runCommand(name, context);
          if (parsed.optionProblem) throw parsed.optionProblem;
          await runContributor(context, contributor);
        };
        await gate.asCommand(
          caller,
          initiative,
          () => {
            if (values.initiative !== undefined) {
              return useCases.contentChanges.inInitiative(
                values.initiative,
                run,
              );
            }
            // Somebody can open another one before the command has ended.
            return initiative && !isWorkspaceCommand(name)
              ? useCases.contentChanges[
                  // One that may not see the others does not hear of work there either.
                  gate.reachesAll(caller) ? "inOpenInitiative" : "inInitiative"
                ](initiative.localName, run)
              : run();
          },
          { workingOn: values.task ?? tasks, agent: agentIn(values) },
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
