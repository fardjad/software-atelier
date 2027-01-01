import { expect, test } from "bun:test";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { ExtensionsAnswer } from "../src/infrastructure/protocol/extensions.ts";
import { keyMessage } from "../src/infrastructure/protocol/hub-codes.ts";
import { allowExtensions } from "./support/allowed-extensions.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { testDisk } from "./support/memory-disk.ts";
import { asSam, signInTo } from "./support/signed-in.ts";
import { testTimers } from "./support/timers.ts";
import { aMoment, until } from "./support/turns.ts";
import { startWebAppOfSam } from "./support/web-app.ts";
import { newWorkspace, repositoryOf, savedFile } from "./support/workspace.ts";

async function startWorkspace() {
  const timers = testTimers();
  const dir = newWorkspace();
  /** Another program has other events, so only the files tell the web app what it does. */
  const open = () => {
    const events = new InMemoryEventBus();
    return { events, useCases: createTestUseCases(repositoryOf(dir), events) };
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
    /** Everything that happened until now has its effect, also what the web app collects first. */
    settle: async () => {
      await aMoment();
      await timers.moveOn(200);
      await aMoment();
    },
    agent: asSam(dir, open().useCases, "command"),
    stop: close,
  };
}

test("the server announces changes written by another process, and reading causes none", async () => {
  const { agent, events, url, fetch, settle, stop } = await startWorkspace();
  let announced = 0;
  events.subscribe(() => announced++);
  const isAnnouncedAfter = async (fn: () => Promise<unknown>) => {
    await settle();
    announced = 0;
    await fn();
    await until("an announcement", () => announced > 0);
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
  const extension = savedFile(dir, "extensions/demo/client.tsx");
  const save = (label: string) =>
    extension.write(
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
  const servedClient = async () =>
    (await fetch(new URL("/assets/extensions.js", url))).text();

  try {
    await save("first-label");
    await settle();
    expect(reloads).toBe(0);
    expect(await servedClient()).not.toContain("first-label");
    await allow();
    await settle();
    expect(reloads).toBe(1);
    expect(await servedClient()).toContain("first-label");

    await extension.write("export default {{{");
    await allowExtensions(dir);
    await settle();
    expect(reloads).toBe(1);
    expect(await servedClient()).toContain("first-label");

    await save("second-label");
    await settle();
    expect(await servedClient()).toContain("first-label");
    await allow();
    await settle();
    expect(reloads).toBe(2);
    expect(await servedClient()).toContain("second-label");

    await testDisk.removeTree(join(dir, "extensions/demo"));
    await settle();
    expect(await servedClient()).not.toContain("second-label");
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
    await until("every tab knows", () =>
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
