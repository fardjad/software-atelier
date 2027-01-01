/**
 * Writes the entry files of the standalone program. It starts copies of itself for the instances
 * of agents, and it has to bring the files that Pi reads, because there is no package beside it.
 */
import { mkdir, rm } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { atelierFileHashes } from "../src/infrastructure/shared/code-version.ts";

const PI = "node_modules/@earendil-works/pi-coding-agent";

/** Where Pi looks for these files in a compiled program, below the folder of its package. */
const PI_FILES: readonly (readonly [pattern: string, to: string])[] = [
  ["package.json", "."],
  ["README.md", "."],
  ["docs/**/*.md", "."],
  ["dist/modes/interactive/theme/*.json", "theme"],
  ["dist/modes/interactive/assets/*.png", "assets"],
  ["dist/core/export-html/template.{html,css,js}", "export-html"],
  ["dist/core/export-html/vendor/*.js", "export-html/vendor"],
];

export interface StandaloneEntries {
  /** The names of the entries are relative to it, and Pi asks for its workers by name. */
  readonly root: string;
  /** The program comes first. */
  readonly entries: readonly string[];
}

export async function writeStandaloneEntries(
  repoRoot: string,
  /** For a program that is not released. `machine` is code that uses `trial-machine.ts`. */
  trial?: { readonly name: string; readonly machine: string },
): Promise<StandaloneEntries> {
  const root = join(repoRoot, ".tmp", trial?.name ?? "standalone");
  await rm(root, { recursive: true, force: true });
  const write = async (name: string, lines: readonly string[]) => {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    const text = lines
      .join("\n")
      .replaceAll(
        /"repo:([^"]+)"/g,
        (_, file: string) =>
          `"${relative(dirname(path), join(repoRoot, file)).replaceAll("\\", "/")}"`,
      );
    await Bun.write(path, `${text}\n`);
    return path;
  };

  const files: { readonly target: string; readonly source: string }[] = [];
  for (const [pattern, to] of PI_FILES) {
    const found = [...new Bun.Glob(pattern).scanSync(join(repoRoot, PI))];
    if (found.length === 0) {
      throw new Error(`Pi does not have "${pattern}" any more`);
    }
    for (const file of found.sort()) {
      const name = file.replaceAll("\\", "/");
      const target = to === "." ? name : `${to}/${name.split("/").at(-1)}`;
      files.push({ target, source: `${PI}/${name}` });
    }
  }

  await write("photon.ts", [
    `import wasm from "repo:node_modules/@silvia-odwyer/photon-node/photon_rs_bg.wasm" with { type: "file" };`,
    `import { serveFile } from "repo:src/infrastructure/controller/instance/serve-file.ts";`,
    `serveFile("photon_rs_bg.wasm", wasm);`,
  ]);
  await write("instance.ts", [
    `import "./photon.ts";`,
    `import quickjs from "repo:node_modules/quickjs-wasi/quickjs.wasm" with { type: "file" };`,
    `import { setEmbeddedQuickJSWasmPath } from "repo:${PI}/dist/config.js";`,
    `setEmbeddedQuickJSWasmPath(quickjs);`,
    `await import("repo:src/infrastructure/controller/instance/instance.ts");`,
  ]);
  await write("program.ts", [
    `import clientJs from "repo:dist/client/client.js" with { type: "text" };`,
    `import clientSourceMap from "repo:dist/client/client.js.map" with { type: "text" };`,
    `import stylesCss from "repo:dist/client/styles.css" with { type: "text" };`,
    `import tailwindThemeCss from "repo:node_modules/tailwindcss/theme.css" with { type: "text" };`,
    `import tailwindUtilitiesCss from "repo:node_modules/tailwindcss/utilities.css" with { type: "text" };`,
    `import pkg from "repo:package.json" with { type: "json" };`,
    `import skillMd from "repo:SKILL.md" with { type: "text" };`,
    `import thirdPartyLicensesMd from "repo:THIRD_PARTY_LICENSES.md" with { type: "text" };`,
    `import { startCli } from "repo:src/cli.ts";`,
    `import { setEmbeddedAssets } from "repo:src/infrastructure/adapters/embedded-assets.ts";`,
    `import { EMBEDDED_PLAYBOOK_BUNDLES } from "repo:src/playbooks/index.ts";`,
    ...(trial
      ? [`import { trialMachine } from "repo:scripts/trial-machine.ts";`]
      : []),
    ...files.map(
      ({ source }, i) =>
        `import f${i} from "repo:${source}" with { type: "file" };`,
    ),
    `setEmbeddedAssets({`,
    `  name: pkg.name ?? "software-atelier",`,
    `  version: pkg.version ?? "0.0.0",`,
    `  atelierFiles: ${JSON.stringify(atelierFileHashes(repoRoot))},`,
    `  skillMd, thirdPartyLicensesMd, clientJs, clientSourceMap,`,
    `  stylesCss, tailwindThemeCss, tailwindUtilitiesCss,`,
    `  piFiles: {`,
    ...files.map(({ target }, i) => `    ${JSON.stringify(target)}: f${i},`),
    `  },`,
    `});`,
    `await startCli(Bun.argv.slice(2), { playbooks: EMBEDDED_PLAYBOOK_BUNDLES${trial ? `, machine: ${trial.machine}` : ""} });`,
  ]);
  const entry = await write("entry.ts", [
    `import { INSTANCE_ARGUMENT } from "repo:src/infrastructure/adapters/embedded-assets.ts";`,
    `if (Bun.argv[2] === INSTANCE_ARGUMENT) await import("./instance.ts");`,
    `else await import("./program.ts");`,
  ]);
  return {
    root,
    entries: [
      entry,
      // Pi starts these two by these names.
      await write("src/utils/image-resize-worker.ts", [
        `import "../../photon.ts";`,
        `import "repo:${PI}/dist/utils/image-resize-worker.js";`,
      ]),
      await write("src/extensions/codemode/worker.ts", [
        `import "repo:${PI}/dist/extensions/codemode/worker.js";`,
      ]),
    ],
  };
}
