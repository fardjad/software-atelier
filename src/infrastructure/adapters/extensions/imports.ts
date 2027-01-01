/** What a file imports, read from its text without running it. */
import { existsSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The files that can contain code, and how Bun reads them. */
export const LOADERS: Readonly<Record<string, "ts" | "tsx" | "js" | "jsx">> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  // Bun allows JSX in `.js`, but not in `.mjs` and `.cjs`.
  ".js": "jsx",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "jsx",
};

/** Without the modules of Bun and Node. Empty for a file that is no code or has a mistake. */
export function importsIn(
  path: string,
  text = () => readFileSync(path, "utf8"),
): readonly Bun.Import[] {
  const loader = LOADERS[extname(path)];
  if (!loader) return [];
  try {
    const code = text();
    // Not `scan`: that one runs the macros of the file.
    const found = new Bun.Transpiler({ loader }).scanImports(code);
    return [...found, ...jsxImports(code)].filter(
      ({ path: name }) =>
        !isBuiltin(name) && name !== "bun" && !name.startsWith("bun:"),
    );
  } catch {
    return [];
  }
}

/** Bun does not list the package that a comment such as `@jsxImportSource preact` names. */
const jsxImports = (code: string): readonly Bun.Import[] =>
  [...code.matchAll(/@jsxImportSource\s+(\S+)/g)].flatMap(([, name]) =>
    jsxRuntimesOf(name ?? ""),
  );

const jsxRuntimesOf = (name: string): readonly Bun.Import[] =>
  ["jsx-runtime", "jsx-dev-runtime"].map((file) => ({
    kind: "import-statement",
    path: `${name}/${file}`,
  }));

/**
 * Whether the file calls a macro, which would run while Bun only builds the code. An import can say
 * that any file is code, so the name of the file does not matter.
 */
export function usesMacros(path: string, text: string): boolean {
  // Bun never runs the macros of a package.
  if (/[\\/]node_modules[\\/]/.test(path)) return false;
  try {
    new Bun.Transpiler({
      loader: LOADERS[extname(path)] ?? "tsx",
      // The types do not know that this turns them off.
      macro: false as unknown as Bun.MacroMap,
      deadCodeElimination: false,
    }).transformSync(text);
    return false;
  } catch (err) {
    return /macros are disabled/i.test(String(err));
  }
}

/** The package that a specifier names, or undefined if it is a path. */
export function packageNameOf(specifier: string): string | undefined {
  // `#name` is an import that the package declares for itself.
  if (/^([.#]|file:)/.test(specifier) || isAbsolute(specifier)) {
    return undefined;
  }
  return specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");
}

/** The folder of an installed package that code in `folder` gets, or the one that it is part of. */
export function packageFolder(
  name: string,
  folder: string,
): string | undefined {
  for (let at = folder; ; at = dirname(at)) {
    const installed = join(at, "node_modules", name);
    if (existsSync(installed)) return installed;
    try {
      const own = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
      if (own?.name === name) return at;
    } catch {
      // No package here, or one that cannot be read.
    }
    if (dirname(at) === at) return undefined;
  }
}

export const hasPackage = (name: string, folder: string): boolean =>
  packageFolder(name, folder) !== undefined;

/** The file that an import names, or undefined if there is none now. */
export function resolveImport(
  specifier: string,
  folder: string,
): string | undefined {
  try {
    if (specifier.startsWith("file:")) return fileURLToPath(specifier);
    const name = packageNameOf(specifier);
    if (name) {
      for (const path of aliasesOf(specifier, folder)) {
        const found = resolvePath(path, folder);
        if (found) return found;
      }
      // Asking Bun for a package that is not there can make it look for it online.
      if (!hasPackage(name, folder)) return undefined;
    }
    return Bun.resolveSync(specifier, folder);
  } catch {
    return undefined;
  }
}

function resolvePath(path: string, folder: string): string | undefined {
  try {
    return Bun.resolveSync(path, folder);
  } catch {
    return undefined;
  }
}

interface Settings {
  readonly path: string;
  readonly jsxImportSource?: string;
  /** Absolute. */
  readonly baseUrl?: string;
  readonly paths: Readonly<Record<string, readonly string[]>>;
  /** Where `paths` start. */
  readonly pathsFrom: string;
}

/** The `tsconfig.json` or `jsconfig.json` that Bun uses for a folder, with those it extends. */
export function settingsFor(folder: string): readonly Settings[] {
  for (let at = folder; ; at = dirname(at)) {
    for (const name of ["tsconfig.json", "jsconfig.json"]) {
      const path = join(at, name);
      if (existsSync(path)) return withBase(path);
    }
    if (dirname(at) === at) return [];
  }
}

interface SavedSettings {
  readonly extends?: string | readonly string[];
  readonly compilerOptions?: {
    readonly baseUrl?: string;
    readonly jsxImportSource?: string;
    readonly paths?: Settings["paths"];
  };
}

function readSettings(path: string): SavedSettings | null {
  try {
    return Bun.JSONC.parse(readFileSync(path, "utf8")) as SavedSettings | null;
  } catch {
    // Bun ignores one that it cannot read as well.
    return null;
  }
}

function withBase(path: string, seen: readonly string[] = []): Settings[] {
  if (seen.includes(path)) return [];
  const saved = readSettings(path);
  const { baseUrl, jsxImportSource, paths = {} } = saved?.compilerOptions ?? {};
  const from = dirname(path);
  const base = baseUrl === undefined ? undefined : resolve(from, baseUrl);
  const bases = [saved?.extends ?? []].flat().flatMap((name) => {
    const found =
      resolvePath(name, from) ??
      resolvePath(`${name}.json`, from) ??
      (packageNameOf(name) ? undefined : resolve(from, name));
    return found && existsSync(found) ? withBase(found, [...seen, path]) : [];
  });
  return [
    {
      path,
      ...(jsxImportSource ? { jsxImportSource } : {}),
      ...(base ? { baseUrl: base } : {}),
      paths,
      pathsFrom: base ?? from,
    },
    ...bases,
  ];
}

/** The imports that the settings of a project add to each file with JSX. */
export const jsxImportsOf = (settings: readonly Settings[]) =>
  settings.flatMap(({ jsxImportSource }) =>
    jsxImportSource ? jsxRuntimesOf(jsxImportSource).map((i) => i.path) : [],
  );

/** Where `paths` and `baseUrl` say that an import can be. */
function aliasesOf(specifier: string, folder: string): readonly string[] {
  return settingsFor(folder).flatMap(({ baseUrl, paths, pathsFrom }) => [
    ...Object.entries(paths).flatMap(([pattern, targets]) => {
      const [start = "", end] = pattern.split("*");
      if (end === undefined) {
        return pattern === specifier
          ? targets.map((to) => resolve(pathsFrom, to))
          : [];
      }
      if (
        specifier.length < start.length + end.length ||
        !specifier.startsWith(start) ||
        !specifier.endsWith(end)
      ) {
        return [];
      }
      const rest = specifier.slice(start.length, specifier.length - end.length);
      return targets.map((to) => resolve(pathsFrom, to.replace("*", rest)));
    }),
    ...(baseUrl ? [resolve(baseUrl, specifier)] : []),
  ]);
}
