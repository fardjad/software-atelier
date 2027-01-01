/**
 * Builds the browser code of an extension in memory, as far as the web app can tell: the code of
 * its entry is in the result, and a mistake or a missing file stops it. `test/real/` uses Bun.
 */
import { dirname } from "node:path";
import {
  type BuildForBrowser,
  wordsIn,
} from "../../src/infrastructure/adapters/extensions/build-for-browser.ts";
import { BROWSER_RUNTIME } from "../../src/infrastructure/adapters/extensions/extension-code.ts";
import { importsIn } from "../../src/infrastructure/adapters/extensions/imports.ts";
import { testDisk } from "./memory-disk.ts";

export const playedBuild: BuildForBrowser = async (start, { clientEntry }) => {
  if (!clientEntry) throw new Error("It has no browser code.");
  const text = testDisk.readNow(clientEntry);
  const js = new Bun.Transpiler({ loader: "tsx" }).transformSync(text);
  for (const { path } of importsIn(clientEntry, () => text)) {
    if (Object.hasOwn(BROWSER_RUNTIME, path)) continue;
    testDisk.findModule(dirname(clientEntry), path);
  }
  return { js: `${start}${js}`, words: [...wordsIn(text)] };
};
