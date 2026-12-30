/** Gives the website of an initiative to `atelier export`. */
import {
  type ExportResponse,
  exportRequestSchema,
} from "../protocol/export.ts";
import type { UseCases } from "../shared/atelier.ts";
import { serveCommand } from "../shared/shell-quote.ts";
import { buildStaticSite } from "./static-export.ts";

export function exportRoute(options: {
  readonly workspaceDir: string;
  readonly useCases: UseCases;
  readonly session: string;
  readonly codeChanged: () => boolean;
  readonly extensionFailures: readonly string[];
}) {
  const { useCases, workspaceDir, extensionFailures } = options;
  return async function handleExport(request: Request): Promise<Response> {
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
      const build = () => buildStaticSite({ useCases, workspaceDir });
      const files = await useCases.contentChanges.asCommand(() =>
        initiative === undefined
          ? build()
          : useCases.contentChanges.inInitiative(initiative, build),
      );
      answer = { files, warnings: [...extensionFailures] };
    } catch (error) {
      answer = {
        error: error instanceof Error ? error.message : String(error),
      };
    }
    return Response.json(answer);
  };
}
