import { readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, relative } from "node:path";
import { compile } from "tailwindcss";
import {
  clientRegistrations,
  discoverWorkspaceExtensions,
  listClientExtensions,
} from "./workspace-extensions.ts";

export interface StandaloneExtensionBundle {
  readonly js: string;
  readonly css: string;
}

export interface BuildStandaloneExtensionsOptions {
  readonly workspaceDir: string;
  readonly tailwindThemeCss: string;
  readonly tailwindUtilitiesCss: string;
  readonly production?: boolean;
}

/**
 * What the browser already has, by the name with which an extension imports it. `main.tsx` puts
 * it there. The names inside are not listed here, so an extension can use all of them.
 */
const RUNTIME: Readonly<Record<string, string>> = {
  react: "React",
  "react/jsx-runtime": "jsxRuntime",
  "react/jsx-dev-runtime": "jsxRuntime",
  "software-atelier/client": "atelierClient",
  "software-atelier/model": "atelierModel",
};

const runtimeBridgePlugin: Bun.BunPlugin = {
  name: "atelier-standalone-runtime-bridge",
  setup(build) {
    const namespace = "atelier-runtime";
    build.onResolve(
      { filter: /^(react|software-atelier)(\/|$)/ },
      ({ path }) => (Object.hasOwn(RUNTIME, path) ? { path, namespace } : null),
    );
    // A CommonJS module, because its names do not have to be known when it is built.
    build.onLoad({ filter: /.*/, namespace }, ({ path }) => ({
      contents: `
const own = globalThis.__ATELIER_RUNTIME__?.${RUNTIME[path]};
if (!own) throw new Error(${JSON.stringify(`Atelier has not loaded "${path}" yet.`)});
module.exports = own;
${path === "react/jsx-dev-runtime" ? "module.exports = { ...own, jsxDEV: own.jsxDEV ?? own.jsx };" : ""}`,
      loader: "js",
    }));
  },
};

const SOURCE_EXTENSIONS: Readonly<Record<string, true>> = {
  ".ts": true,
  ".tsx": true,
  ".js": true,
  ".jsx": true,
  ".html": true,
};

function collectSourceFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (
      stat.isFile() &&
      extname(entry).toLowerCase() in SOURCE_EXTENSIONS
    ) {
      out.push(full);
    }
  }
}

/**
 * Extracts candidate Tailwind class tokens from extension source files.
 * Tailwind's pure-JS `compile().build(candidates)` filters out any non-utility tokens.
 */
export function extractTailwindCandidates(source: string): string[] {
  const tokens = new Set<string>();
  const matches = source.matchAll(/[^\s"'`<>{};,]+/g);
  for (const match of matches) {
    const raw = match[0];
    if (!raw || raw.length > 200) continue;
    tokens.add(raw);
    const trimmed = raw.replace(/^[([{]+|[)\]}.,;]+$/g, "");
    if (trimmed && trimmed !== raw) {
      tokens.add(trimmed);
    }
  }
  return Array.from(tokens);
}

function toImportSpecifier(fromDir: string, targetPath: string): string {
  const rel = relative(fromDir, targetPath).replaceAll("\\", "/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

export async function buildStandaloneExtensions(
  options: BuildStandaloneExtensionsOptions,
): Promise<StandaloneExtensionBundle | null> {
  const extensions = await listClientExtensions(options.workspaceDir);
  if (extensions.length === 0) return null;

  const production = Boolean(options.production);
  const rawTmpDir = await mkdtemp(join(tmpdir(), "atelier-ext-"));
  try {
    await mkdir(rawTmpDir, { recursive: true });
    const tmpDir = await realpath(rawTmpDir);

    const entryPath = join(tmpDir, "extensions-entry.tsx");
    await Bun.write(
      entryPath,
      [
        'import { registerPlaybookClient } from "software-atelier/client";',
        clientRegistrations(extensions, (path) =>
          toImportSpecifier(tmpDir, path),
        ),
        "",
      ].join("\n"),
    );

    const jsResult = await Bun.build({
      entrypoints: [entryPath],
      target: "browser",
      minify: production,
      sourcemap: production ? "none" : "inline",
      plugins: [runtimeBridgePlugin],
    });

    if (!jsResult.success || jsResult.outputs.length === 0) {
      const messages = jsResult.logs.map((l) => l.message).join("\n");
      throw new Error(`Standalone extension JS build failed:\n${messages}`);
    }

    const firstOutput = jsResult.outputs[0];
    if (!firstOutput) {
      throw new Error("Standalone extension JS build produced no output.");
    }
    const js = await firstOutput.text();

    const sourceFiles: string[] = [];
    const { extensionsDir } = discoverWorkspaceExtensions(options.workspaceDir);
    collectSourceFiles(extensionsDir, sourceFiles);
    const candidateSet = new Set<string>();
    for (const file of sourceFiles) {
      const content = await Bun.file(file).text();
      for (const token of extractTailwindCandidates(content)) {
        candidateSet.add(token);
      }
    }

    const compiler = await compile(
      '@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);\n',
      {
        loadStylesheet: async (id, base) => {
          if (id === "tailwindcss/theme.css") {
            return { path: id, base, content: options.tailwindThemeCss };
          }
          if (id === "tailwindcss/utilities.css") {
            return { path: id, base, content: options.tailwindUtilitiesCss };
          }
          throw new Error(
            `Unsupported stylesheet import in standalone extension CSS: ${id}`,
          );
        },
      },
    );
    const css = compiler.build(Array.from(candidateSet));

    return { js, css };
  } finally {
    await rm(rawTmpDir, { recursive: true, force: true });
  }
}
