/** Gives the website of an initiative to `atelier export`. */
import type { Caller } from "../../application/access/index.ts";
import {
  type ExportResponse,
  exportRequestSchema,
} from "../protocol/export.ts";
import type { UseCases } from "../shared/atelier.ts";
import type { ExtensionApprovals } from "../shared/extension-approvals.ts";
import type { Machine } from "../shared/machine.ts";
import { serveCommand } from "../shared/shell-quote.ts";
import type { Gate } from "./gate.ts";
import { needOfCommand } from "./needs.ts";
import { buildStaticSite } from "./static-export.ts";

export function exportRoute(options: {
  readonly workspaceDir: string;
  readonly machine?: Pick<Machine, "clientDir" | "disk"> | undefined;
  readonly gate: Gate;
  readonly useCases: UseCases;
  readonly approvals: ExtensionApprovals;
  readonly session: string;
  readonly codeChanged: () => boolean;
  readonly warnings: () => readonly string[];
}) {
  const { useCases, workspaceDir, machine, approvals, warnings, gate } =
    options;
  return async function handleExport(
    request: Request,
    caller: Caller,
  ): Promise<Response> {
    let answer: ExportResponse;
    try {
      const { session, initiative } = exportRequestSchema.parse(
        await request.json(),
      );
      if (session !== options.session) {
        throw new Error(
          "The web app changed before the export. Run the command again.",
        );
      }
      if (options.codeChanged()) {
        throw new Error(
          `The web app's code changed. Nothing was changed. Restart it with: ${serveCommand(workspaceDir)}`,
        );
      }
      await useCases.checkVersions.checkVersions();
      const build = () =>
        buildStaticSite({ useCases, workspaceDir, machine, approvals });
      const { manageInitiatives, contentChanges } = useCases;
      const asked =
        initiative ??
        (await gate.as(
          caller,
          () => null,
          () => manageInitiatives.getOpenInitiativeId(),
        ));
      const found = asked
        ? await manageInitiatives.findInitiative(asked)
        : null;
      gate.check(caller, needOfCommand("export"), found);
      const files = await gate.asCommand(caller, found, () =>
        found
          ? contentChanges.inInitiative(found.localName, build)
          : initiative === undefined
            ? build()
            : contentChanges.inInitiative(initiative, build),
      );
      answer = { files, warnings: [...warnings()] };
    } catch (error) {
      answer = {
        error: error instanceof Error ? error.message : String(error),
      };
    }
    return Response.json(answer);
  };
}
