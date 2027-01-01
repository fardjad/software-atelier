/** Whether the web app still runs the code that its extensions have now. */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { extensionAt } from "../src/infrastructure/adapters/extensions/discover.ts";
import {
  captureAtelierCode,
  compareWebAppCode,
} from "../src/infrastructure/shared/code-version.ts";
import { findWebApp } from "../src/infrastructure/shared/find-web-app.ts";
import { trackWebAppCode } from "../src/infrastructure/web-server/web-app-code.ts";
import { allowExtensions } from "./support/allowed-extensions.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { testDisk } from "./support/memory-disk.ts";
import { startWebAppOfSam } from "./support/web-app.ts";
import { newWorkspace, repositoryOf, savedFile } from "./support/workspace.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});

test("reports changes to an extension and its imported package", async () => {
  const dir = newWorkspace();
  const extension = ["extensions", "extension-a"];
  const entry = savedFile(dir, ...extension, "server.js");
  const installed = [...extension, "node_modules", "example-package"];
  const dependency = savedFile(dir, ...installed, "index.js");
  const module = `export function registerRoutes({ router }) {
    router.get("/probe", async (c) => c.json({ value: (await import("example-package")).value }));
  }`;
  await entry.write(module);
  await savedFile(dir, ...installed, "package.json").write(
    '{"name":"example-package","main":"index.js"}',
  );
  await dependency.write('export const value = "old";');
  await allowExtensions(dir);
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(repositoryOf(dir), events);
  const initiative = await useCases.manageInitiatives.createInitiative({
    title: "A workspace",
  });
  const { server, fetch, close } = await startWebAppOfSam({
    workspaceDir: dir,
    events,
    useCases,
    port: 0,
    selfDev: false,
    assetsDir: dir,
  });
  cleanups.push(close);
  const status = async () => (await findWebApp(dir, testDisk))?.code;
  const caller = captureAtelierCode();
  expect(await status()).toMatchObject({ changed: false });
  await entry.write(`${module}\nexport const removed = true;`);
  expect(await status()).toMatchObject({ changed: true });
  await entry.write(module);
  expect(await status()).toMatchObject({ changed: false });
  const result = await fetch(
    `${server.url.origin}/api/initiatives/${initiative.id}/extensions/extension-a/probe`,
  );
  expect(await result.json()).toEqual({ value: "old" });
  await dependency.write('export const value = "new";');
  const changedPackage = await status();
  expect(changedPackage?.changed).toBe(true);
  expect(
    changedPackage && compareWebAppCode(changedPackage, caller).older,
  ).toBe("web-app");
  await dependency.write('export const value = "old";');
  // One that nobody allowed yet is no code of the web app.
  const another = ["extensions", "another-extension"];
  await savedFile(dir, ...another, "playbook.yaml").write("name: Another");
  expect(await status()).toMatchObject({ changed: false });
  await savedFile(dir, ...another, "server.js").write(
    "export const operations = [];",
  );
  expect(await status()).toMatchObject({ changed: false });
  // Atelier would take this file instead.
  await savedFile(dir, ...extension, "server.ts").write(module);
  expect(await status()).toMatchObject({ changed: true });
  await testDisk.unlink(join(dir, ...extension, "server.ts"));
  expect(await status()).toMatchObject({ changed: false });
  await testDisk.unlink(join(dir, ...extension, "server.js"));
  expect(await status()).toMatchObject({ changed: true });
});

const BROKEN = "export const value = ;";
const FIXED = 'export const value = "fixed";';

test.each([
  // Where the extension is, what it imports, the file with the mistake, and what it says at first.
  ["a file beside it", "./helper.js", "helper.js", BROKEN],
  ["a file that is not there yet", "./helper.js", "helper.js", undefined],
  ["a file outside its folder", "../../lib/x.js", "../../lib/x.js", BROKEN],
  ["a file that a file imports", "./first.js", "second.js", BROKEN],
  ["a package", "broken-package", "node_modules/broken-package/a.js", BROKEN],
  ["a file that JSX in .js imports", "./view.js", "helper.js", BROKEN],
  ["an import of its own package", "#helper", "helper.js", BROKEN],
  ["its own package by name", "failed-extension", "helper.js", BROKEN],
  [
    "a package that is not installed yet",
    "late-package",
    "node_modules/late-package/index.js",
    undefined,
  ],
])("notices the fix of an extension that failed on %s", async (_, ...rest) => {
  const [specifier, file, before] = rest;
  const dir = newWorkspace();
  const extension = join(dir, "extensions", "failed");
  const save = (name: string, text: string) =>
    savedFile(dir, "extensions", "failed", name).write(text);
  await save(
    "server.js",
    `import { value } from "${specifier}";\nexport const operations = [value];`,
  );
  await save("first.js", 'export * from "./second.js";');
  await save(
    "view.js",
    'export { value } from "./helper.js";\nexport const view = <div />;',
  );
  await save(
    "package.json",
    '{"name":"failed-extension","imports":{"#helper":"./helper.js"},"exports":"./helper.js"}',
  );
  if (specifier === "broken-package") {
    await save(
      "node_modules/broken-package/package.json",
      '{"name":"broken-package","main":"a.js"}',
    );
  }
  if (before !== undefined) await save(file, before);
  const code = trackWebAppCode(dir, captureAtelierCode(), { disk: testDisk });
  code.addExtension(extensionAt(extension, testDisk));
  expect(code.status().changed).toBe(false);
  if (specifier === "late-package") {
    await save(
      "node_modules/late-package/package.json",
      '{"name":"late-package","main":"index.js"}',
    );
  }
  await save(file, FIXED);
  expect(code.status().changed).toBe(true);
});
