/** `atelier export`: gets the website from the web app, and writes it to the folder of `--out`. */
import { join, resolve } from "node:path";
import { EXPORT_PATH, exportResponseSchema } from "../protocol/export.ts";
import type { Values } from "../shared/options.ts";
import type { WebApp } from "../shared/web-app.ts";
import { usableSession } from "./remote.ts";

export async function runExport(webApp: WebApp, values: Values): Promise<void> {
  const session = usableSession(webApp);
  // A relative folder means one of this command, not of the web app.
  const outDir = resolve(values.out ?? "");
  let answer: ReturnType<typeof exportResponseSchema.parse>;
  try {
    const response = await fetch(new URL(EXPORT_PATH, webApp.url), {
      method: "POST",
      redirect: "error",
      // The web app is on this machine, whatever HTTP_PROXY says.
      proxy: false,
      // Building the code for the browser can take long.
      timeout: false,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session, initiative: values.initiative }),
    });
    answer = exportResponseSchema.parse(await response.json());
  } catch {
    throw new Error(
      "The connection to the web app broke during the export. Nothing was exported. Try again, and restart the web app if this stays so.",
    );
  }
  if ("error" in answer) throw new Error(answer.error);
  for (const warning of answer.warnings) console.error(warning);
  for (const [name, content] of Object.entries(answer.files)) {
    await Bun.write(join(outDir, name), content);
  }
  console.log(
    values.format === "json"
      ? JSON.stringify({ ok: true, outDir })
      : `Exported to ${outDir}.`,
  );
}
