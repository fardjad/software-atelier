import { readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, relative } from "node:path";
import { compile } from "tailwindcss";
import { discoverWorkspaceExtensions } from "./workspace-extensions.ts";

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

const RUNTIME_REACT_SHIM = `
const R = globalThis.__ATELIER_RUNTIME__?.React;
if (!R) throw new Error("Atelier React runtime is not initialized.");
export default R;
export const {
  Children,
  Component,
  Fragment,
  Profiler,
  PureComponent,
  StrictMode,
  Suspense,
  cache,
  cloneElement,
  createContext,
  createElement,
  createRef,
  forwardRef,
  isValidElement,
  lazy,
  memo,
  startTransition,
  use,
  useActionState,
  useCallback,
  useContext,
  useDebugValue,
  useDeferredValue,
  useEffect,
  useId,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} = R;
`;

const RUNTIME_JSX_SHIM = `
const J = globalThis.__ATELIER_RUNTIME__?.jsxRuntime;
if (!J) throw new Error("Atelier JSX runtime is not initialized.");
export const { Fragment, jsx, jsxs } = J;
export const jsxDEV = J.jsxDEV ?? J.jsx;
`;

const RUNTIME_CLIENT_SHIM = `
const C = globalThis.__ATELIER_RUNTIME__?.atelierClient;
if (!C) throw new Error("Atelier client runtime is not initialized.");
export const {
  AwaitedRecordLink,
  HoverTip,
  ImpactReportView,
  MarkdownViewer,
  addComment,
  closeIteration,
  deleteRecord,
  emitSignal,
  extensionApiUrl,
  fetchDocsExplorer,
  fetchSnapshot,
  fetchValidation,
  flushComments,
  isStaticReadOnlyMode,
  listRecords,
  listRegisteredCustomBlocks,
  listRegisteredInlineEmbeds,
  listRegisteredSidebarViews,
  reconcileArtifacts,
  recordAnchor,
  registerBlocks,
  registerCustomBlocks,
  registerInlineEmbed,
  registerPlaybookClient,
  registerPlaybookViews,
  registerSidebarViews,
  resolveCustomBlock,
  resolveInlineEmbed,
  resolvePlaybookViews,
  resolveSidebarView,
  saveImpactReport,
  savePage,
  searchWorkspace,
  upsertRecord,
  useDraft,
  useWarnBeforeLeaving,
} = C;
`;

const RUNTIME_MODEL_SHIM = `
const M = globalThis.__ATELIER_RUNTIME__?.atelierModel;
if (!M) throw new Error("Atelier model runtime is not initialized.");
export const {
  AtelierSearchIndex,
  FALLBACK_NOTE_TEMPLATE,
  applyMarkdownPatches,
  buildDependencyGraph,
  buildSearchRecords,
  compareVersions,
  computeContentHash,
  deriveIterationStates,
  evaluateImpactReport,
  evaluatePhaseCompletion,
  evaluateWorkspaceValidation,
  extractMermaidBlocks,
  extractPageHeadings,
  isRecordedLink,
  isTaskFinal,
  isCoreBlockKind,
  listArchivedIterationPages,
  listDriftedArtifactsInPhaseOrder,
  mergePlaybooks,
  normalizeEnabledPhases,
  pageArtifactId,
  planWorkspaceMigration,
  recordArtifactBaseline,
  recordArtifactId,
  resolveDocumentTemplate,
  resolvePlaybook,
  selectRelevantCollectionRecords,
  toArchivedIterationPage,
} = M;
`;

const runtimeBridgePlugin: Bun.BunPlugin = {
  name: "atelier-standalone-runtime-bridge",
  setup(build) {
    build.onResolve({ filter: /^react$/ }, () => ({
      path: "react",
      namespace: "atelier-runtime",
    }));
    build.onResolve({ filter: /^react\/jsx-(dev-)?runtime$/ }, () => ({
      path: "react/jsx-runtime",
      namespace: "atelier-runtime",
    }));
    build.onResolve({ filter: /^software-atelier\/client$/ }, () => ({
      path: "software-atelier/client",
      namespace: "atelier-runtime",
    }));
    build.onResolve({ filter: /^software-atelier\/model$/ }, () => ({
      path: "software-atelier/model",
      namespace: "atelier-runtime",
    }));

    build.onLoad({ filter: /.*/, namespace: "atelier-runtime" }, (args) => {
      if (args.path === "react") {
        return { contents: RUNTIME_REACT_SHIM, loader: "js" };
      }
      if (args.path === "react/jsx-runtime") {
        return { contents: RUNTIME_JSX_SHIM, loader: "js" };
      }
      if (args.path === "software-atelier/client") {
        return { contents: RUNTIME_CLIENT_SHIM, loader: "js" };
      }
      if (args.path === "software-atelier/model") {
        return { contents: RUNTIME_MODEL_SHIM, loader: "js" };
      }
      return undefined;
    });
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
  const discovered = discoverWorkspaceExtensions(options.workspaceDir);
  if (discovered.clientModules.length === 0) {
    return null;
  }

  const production = Boolean(options.production);
  const rawTmpDir = await mkdtemp(join(tmpdir(), "atelier-ext-"));
  try {
    await mkdir(rawTmpDir, { recursive: true });
    const tmpDir = await realpath(rawTmpDir);

    const extImports = discovered.clientModules
      .map(
        (mod, idx) =>
          `import * as ext${idx} from ${JSON.stringify(toImportSpecifier(tmpDir, mod))};`,
      )
      .join("\n");
    const extRegisters = discovered.clientModules
      .map(
        (_, idx) =>
          `const mod${idx} = ext${idx};\nconst blocks${idx} = mod${idx}.blocks ?? mod${idx}.default?.blocks;\nif (blocks${idx}) registerCustomBlocks(blocks${idx});`,
      )
      .join("\n");

    const entryPath = join(tmpDir, "extensions-entry.tsx");
    await Bun.write(
      entryPath,
      [
        `import { registerCustomBlocks } from "software-atelier/client";`,
        extImports,
        extRegisters,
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
    collectSourceFiles(discovered.extensionsDir, sourceFiles);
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
