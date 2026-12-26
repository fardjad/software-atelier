import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { startAtelierServer } from "./infrastructure/web/server.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

async function startWorkspace() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-live-"));
  const open = () => {
    const events = new InMemoryEventBus();
    const repo = new FilesystemWorkspaceRepository(
      dir,
      BUILTIN_PLAYBOOK_BUNDLES,
    );
    const service = new AtelierService(repo, events, {
      playbooks: BUILTIN_PLAYBOOK_BUNDLES,
    });
    return { events, service };
  };
  const { events, service } = open();
  const { server, close } = await startAtelierServer({
    service,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  return {
    dir,
    events,
    url: server.url,
    agent: open().service,
    stop: async () => {
      await close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test("the server announces changes written by another process, and reading causes none", async () => {
  const { agent, events, url, stop } = await startWorkspace();
  let announced = 0;
  events.subscribe(() => announced++);
  const announcedAfter = async (fn: () => Promise<unknown>) => {
    await Bun.sleep(300);
    announced = 0;
    await fn();
    await Bun.sleep(300);
    return announced;
  };

  try {
    // Refreshing the browser must not trigger another refresh.
    expect(
      await announcedAfter(() => fetch(new URL("/api/snapshot", url))),
    ).toBe(0);

    const page = { slug: "p", phase: "discover", title: "P", summary: "" };
    expect(
      await announcedAfter(() => agent.upsertPage({ ...page, body: "one" })),
    ).toBeGreaterThan(0);
    const { id } = await agent.emitSignal({
      mode: "single",
      items: [{ action: "comment", message: "Fix this" }],
    });
    expect(
      await announcedAfter(() => agent.claimNextPendingSignal()),
    ).toBeGreaterThan(0);
    expect(
      await announcedAfter(() => agent.acknowledgeSignal(id, "done")),
    ).toBeGreaterThan(0);
  } finally {
    await stop();
  }
}, 20_000);

test("editing a client extension rebuilds it, and a broken edit keeps the last build", async () => {
  const { dir, events, url, stop } = await startWorkspace();
  let reloads = 0;
  events.subscribe((ev) => {
    if (ev.type === "hmr-reload") reloads++;
  });
  const extension = join(dir, "extensions/demo/client.tsx");
  const save = (label: string) =>
    Bun.write(
      extension,
      `export default { blocks: { demo: () => <p>${label}</p> } };`,
    );
  const reloaded = async (count: number) => {
    const deadline = Date.now() + 15_000;
    while (reloads < count && Date.now() < deadline) await Bun.sleep(50);
    expect(reloads).toBe(count);
  };
  const servedClient = async () =>
    (await fetch(new URL("/assets/client.js", url))).text();

  try {
    await mkdir(join(dir, "extensions/demo"), { recursive: true });
    await save("first-label");
    await reloaded(1);
    expect(await servedClient()).toContain("first-label");

    await Bun.write(extension, "export default {{{");
    await Bun.sleep(1500);
    expect(reloads).toBe(1);
    expect(await servedClient()).toContain("first-label");

    await save("second-label");
    await reloaded(2);
    expect(await servedClient()).toContain("second-label");
  } finally {
    await stop();
  }
}, 40_000);
