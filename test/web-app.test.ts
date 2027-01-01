import { afterEach, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { Disk } from "../src/infrastructure/adapters/persistence/disk.ts";
import {
  type AtelierCode,
  compareWebAppCode,
} from "../src/infrastructure/shared/code-version.ts";
import { findWebApp } from "../src/infrastructure/shared/find-web-app.ts";
import { webAppAddressFile } from "../src/infrastructure/shared/web-app.ts";
import { bindWebApp } from "../src/infrastructure/web-server/web-app-registration.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { testDisk } from "./support/memory-disk.ts";
import { signInTo } from "./support/signed-in.ts";
import { startWebAppOfSam } from "./support/web-app.ts";
import { newWorkspace, repositoryOf, savedFile } from "./support/workspace.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});

async function prepareWebApp(workspaceDir: string, playbookId?: string) {
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(repositoryOf(workspaceDir), events);
  const initiative = await useCases.manageInitiatives.createInitiative({
    title: "A workspace",
    ...(playbookId ? { playbookId } : {}),
  });
  const open = async () => {
    const web = await startWebAppOfSam({
      workspaceDir,
      events,
      useCases,
      port: 0,
      selfDev: false,
      assetsDir: workspaceDir,
    });
    cleanups.push(web.close);
    return web;
  };
  return { initiative, open };
}

test("tries the next free port only when no port was specified", async () => {
  const bind = (port: number) =>
    Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response() });
  const first = bind(0);
  cleanups.push(() => first.stop(true));
  const port = first.port ?? 0;
  expect(() => bindWebApp(port, bind)).toThrow(/in use/i);
  const attempts: number[] = [];
  const second = bindWebApp(
    undefined,
    (next) => {
      attempts.push(next);
      return bind(next);
    },
    port,
  );
  cleanups.push(() => second.stop(true));
  expect(second.port).toBeGreaterThan(port);
  expect(attempts.at(-1)).toBe(second.port);
  expect(attempts.every((next, index) => next === port + index)).toBe(true);
});

test("reserves one web app per workspace and ignores old or copied addresses", async () => {
  const workspace = newWorkspace();
  const alias = join(dirname(workspace), "alias");
  const copied = newWorkspace();
  const primary = await prepareWebApp(workspace);
  const other = await prepareWebApp(copied);
  /** With a link to the workspace. */
  const linked: Disk = {
    ...testDisk,
    realPath: (path) => testDisk.realPath(path === alias ? workspace : path),
  };

  const web = await primary.open();
  expect(await findWebApp(alias, linked)).toMatchObject({
    url: web.server.url.origin,
    workspace,
  });
  await expect(primary.open()).rejects.toThrow(/already runs/);
  const address = await testDisk.read(webAppAddressFile(workspace));
  await signInTo(copied);
  await testDisk.write(webAppAddressFile(copied), address);
  expect(await findWebApp(copied, testDisk)).toBeNull();
  const second = await other.open();
  expect(await findWebApp(copied, testDisk)).toMatchObject({
    url: second.server.url.origin,
  });

  await web.close();
  expect(testDisk.kind(webAppAddressFile(workspace))).toBeNull();
  await testDisk.write(webAppAddressFile(workspace), address);
  expect(await findWebApp(workspace, testDisk)).toBeNull();
  const restarted = await primary.open();
  expect(await findWebApp(workspace, testDisk)).toMatchObject({
    url: restarted.server.url.origin,
  });
});

test("the saved address of another machine is not asked", async () => {
  const workspace = newWorkspace();
  let asked = 0;
  const elsewhere = Bun.serve({
    hostname: "atelier.example.com",
    port: 0,
    fetch: () => {
      asked++;
      return Response.json({});
    },
  });
  cleanups.push(() => elsewhere.stop(true));
  const address = webAppAddressFile(workspace);
  await testDisk.makeFolder(dirname(address));
  const url = elsewhere.url.origin;
  await testDisk.write(address, JSON.stringify({ url }));
  expect(await findWebApp(workspace, testDisk)).toBeNull();
  expect(asked).toBe(0);
});

test("an open web app reads the current declarative phases and templates", async () => {
  const dir = newWorkspace();
  const manifest = savedFile(
    dir,
    ...["extensions", "meeting-notes", "playbook.yaml"],
  );
  const yaml = await Bun.file(
    join(import.meta.dir, "support/example-playbook/playbook.yaml"),
  ).text();
  await manifest.write(yaml);
  const { initiative, open } = await prepareWebApp(dir, "meeting-notes");
  const { server, fetch } = await open();
  const base = `${server.url.origin}/api/initiatives/${initiative.id}/playbooks/meeting-notes`;
  const read = async (route: string) => {
    const response = await fetch(`${base}/${route}`);
    expect(response.ok).toBe(true);
    return response.json();
  };
  expect(await read("phases")).toMatchObject({
    phases: [{ label: "Prepare" }, { label: "Follow up" }],
  });
  expect(await read("templates")).toMatchObject({
    templates: [{ label: "Topic" }],
  });
  await manifest.write(
    yaml
      .replace("label: Prepare", "label: Get ready")
      .replace("label: Topic", "label: Agenda item"),
  );
  expect(await read("phases")).toMatchObject({
    phases: [{ label: "Get ready" }, { label: "Follow up" }],
  });
  expect(await read("templates")).toMatchObject({
    templates: [{ label: "Agenda item" }],
  });
});

/** A copy of Atelier whose only file has this hash. */
const install = (
  folder: string,
  version: string,
  hash: string,
  changed = false,
): AtelierCode => ({
  folder,
  version,
  files: { "src/bin.ts": hash },
  fingerprint: hash,
  keyOf: (path) => path,
  changed: () => changed,
});

test.each([
  ["the same code", install("/b", "1.2.0", "x"), null, undefined],
  ["an older release", install("/b", "1.1.0", "x"), "caller", "older code"],
  ["a newer release", install("/b", "1.3.0", "x"), "web-app", "Restart it"],
  [
    "code that changed since it started",
    install("/b", "1.2.0", "x", true),
    "caller",
    "older code",
  ],
  [
    "a copy of the same release with other code",
    install("/b", "1.2.0", "y"),
    "unknown",
    "The web app (/a) and this command (/b) run different copies",
  ],
])("a command with %s knows which one is older", (_, caller, older, text) => {
  const { folder, version, files } = install("/a", "1.2.0", "x");
  const found = compareWebAppCode(
    { folder, version, files, changed: false },
    caller,
  );
  expect<string | null>(found.older).toBe(older);
  if (found.older && text) expect(found.message).toContain(text);
});
