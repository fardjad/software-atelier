/**
 * Builds the browser code of the extensions that somebody allowed. It is separate from the code of
 * Atelier, and shares React and Atelier with it at runtime.
 */
import { compile } from "tailwindcss";
import type { ExtensionApprovals } from "../../shared/extension-approvals.ts";
import { getEmbeddedAssets } from "../embedded-assets.ts";
import {
  type BrowserCode,
  type BuildForBrowser,
  buildForBrowser,
  wordsIn,
} from "./build-for-browser.ts";
import { discoverWorkspaceExtensions } from "./discover.ts";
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
interface Built extends BrowserCode {
  /** Changes with everything that the code was made from. */
  readonly version: string;
}

/** Builds them all, and fails if one cannot be built. Null if there is nothing to show. */
export async function buildExtensions(
  options: BuildExtensionsOptions,
): Promise<ExtensionBundle | null> {
  const { workspaceDir, approvals, production = false } = options;
  const extensions = await listClientExtensions(workspaceDir, approvals);
  const built: Built[] = [];
  for (const extension of extensions) {
    built.push(await buildOne(extension, production, approvals?.build));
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
    const there = discoverWorkspaceExtensions(
      workspaceDir,
      approvals?.disk,
    ).entries;
    for (const folder of kept.keys()) {
      const entry = there.find((e) => e.folder === folder);
      if (!entry?.clientModule) kept.delete(folder);
    }
    for (const next of await listClientExtensions(workspaceDir, approvals)) {
      const { folder } = next.extension;
      if (kept.get(folder)?.version === versionOf(next)) continue;
      try {
        kept.set(folder, await buildOne(next, production, approvals?.build));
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
  build: BuildForBrowser = buildForBrowser,
): Promise<Built> {
  const { code } = client;
  const start = [
    'import { registerPlaybookClient } from "software-atelier/client";',
    `import * as extension from ${JSON.stringify(code.clientEntry)};`,
    `registerPlaybookClient(${registrationOf(client)}, extension.default ?? extension);`,
    "",
  ].join("\n");
  const { js, words } = await build(start, code, { production });
  return {
    version: versionOf(client),
    // A mistake in one extension does not stop the others.
    js: `try {\n${js}\n} catch (error) {\n  console.error(${JSON.stringify(`[atelier] The browser code of the extension "${client.id}" failed:`)}, error);\n}\n`,
    words,
  };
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
