/** What Bun does for the browser code of an extension. Only this file asks it to build some. */
import { dirname, extname } from "node:path";
import { getEmbeddedAssets } from "../embedded-assets.ts";
import { DISK } from "../persistence/disk.ts";
import { skillRoot } from "../prebuilt-client.ts";
import {
  BROWSER_RUNTIME,
  type ExtensionCode,
  isAtelierFile,
  packageOf,
} from "./extension-code.ts";
import {
  packageFolder,
  packageNameOf,
  resolveImport,
  usesMacros,
} from "./imports.ts";
import { hiddenImportText, MACRO_TEXT } from "./run-allowed-code.ts";

export interface BrowserCode {
  readonly js: string;
  /** Words in its code that can be classes of Tailwind. */
  readonly words: readonly string[];
}

/**
 * Builds one file for the browser. `start` is the code that it starts with, and imports the
 * extension. Fails if it needs a file that is not in `code`, or that is different there.
 */
export type BuildForBrowser = (
  start: string,
  code: ExtensionCode,
  options: { readonly production: boolean },
) => Promise<BrowserCode>;

export const buildForBrowser: BuildForBrowser = async (
  start,
  code,
  { production },
) => {
  const words = new Set<string>();
  const result = await Bun.build({
    entrypoints: [START],
    target: "browser",
    // Two extensions can use the same names.
    format: "iife",
    minify: production,
    throw: false,
    plugins: [
      startPlugin(start),
      runtimePlugin,
      onlyAllowed(code.files, words),
    ],
  });
  const js = await result.outputs[0]?.text();
  if (!result.success || js === undefined) {
    throw new Error(result.logs.map((log) => log.message).join("\n"));
  }
  return { js, words: [...words] };
};

const START = "atelier-start";

/** No file has the code that it starts with. */
const startPlugin = (contents: string): Bun.BunPlugin => ({
  name: START,
  setup(build) {
    build.onResolve({ filter: /^atelier-start$/ }, () => ({
      path: START,
      namespace: START,
    }));
    build.onLoad({ filter: /.*/, namespace: START }, () => ({
      contents,
      loader: "ts",
    }));
  },
});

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
  files: ReadonlyMap<string, string>,
  words: Set<string>,
): Bun.BunPlugin {
  /** The folders of these packages. They can be beside Atelier and not below it. */
  const ofAtelier = new Set<string>();
  const isOfAtelier = (path: string) =>
    isAtelierFile(path) || ofAtelier.has(packageOf(path) ?? "");
  const add = (name: string, from: string) => {
    const folder = packageFolder(DISK, name, from);
    if (folder) ofAtelier.add(DISK.realPathNow(folder));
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
        if (
          getEmbeddedAssets() ||
          resolveImport(DISK, path, dirname(importer))
        ) {
          return undefined;
        }
        const found = resolveImport(DISK, path, skillRoot);
        if (!found) return undefined;
        add(name, skillRoot);
        return { path: found };
      });
      build.onLoad({ filter: /.*/ }, ({ path, loader }) => {
        const hash = files.get(path);
        if (hash === undefined) {
          if (isOfAtelier(path)) return undefined;
          throw new Error(hiddenImportText(path));
        }
        const contents = DISK.readBytesNow(path);
        if (Bun.CryptoHasher.hash("sha256", contents, "hex") !== hash) {
          throw new Error(`${path} changed after Atelier looked at it.`);
        }
        const text = new TextDecoder().decode(contents);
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
export function wordsIn(source: string): ReadonlySet<string> {
  const words = new Set<string>();
  for (const [word] of source.matchAll(/[^\s"'`<>{};,]+/g)) {
    if (word.length > 200) continue;
    words.add(word);
    words.add(word.replace(/^[([{]+|[)\]}.,;]+$/g, ""));
  }
  return words;
}
