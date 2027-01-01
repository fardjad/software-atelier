/**
 * Builds the browser code of the extensions that somebody allowed. It is separate from the code of
 * Atelier, and shares React and Atelier with it at runtime.
 */
import { readFileSync, realpathSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { compile } from "tailwindcss";
import type { ExtensionApprovals } from "../../shared/extension-approvals.ts";
import { getEmbeddedAssets } from "../embedded-assets.ts";
import { skillRoot } from "../prebuilt-client.ts";
import { discoverWorkspaceExtensions } from "./discover.ts";
import { BROWSER_RUNTIME, isAtelierFile, packageOf } from "./extension-code.ts";
import {
  packageFolder,
  packageNameOf,
  resolveImport,
  usesMacros,
} from "./imports.ts";
import { hiddenImportText, MACRO_TEXT } from "./run-allowed-code.ts";
import {
  type ClientExtension,
  listClientExtensions,
} from "./workspace-extensions.ts";

export interface ExtensionBundle {
  readonly js: string;
  readonly css: string;
}

export interface BuildExtensionsOptions {
  readonly workspaceDir: string;
  /** The code of Atelier for the browser, because its styles have to be in one order with these. */
  readonly clientJs: string;
  readonly production?: boolean;
  /** What is allowed on this machine, unless a test or a trial program says something else. */
  readonly approvals?: ExtensionApprovals;
}

/** The code of one extension. */
interface Built {
  /** Changes with everything that the code was made from. */
  readonly version: string;
  readonly js: string;
  /** Words in its code that can be classes of Tailwind. */
  readonly words: readonly string[];
}

/** Builds them all, and fails if one cannot be built. Null if there is nothing to show. */
export async function buildExtensions(
  options: BuildExtensionsOptions,
): Promise<ExtensionBundle | null> {
  const { workspaceDir, approvals, production = false } = options;
  const extensions = await listClientExtensions(workspaceDir, approvals);
  const built: Built[] = [];
  for (const extension of extensions) {
    built.push(await buildOne(extension, production));
  }
  return bundle(built, options.clientJs);
}

/**
 * Keeps the bundle of a running web app. While an extension waits after a change, or has a
 * mistake, tabs get the code that was allowed before.
 */
export function keepExtensionBundle(
  options: Omit<BuildExtensionsOptions, "clientJs">,
  report: (folder: string, error: unknown) => void,
): (clientJs: string) => Promise<ExtensionBundle | null> {
  const { workspaceDir, approvals, production = false } = options;
  const kept = new Map<string, Built>();
  return async (clientJs) => {
    const there = discoverWorkspaceExtensions(workspaceDir).entries;
    for (const folder of kept.keys()) {
      const entry = there.find((e) => e.folder === folder);
      if (!entry?.clientModule) kept.delete(folder);
    }
    for (const next of await listClientExtensions(workspaceDir, approvals)) {
      const { folder } = next.extension;
      if (kept.get(folder)?.version === versionOf(next)) continue;
      try {
        kept.set(folder, await buildOne(next, production));
      } catch (error) {
        report(folder, error);
      }
    }
    const inOrder = [...kept].sort(([a], [b]) => (a < b ? -1 : 1));
    return bundle(
      inOrder.map(([, built]) => built),
      clientJs,
    );
  };
}

const registrationOf = ({ id, playbookId }: ClientExtension): string =>
  JSON.stringify({ id, ...(playbookId ? { playbookId } : {}) });

const versionOf = (extension: ClientExtension): string =>
  `${extension.code.digest} ${registrationOf(extension)}`;

async function buildOne(
  client: ClientExtension,
  production: boolean,
): Promise<Built> {
  const { code } = client;
  const folder = await realpath(await mkdtemp(join(tmpdir(), "atelier-ext-")));
  /** Of Tailwind, perhaps. */
  const words = new Set<string>();
  try {
    const entry = join(folder, "entry.ts");
    await Bun.write(
      entry,
      [
        'import { registerPlaybookClient } from "software-atelier/client";',
        `import * as extension from ${JSON.stringify(code.clientEntry)};`,
        `registerPlaybookClient(${registrationOf(client)}, extension.default ?? extension);`,
        "",
      ].join("\n"),
    );
    const result = await Bun.build({
      entrypoints: [entry],
      target: "browser",
      // Two extensions can use the same names.
      format: "iife",
      minify: production,
      throw: false,
      plugins: [runtimePlugin, onlyAllowed(entry, code.files, words)],
    });
    const js = await result.outputs[0]?.text();
    if (!result.success || js === undefined) {
      throw new Error(result.logs.map((log) => log.message).join("\n"));
    }
    return {
      version: versionOf(client),
      // A mistake in one extension does not stop the others.
      js: `try {\n${js}\n} catch (error) {\n  console.error(${JSON.stringify(`[atelier] The browser code of the extension "${client.id}" failed:`)}, error);\n}\n`,
      words: [...words],
    };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Gives an extension the same React and Atelier as the web app, which are in the browser already. */
const runtimePlugin: Bun.BunPlugin = {
  name: "atelier-runtime",
  setup(build) {
    const namespace = "atelier-runtime";
    build.onResolve(
      { filter: /^(react|react-dom|software-atelier)(\/|$)/ },
      ({ path }) =>
        Object.hasOwn(BROWSER_RUNTIME, path) ? { path, namespace } : null,
    );
    // A CommonJS module, because its names do not have to be known when it is built.
    build.onLoad({ filter: /.*/, namespace }, ({ path }) => ({
      contents: `
const own = globalThis.__ATELIER_RUNTIME__?.${BROWSER_RUNTIME[path]};
if (!own) throw new Error(${JSON.stringify(`Atelier has not loaded "${path}" yet.`)});
module.exports = own;
${path === "react/jsx-dev-runtime" ? "module.exports = { ...own, jsxDEV: own.jsxDEV ?? own.jsx };" : ""}`,
      loader: "js",
    }));
  },
};

/**
 * Lets a build read only what somebody allowed, in the state in which they allowed it, and what
 * came with Atelier, such as its icons for an extension that installed no own ones.
 */
function onlyAllowed(
  entry: string,
  files: ReadonlyMap<string, string>,
  words: Set<string>,
): Bun.BunPlugin {
  /** The folders of these packages. They can be beside Atelier and not below it. */
  const ofAtelier = new Set<string>();
  const isOfAtelier = (path: string) =>
    isAtelierFile(path) || ofAtelier.has(packageOf(path) ?? "");
  const add = (name: string, from: string) => {
    const folder = packageFolder(name, from);
    if (folder) ofAtelier.add(realpathSync(folder));
  };
  return {
    name: "atelier-allowed-files",
    setup(build) {
      build.onResolve({ filter: /^[^./#]/ }, ({ path, importer }) => {
        const name = packageNameOf(path);
        if (!name) return undefined;
        if (ofAtelier.has(packageOf(importer) ?? "")) {
          add(name, dirname(importer));
          return undefined;
        }
        if (getEmbeddedAssets() || resolveImport(path, dirname(importer))) {
          return undefined;
        }
        const found = resolveImport(path, skillRoot);
        if (!found) return undefined;
        add(name, skillRoot);
        return { path: found };
      });
      build.onLoad({ filter: /.*/ }, ({ path, loader }) => {
        if (path === entry) return undefined;
        const hash = files.get(path);
        if (hash === undefined) {
          if (isOfAtelier(path)) return undefined;
          throw new Error(hiddenImportText(path));
        }
        const contents = readFileSync(path);
        if (Bun.CryptoHasher.hash("sha256", contents, "hex") !== hash) {
          throw new Error(`${path} changed after Atelier looked at it.`);
        }
        const text = contents.toString();
        if (usesMacros(path, text)) throw new Error(MACRO_TEXT);
        if (SOURCES.has(extname(path)) && !packageOf(path)) {
          for (const word of wordsIn(text)) words.add(word);
        }
        return { contents, loader };
      });
    },
  };
}

const SOURCES: ReadonlySet<string> = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".html",
]);

/** Everything in a text that could be a class. Tailwind ignores what is none. */
function wordsIn(source: string): ReadonlySet<string> {
  const words = new Set<string>();
  for (const [word] of source.matchAll(/[^\s"'`<>{};,]+/g)) {
    if (word.length > 200) continue;
    words.add(word);
    words.add(word.replace(/^[([{]+|[)\]}.,;]+$/g, ""));
  }
  return words;
}

let lastClient:
  | { readonly js: string; words: ReadonlySet<string>; classes?: true }
  | undefined;
/** The app itself is large, and stays the same while extensions change. */
function wordsInClient(js: string): NonNullable<typeof lastClient> {
  if (lastClient?.js !== js) lastClient = { js, words: wordsIn(js) };
  return lastClient;
}

/** The names of the classes in styles, without the escapes of CSS. */
const classesIn = (css: string): ReadonlySet<string> =>
  new Set(
    [...css.matchAll(/\.((?:\\[0-9a-f]{1,6} |\\.|[\w-]|[^\0-\x7f])+)/gi)].map(
      ([, name = ""]) =>
        name.replace(/\\(?:([0-9a-f]{1,6}) |(.))/gi, (_, hex, char) =>
          hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : char,
        ),
    ),
  );

/**
 * The styles have the classes of Atelier too. They come after its own, and a class such as
 * `md:p-4` only works if it is behind `p-2`.
 */
async function bundle(
  built: readonly Built[],
  clientJs: string,
): Promise<ExtensionBundle | null> {
  if (built.length === 0) return null;
  const client = wordsInClient(clientJs);
  const words = new Set(client.words);
  for (const one of built) for (const word of one.words) words.add(word);
  const embedded = getEmbeddedAssets();
  const sheet = (name: "theme" | "utilities"): Promise<string> =>
    Bun.file(
      Bun.resolveSync(`tailwindcss/${name}.css`, import.meta.dir),
    ).text();
  const sheets: Readonly<Record<string, string>> = {
    "tailwindcss/theme.css":
      embedded?.tailwindThemeCss ?? (await sheet("theme")),
    "tailwindcss/utilities.css":
      embedded?.tailwindUtilitiesCss ?? (await sheet("utilities")),
  };
  const compiler = await compile(
    '@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);\n',
    {
      loadStylesheet: async (path, base) => {
        const content = sheets[path];
        if (content === undefined) throw new Error(`Unexpected: ${path}`);
        return { path, base, content };
      },
    },
  );
  const css = compiler.build([...words]);
  if (!client.classes) {
    // Most words are no classes, so the next build does not try them again.
    const classes = classesIn(css);
    client.words = new Set(
      // A name of a variable keeps it in the styles.
      [...client.words].filter((w) => classes.has(w) || w.startsWith("--")),
    );
    client.classes = true;
  }
  return { js: built.map(({ js }) => js).join("\n"), css };
}
