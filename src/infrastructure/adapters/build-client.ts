import { mkdir, realpath, rm } from "node:fs/promises";
import { devNull } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { buildExtensions } from "./extensions/browser-bundle.ts";
import { skillRoot } from "./prebuilt-client.ts";

const defaultOutDir = join(skillRoot, ".tmp");

export interface BuildClientOptions {
  /** Also builds its extensions that somebody allowed, as `extensions.js` and `extensions.css`. */
  readonly workspaceDir?: string;
  readonly outDir?: string;
  readonly production?: boolean;
}

function toImportSpecifier(fromDir: string, targetPath: string): string {
  const rel = relative(fromDir, targetPath).replaceAll("\\", "/");
  // On Windows, no relative path leads to another drive.
  return rel.startsWith(".") || isAbsolute(rel) ? rel : `./${rel}`;
}

export async function buildClient(
  options: BuildClientOptions = {},
): Promise<void> {
  const rawOutDir = options.outDir ? resolve(options.outDir) : defaultOutDir;
  const production = Boolean(options.production);
  await mkdir(rawOutDir, { recursive: true });
  const outDir = await realpath(rawOutDir);

  const mainEntry = join(skillRoot, "src/infrastructure/web-ui/main.tsx");
  const hyperClientEntry = join(
    skillRoot,
    "src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx",
  );
  const hyperIdEntry = join(
    skillRoot,
    "src/playbooks/hyperagentic/model/decisions/id.ts",
  );
  const registryPath = join(
    skillRoot,
    "src/infrastructure/web-ui/extending/block-registry.ts",
  );

  // Always emit a thin generated bootstrap in .tmp/ so Core web shell stays 100% free of Playbook/workspace imports.
  const bootstrapPath = join(outDir, "client-entry.tsx");
  const bootstrapCode = [
    `import { registerPlaybookClient } from ${JSON.stringify(toImportSpecifier(outDir, registryPath))};`,
    `import { HYPERAGENTIC_CLIENT } from ${JSON.stringify(toImportSpecifier(outDir, hyperClientEntry))};`,
    `import { PLAYBOOK_ID } from ${JSON.stringify(toImportSpecifier(outDir, hyperIdEntry))};`,
    "registerPlaybookClient({ id: PLAYBOOK_ID, playbookId: PLAYBOOK_ID }, HYPERAGENTIC_CLIENT);",
    `import ${JSON.stringify(toImportSpecifier(outDir, mainEntry))};`,
    "",
  ].join("\n");

  await Bun.write(bootstrapPath, bootstrapCode);

  const jsResult = await Bun.build({
    entrypoints: [bootstrapPath],
    outdir: outDir,
    naming: "client.js",
    target: "browser",
    minify: production,
    sourcemap: production ? "linked" : "inline",
  });

  if (!jsResult.success) {
    const messages = jsResult.logs.map((l) => l.message).join("\n");
    throw new Error(`Client JS build failed:\n${messages}`);
  }

  // Generate Tailwind input with explicit @source paths (and source(none)) so Tailwind v4
  // never scans .tmp/client.js or unrelated repo files (keeps CSS builds sub-second).
  const baseStylesPath = join(
    skillRoot,
    "src/infrastructure/web-ui/styles.css",
  );
  const baseStylesRaw = await Bun.file(baseStylesPath).text();
  const baseStylesWithoutImport = baseStylesRaw.replace(
    /^\s*@import\s+["']tailwindcss["'];\s*/m,
    "",
  );
  const clientSrcDir = join(skillRoot, "src/infrastructure/web-ui");
  const playbooksSrcDir = join(skillRoot, "src/playbooks");
  const tailwindCssPath = Bun.resolveSync("tailwindcss/index.css", skillRoot);
  const xtermCssPath = Bun.resolveSync("@xterm/xterm/css/xterm.css", skillRoot);
  const cssInputPath = join(outDir, "styles.input.css");
  const cssInputLines = [
    `@import ${JSON.stringify(toImportSpecifier(outDir, tailwindCssPath))} source(none);`,
    `@import ${JSON.stringify(toImportSpecifier(outDir, xtermCssPath))};`,
    `@source ${JSON.stringify(toImportSpecifier(outDir, clientSrcDir))};`,
    `@source ${JSON.stringify(toImportSpecifier(outDir, playbooksSrcDir))};`,
    "",
    baseStylesWithoutImport,
  ];
  await Bun.write(cssInputPath, cssInputLines.join("\n"));

  const tailwindCli = join(
    dirname(Bun.resolveSync("@tailwindcss/cli/package.json", skillRoot)),
    "dist/index.mjs",
  );
  const cssProc = Bun.spawn(
    [
      ...[process.execPath, "--no-env-file", `--config=${devNull}`],
      tailwindCli,
      "-i",
      cssInputPath,
      "-o",
      join(outDir, "styles.css"),
      ...(production ? ["--minify"] : []),
    ],
    { cwd: skillRoot, stdout: "pipe", stderr: "pipe" },
  );

  const exitCode = await cssProc.exited;
  if (exitCode !== 0) {
    const stderr = await new Response(cssProc.stderr).text();
    throw new Error(`Tailwind CSS build failed (exit ${exitCode}):\n${stderr}`);
  }
  if (!options.workspaceDir) return;
  const extensions = await buildExtensions({
    workspaceDir: options.workspaceDir,
    clientJs: await Bun.file(join(outDir, "client.js")).text(),
    production,
  });
  await Promise.all(
    (["js", "css"] as const).map((kind) => {
      const file = Bun.file(join(outDir, `extensions.${kind}`));
      // One from an earlier build has code that may not be allowed any more.
      return extensions
        ? Bun.write(file, extensions[kind])
        : rm(join(outDir, `extensions.${kind}`), { force: true });
    }),
  );
}
