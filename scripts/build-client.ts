import { mkdir } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverWorkspaceExtensions } from "../src/infrastructure/extensions/workspace-extensions.ts";

const skillRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(skillRoot, ".tmp");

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
}

function toImportSpecifier(fromDir: string, targetPath: string): string {
  const rel = relative(fromDir, targetPath).replaceAll("\\", "/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

export async function buildClient(
  options: BuildClientOptions = {},
): Promise<void> {
  await mkdir(outDir, { recursive: true });

  const discovered = options.workspaceDir
    ? discoverWorkspaceExtensions(options.workspaceDir)
    : null;
  const clientModules = discovered?.clientModules ?? [];

  const mainEntry = join(skillRoot, "src/infrastructure/web/client/main.tsx");
  const registryPath = join(
    skillRoot,
    "src/infrastructure/web/client/block-registry.ts",
  );

  // Always emit a thin generated bootstrap in .tmp/ so core src/ stays 100% free of workspace imports.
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
        `const mod${idx}: { blocks?: Record<string, CustomBlockRenderer>; default?: { blocks?: Record<string, CustomBlockRenderer> } } = ext${idx};\nconst blocks${idx} = mod${idx}.blocks ?? mod${idx}.default?.blocks;\nif (blocks${idx}) registerCustomBlocks(blocks${idx});`,
    )
    .join("\n");

  const bootstrapCode = [
    ...(clientModules.length > 0
      ? [
          `import { type CustomBlockRenderer, registerCustomBlocks } from ${JSON.stringify(toImportSpecifier(outDir, registryPath))};`,
          extImports,
          extRegisters,
        ]
      : []),
    `import ${JSON.stringify(toImportSpecifier(outDir, mainEntry))};`,
    "",
  ].join("\n");

  await Bun.write(bootstrapPath, bootstrapCode);

  const jsResult = await Bun.build({
    entrypoints: [bootstrapPath],
    outdir: outDir,
    naming: "client.js",
    target: "browser",
    minify: false,
    sourcemap: "inline",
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
  const cssInputPath = join(outDir, "styles.input.css");
  const cssInputLines = [
    '@import "tailwindcss" source(none);',
    `@source ${JSON.stringify(toImportSpecifier(outDir, clientSrcDir))};`,
    ...(discovered && clientModules.length > 0
      ? [
          `@source ${JSON.stringify(toImportSpecifier(outDir, discovered.extensionsDir))};`,
        ]
      : []),
    "",
    baseStylesWithoutImport,
  ];
  await Bun.write(cssInputPath, cssInputLines.join("\n"));

  const cssProc = Bun.spawn(
    [
      "bunx",
      "@tailwindcss/cli",
      "-i",
      cssInputPath,
      "-o",
      join(outDir, "styles.css"),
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
  await buildClient(wsArg ? { workspaceDir: resolve(wsArg) } : {});
  console.log("Built .tmp/client.js and .tmp/styles.css");
}
