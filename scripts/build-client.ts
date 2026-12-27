import { mkdir, realpath } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverWorkspaceExtensions } from "../src/infrastructure/extensions/workspace-extensions.ts";

const skillRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const defaultOutDir = join(skillRoot, ".tmp");

/**
 * Allows workspace extensions located outside `skillRoot` (e.g. `<repo>/.atelier/extensions/...`)
 * to resolve bare npm packages (`react`, `react/jsx-runtime`, `lucide-react`, etc.) from
 * Atelier's own `node_modules` without requiring a duplicate `package.json` in `.atelier/`.
 */
const atelierDepsFallbackPlugin: Bun.BunPlugin = {
  name: "atelier-workspace-extension-deps",
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.importer.startsWith(skillRoot)) return undefined;
      try {
        return { path: Bun.resolveSync(args.path, skillRoot) };
      } catch {
        return undefined;
      }
    });
  },
};

export interface BuildClientOptions {
  readonly workspaceDir?: string;
  readonly outDir?: string;
  readonly production?: boolean;
}

function toImportSpecifier(fromDir: string, targetPath: string): string {
  const rel = relative(fromDir, targetPath).replaceAll("\\", "/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

export async function buildClient(
  options: BuildClientOptions = {},
): Promise<void> {
  const rawOutDir = options.outDir ? resolve(options.outDir) : defaultOutDir;
  const production = Boolean(options.production);
  await mkdir(rawOutDir, { recursive: true });
  const outDir = await realpath(rawOutDir);

  const discovered = options.workspaceDir
    ? discoverWorkspaceExtensions(options.workspaceDir)
    : null;
  const clientModules = discovered?.clientModules ?? [];

  const mainEntry = join(skillRoot, "src/infrastructure/web/client/main.tsx");
  const hyperClientEntry = join(
    skillRoot,
    "src/playbooks/hyperagentic/client.tsx",
  );
  const registryPath = join(
    skillRoot,
    "src/infrastructure/web/client/block-registry.ts",
  );

  // Always emit a thin generated bootstrap in .tmp/ so Core web shell stays 100% free of Playbook/workspace imports.
  const bootstrapPath = join(outDir, "client-entry.tsx");
  const extImports = clientModules
    .map(
      (mod, idx) =>
        `import * as ext${idx} from ${JSON.stringify(toImportSpecifier(outDir, mod))};`,
    )
    .join("\n");
  const extRegisters = clientModules
    .map(
      (_, idx) =>
        `const mod${idx}: WorkspaceClientExtension & { default?: WorkspaceClientExtension } = ext${idx};\nregisterPlaybookClient(mod${idx}.default ?? mod${idx});`,
    )
    .join("\n");

  const bootstrapCode = [
    `import { type WorkspaceClientExtension, registerPlaybookClient } from ${JSON.stringify(toImportSpecifier(outDir, registryPath))};`,
    `import { HYPERAGENTIC_CLIENT_EXTENSION } from ${JSON.stringify(toImportSpecifier(outDir, hyperClientEntry))};`,
    "registerPlaybookClient(HYPERAGENTIC_CLIENT_EXTENSION);",
    ...(clientModules.length > 0 ? [extImports, extRegisters] : []),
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
    plugins: [atelierDepsFallbackPlugin],
  });

  if (!jsResult.success) {
    const messages = jsResult.logs.map((l) => l.message).join("\n");
    throw new Error(`Client JS build failed:\n${messages}`);
  }

  // Generate Tailwind input with explicit @source paths (and source(none)) so Tailwind v4
  // never scans .tmp/client.js or unrelated repo files (keeps CSS builds sub-second).
  const baseStylesPath = join(
    skillRoot,
    "src/infrastructure/web/client/styles.css",
  );
  const baseStylesRaw = await Bun.file(baseStylesPath).text();
  const baseStylesWithoutImport = baseStylesRaw.replace(
    /^\s*@import\s+["']tailwindcss["'];\s*/m,
    "",
  );
  const clientSrcDir = join(skillRoot, "src/infrastructure/web/client");
  const playbooksSrcDir = join(skillRoot, "src/playbooks");
  const tailwindCssPath = Bun.resolveSync("tailwindcss/index.css", skillRoot);
  const xtermCssPath = Bun.resolveSync("@xterm/xterm/css/xterm.css", skillRoot);
  const cssInputPath = join(outDir, "styles.input.css");
  const cssInputLines = [
    `@import ${JSON.stringify(toImportSpecifier(outDir, tailwindCssPath))} source(none);`,
    `@import ${JSON.stringify(toImportSpecifier(outDir, xtermCssPath))};`,
    `@source ${JSON.stringify(toImportSpecifier(outDir, clientSrcDir))};`,
    `@source ${JSON.stringify(toImportSpecifier(outDir, playbooksSrcDir))};`,
    ...(discovered && clientModules.length > 0
      ? [
          `@source ${JSON.stringify(toImportSpecifier(outDir, discovered.extensionsDir))};`,
        ]
      : []),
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
      process.execPath,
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
}

if (import.meta.main) {
  const wsIdx = Bun.argv.indexOf("--workspace");
  const wsArg =
    wsIdx >= 0 ? Bun.argv[wsIdx + 1] : process.env.ATELIER_WORKSPACE;
  const outIdx = Bun.argv.indexOf("--out");
  const outArg = outIdx >= 0 ? Bun.argv[outIdx + 1] : undefined;
  const production =
    Bun.argv.includes("--prod") || Bun.argv.includes("--production");
  await buildClient({
    ...(wsArg ? { workspaceDir: resolve(wsArg) } : {}),
    ...(outArg ? { outDir: resolve(outArg) } : {}),
    ...(production ? { production } : {}),
  });
  const displayOut = outArg ?? ".tmp";
  console.log(`Built ${displayOut}/client.js and ${displayOut}/styles.css`);
}
