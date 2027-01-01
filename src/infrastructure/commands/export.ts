/** `atelier export`: gets the website from the server, and writes it to the folder of `--out`. */
import { dirname, join, resolve } from "node:path";
import type { Disk } from "../adapters/persistence/disk.ts";
import {
  EXPORT_PATH,
  type ExportedFile,
  exportResponseSchema,
} from "../protocol/export.ts";
import { askWith, type Connection, isRefusal } from "../shared/connection.ts";
import type { Values } from "../shared/options.ts";
import type { Program } from "../shared/program.ts";
import { usableSession } from "./remote.ts";

export async function runExport(
  connection: Connection,
  values: Values,
  program: Program,
  disk: Disk,
): Promise<void> {
  const session = usableSession(connection.server);
  // A relative folder means one of this command, not of the server.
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
      "The connection to the Atelier server broke during the export. Nothing was exported. Try again, and restart the server if this stays so.",
    );
  }
  if ("error" in answer) throw new Error(answer.error);
  for (const warning of answer.warnings) program.err(`${warning}\n`);
  await writeSite(answer.files, outDir, values.format, program, disk);
}

export async function writeSite(
  files: Partial<Record<ExportedFile, string>>,
  outDir: string,
  format: Values["format"],
  program: Program,
  disk: Disk,
): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const file = join(outDir, name);
    await disk.makeFolder(dirname(file));
    await disk.write(file, content);
  }
  const message =
    format === "json"
      ? JSON.stringify({ ok: true, outDir })
      : `Exported to ${outDir}.`;
  program.out(`${message}\n`);
}
