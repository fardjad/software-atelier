import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { startAtelierServer } from "./infrastructure/web/server.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

test("the server announces changes written by another process, and reading causes none", async () => {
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
  const agent = open().service;
  const { server, close } = await startAtelierServer({
    service,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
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
      await announcedAfter(() => fetch(new URL("/api/snapshot", server.url))),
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
    await close();
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);
