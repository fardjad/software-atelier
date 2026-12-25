export interface CodebaseTargetSpecNode {
  readonly kind: "dir" | "file";
  readonly name: string;
  readonly purpose: string;
  readonly children?: readonly CodebaseTargetSpecNode[];
}

export interface CodebaseLayerSpec {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly description: string;
  /** Optional document slug that automatically scopes the explorer to this layer. */
  readonly pageSlug?: string;
  readonly dirDescriptions?: Readonly<Record<string, string>>;
  readonly target?: readonly CodebaseTargetSpecNode[];
}

export interface CodebaseExplorerConfig {
  readonly root: string;
  readonly extensions?: readonly string[];
  readonly ignoreSuffixes?: readonly string[];
  readonly ignoreDirs?: readonly string[];
  readonly layers: readonly CodebaseLayerSpec[];
}

export type CodebaseSymbolKind =
  "type" | "interface" | "const" | "function" | "class";

export interface CodebaseSymbol {
  readonly name: string;
  readonly kind: CodebaseSymbolKind;
  readonly line: number;
  readonly snippet: string;
  readonly gap?: string;
}

export interface CodebaseFileNode {
  readonly kind: "file";
  readonly name: string;
  readonly relPath: string;
  readonly lineCount: number;
  readonly gaps: readonly string[];
  readonly symbols: readonly CodebaseSymbol[];
}

export interface CodebaseDirNode {
  readonly kind: "dir";
  readonly name: string;
  readonly relPath: string;
  readonly description?: string;
  readonly children: readonly CodebaseTreeNode[];
}

export type CodebaseTreeNode = CodebaseDirNode | CodebaseFileNode;

export interface CodebaseTargetTreeNode {
  readonly kind: "dir" | "file";
  readonly name: string;
  readonly relPath: string;
  readonly purpose: string;
  readonly status: "matched" | "missing";
  readonly children?: readonly CodebaseTargetTreeNode[];
}

export interface CodebaseLayerGap {
  readonly kind: "missing" | "extra";
  readonly nodeKind: "dir" | "file";
  readonly relPath: string;
  readonly message: string;
}

export interface CodebaseLayerReport {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly relPath: string;
  readonly description: string;
  readonly pageSlug?: string;
  readonly hasTarget: boolean;
  readonly aligned: boolean;
  readonly gaps: readonly CodebaseLayerGap[];
  readonly children: readonly CodebaseTreeNode[];
  readonly targetChildren: readonly CodebaseTargetTreeNode[];
}

export interface CodebaseExplorerReport {
  readonly configured: boolean;
  readonly configPath?: string;
  readonly root: string;
  readonly layers: readonly CodebaseLayerReport[];
}

export const DEFAULT_CODEBASE_EXTENSIONS: readonly string[] = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".cs",
  ".rb",
  ".swift",
];

export const DEFAULT_CODEBASE_IGNORE_SUFFIXES: readonly string[] = [
  ".test.ts",
  ".test.tsx",
  ".spec.ts",
  ".spec.tsx",
  ".test.js",
  ".spec.js",
  "_test.py",
  "_test.go",
  "_spec.rb",
  "Test.java",
  "Test.kt",
  "Tests.cs",
  "Tests.swift",
];

export const DEFAULT_CODEBASE_IGNORE_DIRS: readonly string[] = [
  "node_modules",
  "dist",
  "build",
  "target",
  "vendor",
  "__pycache__",
  ".venv",
  "venv",
];

/**
 * Pure, dependency-free extractor for top-level exported/public symbols across common languages.
 */
export function extractExportedSymbols(
  filename: string,
  content: string,
): readonly CodebaseSymbol[] {
  const lines = content.split("\n");
  const symbols: CodebaseSymbol[] = [];

  const isTsJs =
    filename.endsWith(".ts") ||
    filename.endsWith(".tsx") ||
    filename.endsWith(".js") ||
    filename.endsWith(".jsx");
  const isPython = filename.endsWith(".py");
  const isGo = filename.endsWith(".go");
  const isRust = filename.endsWith(".rs");
  const isRuby = filename.endsWith(".rb");
  const isJvmOrCSharpOrSwift =
    filename.endsWith(".java") ||
    filename.endsWith(".kt") ||
    filename.endsWith(".cs") ||
    filename.endsWith(".swift");

  const tsDeclRe =
    /^export\s+(?:async\s+)?(type|interface|const|function|class)\s+([A-Za-z0-9_]+)/;
  const pyDeclRe = /^(?:async\s+)?(def|class)\s+([A-Za-z][A-Za-z0-9_]*)/;
  const goDeclRe = /^(func|type|const)\s+([A-Z][A-Za-z0-9_]*)/;
  const rsDeclRe =
    /^pub(?:\([^)]*\))?\s+(?:async\s+)?(fn|struct|enum|trait|type|const)\s+([A-Za-z0-9_]+)/;
  const rbDeclRe = /^(?:class|module|def)\s+([A-Za-z][A-Za-z0-9_?!]*)/;
  const jvmDeclRe =
    /^(?:public\s+|open\s+|internal\s+)?(?:final\s+|abstract\s+|sealed\s+|data\s+|static\s+|async\s+)*(class|interface|protocol|struct|enum|record|typealias|func|fun)\s+([A-Za-z_][A-Za-z0-9_]*)/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    let kind: CodebaseSymbolKind | null = null;
    let name = "";

    if (isPython) {
      const m = line.match(pyDeclRe);
      if (m?.[1] && m[2]) {
        kind = m[1] === "class" ? "class" : "function";
        name = m[2];
      }
    } else if (isGo) {
      const m = line.match(goDeclRe);
      if (m?.[1] && m[2]) {
        kind =
          m[1] === "func" ? "function" : m[1] === "const" ? "const" : "type";
        name = m[2];
      }
    } else if (isRust) {
      const m = line.match(rsDeclRe);
      if (m?.[1] && m[2]) {
        kind =
          m[1] === "fn"
            ? "function"
            : m[1] === "trait"
              ? "interface"
              : m[1] === "const"
                ? "const"
                : "type";
        name = m[2];
      }
    } else if (isRuby) {
      const m = line.match(rbDeclRe);
      if (m?.[1]) {
        kind = line.startsWith("def ") ? "function" : "class";
        name = m[1];
      }
    } else if (isJvmOrCSharpOrSwift) {
      const m = line.match(jvmDeclRe);
      if (m?.[1] && m[2]) {
        kind =
          m[1] === "func" || m[1] === "fun"
            ? "function"
            : m[1] === "interface" || m[1] === "protocol"
              ? "interface"
              : m[1] === "class"
                ? "class"
                : "type";
        name = m[2];
      }
    } else if (isTsJs) {
      const m = line.match(tsDeclRe);
      if (m?.[1] && m[2]) {
        kind = m[1] as CodebaseSymbolKind;
        name = m[2];
      }
    }

    if (!kind || !name) continue;

    let end = i;
    const maxEnd = Math.min(lines.length - 1, i + 45);
    if (isPython) {
      for (let j = i + 1; j <= maxEnd; j++) {
        const nextLine = lines[j] ?? "";
        if (nextLine.trim() !== "" && !/^\s/.test(nextLine)) break;
        end = j;
      }
    } else {
      let depth = 0;
      let seenBrace = false;
      for (let j = i; j <= maxEnd; j++) {
        const cur = lines[j] ?? "";
        for (const ch of cur) {
          if (ch === "{" || ch === "(") {
            depth += 1;
            seenBrace = true;
          } else if (ch === "}" || ch === ")") {
            depth = Math.max(0, depth - 1);
          }
        }
        end = j;
        if (seenBrace && depth === 0 && /[;}]$/.test(cur.trim())) break;
        if (!seenBrace && cur.trim().endsWith(";")) break;
      }
    }

    const snippet = lines.slice(i, end + 1).join("\n");
    symbols.push({
      name,
      kind,
      line: i + 1,
      snippet:
        end === maxEnd && maxEnd < lines.length - 1
          ? `${snippet}\n// …`
          : snippet,
    });
  }

  return symbols;
}

function collectCurrentPaths(
  nodes: readonly CodebaseTreeNode[],
  dirs: Set<string>,
  files: Set<string>,
): void {
  for (const node of nodes) {
    if (node.kind === "dir") {
      dirs.add(node.relPath);
      collectCurrentPaths(node.children, dirs, files);
    } else {
      files.add(node.relPath);
    }
  }
}

function buildTargetTree(
  specs: readonly CodebaseTargetSpecNode[],
  parentRelPath: string,
  currentDirs: ReadonlySet<string>,
  currentFiles: ReadonlySet<string>,
  targetFilePaths: Set<string>,
  openDirs: Set<string>,
  gaps: CodebaseLayerGap[],
): CodebaseTargetTreeNode[] {
  const out: CodebaseTargetTreeNode[] = [];
  for (const spec of specs) {
    const relPath = `${parentRelPath}/${spec.name}`;
    if (spec.kind === "dir") {
      const dirExists = currentDirs.has(relPath);
      if (!spec.children || spec.children.length === 0) {
        openDirs.add(relPath);
        if (!dirExists) {
          gaps.push({
            kind: "missing",
            nodeKind: "dir",
            relPath,
            message: `Missing target directory (${spec.purpose})`,
          });
        }
        out.push({
          kind: "dir",
          name: spec.name,
          relPath,
          purpose: spec.purpose,
          status: dirExists ? "matched" : "missing",
        });
      } else {
        const children = buildTargetTree(
          spec.children,
          relPath,
          currentDirs,
          currentFiles,
          targetFilePaths,
          openDirs,
          gaps,
        );
        const allMatched =
          dirExists && children.every((c) => c.status === "matched");
        if (!dirExists) {
          gaps.push({
            kind: "missing",
            nodeKind: "dir",
            relPath,
            message: `Missing target directory (${spec.purpose})`,
          });
        }
        out.push({
          kind: "dir",
          name: spec.name,
          relPath,
          purpose: spec.purpose,
          status: allMatched ? "matched" : "missing",
          children,
        });
      }
    } else {
      targetFilePaths.add(relPath);
      const fileExists = currentFiles.has(relPath);
      if (!fileExists) {
        gaps.push({
          kind: "missing",
          nodeKind: "file",
          relPath,
          message: `Missing target file (${spec.purpose})`,
        });
      }
      out.push({
        kind: "file",
        name: spec.name,
        relPath,
        purpose: spec.purpose,
        status: fileExists ? "matched" : "missing",
      });
    }
  }
  return out;
}

function isCoveredByOpenDir(
  relPath: string,
  openDirs: ReadonlySet<string>,
): boolean {
  for (const dir of openDirs) {
    if (relPath === dir || relPath.startsWith(`${dir}/`)) return true;
  }
  return false;
}

function annotateExtraFiles(
  nodes: readonly CodebaseTreeNode[],
  targetFiles: ReadonlySet<string>,
  openDirs: ReadonlySet<string>,
  gaps: CodebaseLayerGap[],
): readonly CodebaseTreeNode[] {
  return nodes.map((node) => {
    if (node.kind === "dir") {
      if (isCoveredByOpenDir(node.relPath, openDirs)) return node;
      return {
        ...node,
        children: annotateExtraFiles(
          node.children,
          targetFiles,
          openDirs,
          gaps,
        ),
      };
    }
    if (
      !targetFiles.has(node.relPath) &&
      !isCoveredByOpenDir(node.relPath, openDirs)
    ) {
      const msg =
        "Not in target layout (extra / legacy file to migrate or remove)";
      gaps.push({
        kind: "extra",
        nodeKind: "file",
        relPath: node.relPath,
        message: msg,
      });
      return {
        ...node,
        gaps: [...node.gaps, msg],
      };
    }
    return node;
  });
}

/**
 * Pure domain evaluation comparing scanned layer trees against optional target layout specs.
 */
export function evaluateCodebaseLayout(
  config: CodebaseExplorerConfig,
  scannedByLayerId: Readonly<Record<string, readonly CodebaseTreeNode[]>>,
  configPath?: string,
): CodebaseExplorerReport {
  const layers: CodebaseLayerReport[] = config.layers.map((layer) => {
    const rawChildren = scannedByLayerId[layer.id] ?? [];
    const relPath = layer.path.replace(/\/+$/, "");
    const hasTarget = Array.isArray(layer.target) && layer.target.length > 0;

    if (!hasTarget) {
      return {
        id: layer.id,
        name: layer.id,
        label: layer.label,
        relPath,
        description: layer.description,
        ...(layer.pageSlug ? { pageSlug: layer.pageSlug } : {}),
        hasTarget: false,
        aligned: true,
        gaps: [],
        children: rawChildren,
        targetChildren: [],
      };
    }

    const currentDirs = new Set<string>();
    const currentFiles = new Set<string>();
    collectCurrentPaths(rawChildren, currentDirs, currentFiles);

    const targetFiles = new Set<string>();
    const openDirs = new Set<string>();
    const layerGaps: CodebaseLayerGap[] = [];

    const targetChildren = buildTargetTree(
      layer.target ?? [],
      relPath,
      currentDirs,
      currentFiles,
      targetFiles,
      openDirs,
      layerGaps,
    );

    const children = annotateExtraFiles(
      rawChildren,
      targetFiles,
      openDirs,
      layerGaps,
    );

    return {
      id: layer.id,
      name: layer.id,
      label: layer.label,
      relPath,
      description: layer.description,
      ...(layer.pageSlug ? { pageSlug: layer.pageSlug } : {}),
      hasTarget: true,
      aligned: layerGaps.length === 0,
      gaps: layerGaps,
      children,
      targetChildren,
    };
  });

  return {
    configured: true,
    ...(configPath ? { configPath } : {}),
    root: config.root,
    layers,
  };
}
