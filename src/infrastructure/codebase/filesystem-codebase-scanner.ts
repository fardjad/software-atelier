import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import YAML from "yaml";
import {
  type CodebaseDirNode,
  type CodebaseExplorerConfig,
  type CodebaseExplorerReport,
  type CodebaseFileNode,
  type CodebaseTreeNode,
  DEFAULT_CODEBASE_EXTENSIONS,
  DEFAULT_CODEBASE_IGNORE_DIRS,
  DEFAULT_CODEBASE_IGNORE_SUFFIXES,
  evaluateCodebaseLayout,
  extractExportedSymbols,
} from "../../model/index.ts";

const CONFIG_FILENAMES = [
  "codebase-layout.yaml",
  "codebase-layout.yml",
  "codebase-layout.json",
] as const;

export function resolveCodebaseLayoutConfigPath(
  workspaceDir: string,
  activeInitiativeId?: string,
): string | null {
  const searchDirs: string[] = [];
  if (activeInitiativeId) {
    searchDirs.push(join(workspaceDir, "initiatives", activeInitiativeId));
  }
  searchDirs.push(workspaceDir);

  for (const dir of searchDirs) {
    for (const filename of CONFIG_FILENAMES) {
      const candidate = join(dir, filename);
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate;
      }
    }
  }
  return null;
}

export function loadCodebaseExplorerConfig(
  workspaceDir: string,
  activeInitiativeId?: string,
): {
  readonly config: CodebaseExplorerConfig;
  readonly configPath: string;
} | null {
  const configPath = resolveCodebaseLayoutConfigPath(
    workspaceDir,
    activeInitiativeId,
  );
  if (!configPath) return null;

  const raw = readFileSync(configPath, "utf8");
  const parsed = (
    configPath.endsWith(".json") ? JSON.parse(raw) : YAML.parse(raw)
  ) as Partial<CodebaseExplorerConfig> | null;

  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.layers)) {
    return null;
  }

  return {
    configPath,
    config: {
      root: parsed.root ?? ".",
      ...(Array.isArray(parsed.extensions)
        ? { extensions: parsed.extensions }
        : {}),
      ...(Array.isArray(parsed.ignoreSuffixes)
        ? { ignoreSuffixes: parsed.ignoreSuffixes }
        : {}),
      layers: parsed.layers,
    },
  };
}

function scanLayerDirectory(
  absDir: string,
  relDir: string,
  extensions: readonly string[],
  ignoreSuffixes: readonly string[],
  ignoreDirs: ReadonlySet<string>,
  dirDescriptions: Readonly<Record<string, string>>,
): readonly CodebaseTreeNode[] {
  if (!existsSync(absDir) || !statSync(absDir).isDirectory()) return [];

  const entries = readdirSync(absDir).sort();
  const dirs: CodebaseDirNode[] = [];
  const files: CodebaseFileNode[] = [];

  for (const entry of entries) {
    if (entry.startsWith(".") || ignoreDirs.has(entry)) {
      continue;
    }
    const abs = join(absDir, entry);
    const st = statSync(abs);
    const rel = `${relDir}/${entry}`;

    if (st.isDirectory()) {
      const children = scanLayerDirectory(
        abs,
        rel,
        extensions,
        ignoreSuffixes,
        ignoreDirs,
        dirDescriptions,
      );
      if (children.length > 0) {
        const desc = dirDescriptions[rel] ?? dirDescriptions[entry];
        dirs.push({
          kind: "dir",
          name: entry,
          relPath: rel,
          ...(desc ? { description: desc } : {}),
          children,
        });
      }
    } else if (
      extensions.some((ext) => entry.endsWith(ext)) &&
      !ignoreSuffixes.some((suf) => entry.endsWith(suf))
    ) {
      const content = readFileSync(abs, "utf8");
      const symbols = extractExportedSymbols(entry, content);
      files.push({
        kind: "file",
        name: entry,
        relPath: rel,
        lineCount: content.split("\n").length,
        gaps: [],
        symbols,
      });
    }
  }

  return [...dirs, ...files];
}

/**
 * Scans the target repository according to `<workspace>/codebase-layout.yaml` (or initiative-local file)
 * and evaluates target-layout alignment using the pure domain model.
 */
export function scanCodebaseExplorer(
  workspaceDir: string,
  options?: {
    readonly repoRoot?: string;
    readonly activeInitiativeId?: string;
  },
): CodebaseExplorerReport {
  const loaded = loadCodebaseExplorerConfig(
    workspaceDir,
    options?.activeInitiativeId,
  );
  if (!loaded) {
    return {
      configured: false,
      root: "",
      layers: [],
    };
  }

  const repoRoot = resolve(options?.repoRoot ?? join(workspaceDir, ".."));
  const extensions = loaded.config.extensions ?? DEFAULT_CODEBASE_EXTENSIONS;
  const ignoreSuffixes =
    loaded.config.ignoreSuffixes ?? DEFAULT_CODEBASE_IGNORE_SUFFIXES;
  const ignoreDirs = new Set(
    loaded.config.ignoreDirs ?? DEFAULT_CODEBASE_IGNORE_DIRS,
  );

  const scannedByLayerId: Record<string, readonly CodebaseTreeNode[]> = {};
  for (const layer of loaded.config.layers) {
    const cleanRel = layer.path.replace(/^\/+|\/+$/g, "");
    const absLayerDir = resolve(repoRoot, cleanRel);
    scannedByLayerId[layer.id] = scanLayerDirectory(
      absLayerDir,
      cleanRel,
      extensions,
      ignoreSuffixes,
      ignoreDirs,
      layer.dirDescriptions ?? {},
    );
  }

  return evaluateCodebaseLayout(
    loaded.config,
    scannedByLayerId,
    loaded.configPath,
  );
}
