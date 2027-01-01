/** `atelier export`: gets the website from the web app, and writes it to the folder of `--out`. */
import { join, resolve } from "node:path";
import {
  EXPORT_PATH,
  type ExportedFile,
  exportResponseSchema,
} from "../protocol/export.ts";
import { askWith, type Connection, isRefusal } from "../shared/connection.ts";
import type { Values } from "../shared/options.ts";
import { PROCESS, type Program } from "../shared/program.ts";
import { usableSession } from "./remote.ts";

export async function runExport(
  connection: Connection,
  values: Values,
  program: Program,
): Promise<void> {
  const session = usableSession(connection.webApp);
  // A relative folder means one of this command, not of the web app.
  const outDir = resolve(program.folder, values.out ?? "");
  let answer: ReturnType<typeof exportResponseSchema.parse>;
  try {
    const response = await askWith(connection, EXPORT_PATH, {
      body: { session, initiative: values.initiative },
    });
    answer = exportResponseSchema.parse(await response.json());
  } catch (err) {
    if (isRefusal(err)) throw err;
    throw new Error(
      "The connection to the web app broke during the export. Nothing was exported. Try again, and restart the web app if this stays so.",
    );
  }
  if ("error" in answer) throw new Error(answer.error);
  for (const warning of answer.warnings) program.err(`${warning}\n`);
  await writeSite(answer.files, outDir, values.format, program);
}

export async function writeSite(
  files: Partial<Record<ExportedFile, string>>,
  outDir: string,
  format: Values["format"],
  program: Program = PROCESS,
): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await Bun.write(join(outDir, name), content);
  }
  const message =
    format === "json"
      ? JSON.stringify({ ok: true, outDir })
      : `Exported to ${outDir}.`;
  program.out(`${message}\n`);
}
