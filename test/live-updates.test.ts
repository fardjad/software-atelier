import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import type { ExtensionsAnswer } from "../src/infrastructure/protocol/extensions.ts";
import { keyMessage } from "../src/infrastructure/protocol/hub-codes.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { allowExtensions } from "./support/allowed-extensions.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { PATIENCE_MS } from "./support/patience.ts";
import { asSam, signInTo } from "./support/signed-in.ts";
import { testTimers } from "./support/timers.ts";
import { startWebAppOfSam } from "./support/web-app.ts";

afterEach(() => void setSystemTime());

async function startWorkspace() {
  const timers = testTimers();
  const dir = await mkdtemp(join(tmpdir(), "atelier-live-"));
  const open = () => {
    const events = new InMemoryEventBus();
    const repo = new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES);
    const useCases = createTestUseCases(repo, events);
    return { events, useCases };
  };
  const { events, useCases } = open();
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const { server, close, fetch } = await startWebAppOfSam({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    timers,
    selfDev: false,
  });
  return {
    dir,
    events,
    url: server.url,
    fetch,
    /** What the disk has to tell arrives, and is not only collected any more. */
    settle: async () => {
      await Bun.sleep(25);
      await timers.moveOn(200);
      await Bun.sleep(25);
    },
    agent: asSam(dir, open().useCases, "command"),
    stop: async () => {
      await close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

async function until(check: () => boolean) {
  const end = performance.now() + PATIENCE_MS;
  while (!check()) {
    if (performance.now() > end) throw new Error("It did not happen.");
    await Bun.sleep(2);
  }
}

test("the server announces changes written by another process, and reading causes none", async () => {
  const { agent, events, url, fetch, settle, stop } = await startWorkspace();
  let announced = 0;
  events.subscribe(() => announced++);
  const isAnnouncedAfter = async (fn: () => Promise<unknown>) => {
    await settle();
    announced = 0;
    await fn();
    await until(() => announced > 0);
  };

  try {
    // The first request of a key saves when it was last used, which the page about keys shows.
    await fetch(new URL("/api/initiatives/a", url));
    // Refreshing the browser must not trigger another refresh.
    await settle();
    announced = 0;
    await fetch(new URL("/api/initiatives/a", url));
    await settle();
    expect(announced).toBe(0);

    const page = { slug: "p", phase: "discover", title: "P", summary: "" };
    await isAnnouncedAfter(() =>
      agent.savePage.upsertPage({ ...page, body: "one" }),
    );
    const { id } = await agent.sendSignal.send({
      tasks: [{ action: "comment", message: "Fix this" }],
    });
    await isAnnouncedAfter(() => agent.claimTasks.claimNext());
    await isAnnouncedAfter(() => agent.finishTasks.finishSignal(id, "done"));
  } finally {
    await stop();
  }
});

test("the browser gets an edited extension once it is allowed, and a broken edit keeps the last build", async () => {
  const { dir, events, url, fetch, settle, stop } = await startWorkspace();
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
  /** As the browser does it. */
  const allow = async () => {
    const { waiting } = (await (
      await fetch(new URL("/api/extensions", url))
    ).json()) as ExtensionsAnswer;
    expect(waiting.map((w) => w.name)).toEqual(["demo"]);
    const allowed = await fetch(new URL("/api/extensions/demo/allow", url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ digest: waiting[0]?.digest }),
    });
    expect(allowed.status).toBe(200);
  };
  const reloaded = async (count: number) => {
    await settle();
    await until(() => reloads >= count);
    expect(reloads).toBe(count);
  };
  const servedClient = async () =>
    (await fetch(new URL("/assets/extensions.js", url))).text();

  try {
    await mkdir(join(dir, "extensions/demo"), { recursive: true });
    await save("first-label");
    await settle();
    expect(reloads).toBe(0);
    expect(await servedClient()).not.toContain("first-label");
    await allow();
    await reloaded(1);
    expect(await servedClient()).toContain("first-label");

    await Bun.write(extension, "export default {{{");
    await allowExtensions(dir);
    await settle();
    expect(reloads).toBe(1);
    expect(await servedClient()).toContain("first-label");

    await save("second-label");
    await settle();
    expect(await servedClient()).toContain("first-label");
    await allow();
    await reloaded(2);
    expect(await servedClient()).toContain("second-label");
  } finally {
    await stop();
  }
});

test("tells every open tab about a change, but no other website", async () => {
  const { dir, url, events, fetch, stop } = await startWorkspace();
  const { admin } = await signInTo(dir);
  const socketUrl = new URL("/api/events", url).href.replace("http", "ws");
  const open = async (origin: string) => {
    const messages: { readonly type: string }[] = [];
    const ws = new WebSocket(socketUrl, {
      headers: { origin },
    } as unknown as string[]);
    await new Promise<void>((done) => {
      ws.onopen = () => ws.send(keyMessage(admin.token));
      ws.onmessage = (m) => {
        messages.push(JSON.parse(String(m.data)));
        done();
      };
      ws.onclose = () => done();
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
    await until(() =>
      tabs.every((t) => t.messages.some((m) => m.type === "hmr-reload")),
    );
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
