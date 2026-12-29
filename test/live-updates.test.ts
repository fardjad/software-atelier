import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { startAtelierServer } from "../src/infrastructure/web-server/server.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";

async function startWorkspace() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-live-"));
  const open = () => {
    const events = new InMemoryEventBus();
    const repo = new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES);
    const useCases = createTestUseCases(repo, events);
    return { events, useCases };
  };
  const { events, useCases } = open();
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const { server, close } = await startAtelierServer({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  return {
    dir,
    events,
    url: server.url,
    agent: open().useCases,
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
      await announcedAfter(() => fetch(new URL("/api/initiatives/a", url))),
    ).toBe(0);

    const page = { slug: "p", phase: "discover", title: "P", summary: "" };
    expect(
      await announcedAfter(() =>
        agent.savePage.upsertPage({ ...page, body: "one" }),
      ),
    ).toBeGreaterThan(0);
    const { id } = await agent.sendSignal.send({
      tasks: [{ action: "comment", message: "Fix this" }],
    });
    expect(
      await announcedAfter(() => agent.claimTasks.claimNext()),
    ).toBeGreaterThan(0);
    expect(
      await announcedAfter(() => agent.finishTasks.finishSignal(id, "done")),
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

test("tells every open tab about a change, but no other website", async () => {
  const { url, events, stop } = await startWorkspace();
  const socketUrl = new URL("/api/events", url).href.replace("http", "ws");
  const open = async (origin: string) => {
    const messages: { readonly type: string }[] = [];
    const ws = new WebSocket(socketUrl, {
      headers: { origin },
    } as unknown as string[]);
    ws.onmessage = (m) => messages.push(JSON.parse(String(m.data)));
    await new Promise((done) => {
      ws.onopen = done;
      ws.onclose = done;
    });
    return { ws, messages };
  };
  try {
    // Browsers allow six connections of other kinds, so a stream blocked the seventh tab.
    const tabs = await Promise.all(
      Array.from({ length: 8 }, () => open(url.origin)),
    );
    const other = await open("https://example.com");
    expect(other.ws.readyState).toBe(WebSocket.CLOSED);
    events.publish({ type: "hmr-reload", at: "now" });
    const end = Date.now() + 3000;
    while (
      Date.now() < end &&
      !tabs.every((t) => t.messages.some((m) => m.type === "hmr-reload"))
    ) {
      await Bun.sleep(10);
    }
    for (const { ws, messages } of tabs) {
      expect(messages[0]?.type).toBe("connected");
      expect(messages.map((m) => m.type)).toContain("hmr-reload");
      ws.close();
    }
    expect(other.messages).toEqual([]);
    expect((await fetch(new URL("/api/events", url))).status).toBe(426);
  } finally {
    await stop();
  }
});
