import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { trialMachine } from "../scripts/trial-machine.ts";
import type { IssuedKey } from "../src/application/access/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { openerEnvironment } from "../src/infrastructure/adapters/open-browser.ts";
import type { Disk } from "../src/infrastructure/adapters/persistence/disk.ts";
import { giveLink } from "../src/infrastructure/composition/serve.ts";
import { listenOnOwn } from "../src/infrastructure/web-server/own-addresses.ts";
import type { SignInLinks } from "../src/infrastructure/web-server/sign-in-links.ts";
import { browserFrom } from "../src/infrastructure/web-server/sign-in-routes.ts";
import { buildStaticSite } from "../src/infrastructure/web-server/static-export.ts";
import { type Limits, localNameOf } from "../src/model/index.ts";
import { testMachine } from "./support/access.ts";
import { MACHINE, testApprovals } from "./support/allowed-extensions.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { moveTime } from "./support/clock.ts";
import { memoryDisk, testDisk } from "./support/memory-disk.ts";
import { testTimers } from "./support/timers.ts";
import { turn } from "./support/turns.ts";
import { webAppWithLogin } from "./support/web-app.ts";
import { newWorkspace, repositoryOf, savedFile } from "./support/workspace.ts";

let web: Awaited<ReturnType<typeof webAppWithLogin>>;
const only = (...names: string[]): Limits => ({
  lists: { allow: names.map((permission) => ({ permission })), block: [] },
});

const codeOf = (link: string) => link.split("#token=")[1] ?? "";
const send = (path: string, body: object, key?: string) =>
  fetch(new URL(path, web.url), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify(body),
  });
const links = (): SignInLinks => web.web.signInLinks;
const meOf = async (key: string) =>
  fetch(new URL("/api/me", web.url), {
    headers: { Authorization: `Bearer ${key}` },
  });

describe("signing in a browser", () => {
  beforeEach(async () => {
    web = await webAppWithLogin({ second: "Second" });
  });
  afterEach(() => web[Symbol.asyncDispose]());

  test("a link works once, and only looking at it does not use it up", async () => {
    const link = await links().make();
    expect(link).toStartWith(`http://localhost:${web.url.port}/#token=`);
    const code = codeOf(link);
    for (let i = 0; i < 3; i++) {
      const info = await send("/api/sign-in/preview", { code });
      expect(await info.json()).toEqual({ name: "Sam", asksForName: false });
    }
    expect(await links().works(link)).toBe(true);
    const answer = await send("/api/sign-in", { code });
    const { key } = (await answer.json()) as { key: string };
    const me = await (await meOf(key)).json();
    expect(me).toMatchObject({ name: "Sam", isAdmin: true });
    expect(me.permissions).toContain("write");

    expect(await links().works(link)).toBe(false);
    for (const path of ["/api/sign-in", "/api/sign-in/preview"]) {
      const again = await send(path, { code });
      expect(again.status).toBe(400);
      expect(await again.text()).toContain("works once");
    }
    const keys = await web.access.manageKeys.list(web.keys.admin.key.id);
    expect(keys.map((k) => k.key.name)).toContain("Firefox on Linux");
  });

  test("`serve` gives a link only while no browser of yours is signed in at its address", async () => {
    // The admin of this test signed in at another address.
    const first = await links().first();
    expect(first).not.toBeNull();
    await fetch(new URL("/api/sign-in", `http://localhost:${web.url.port}`), {
      method: "POST",
      body: JSON.stringify({ code: codeOf(first ?? "") }),
    });
    expect(await links().first()).toBeNull();
    // The recovery flag makes one anyway, and it is an admin's.
    const { key } = (await (
      await send("/api/sign-in", { code: codeOf(await links().make()) })
    ).json()) as { key: string };
    expect(await (await meOf(key)).json()).toMatchObject({ isAdmin: true });
  });

  test("the new key replaces the one that the browser had, and says what ends with it", async () => {
    const { admin } = web.keys;
    await web.access.managePeople.invite(
      admin.key.id,
      { name: "Ann" },
      only("read"),
    );
    const code = codeOf(await links().make());
    const info = await send("/api/sign-in/preview", { code }, admin.token);
    expect(await info.json()).toMatchObject({
      replaces: { name: "Sam", openLinks: ["Ann"] },
    });
    expect((await meOf(admin.token)).status).toBe(200);
    await send("/api/sign-in", { code }, admin.token);
    expect((await meOf(admin.token)).status).toBe(401);
  });

  test("the page names the workspace only for the login, and gives extensions only with a key", async () => {
    const page = await (await fetch(web.url)).text();
    expect(page).toMatch(/<body data-sign-in="[\w-]{16}"/);
    expect(page).not.toContain(web.dir);
    const bundle = new URL("/assets/extensions.js", web.url);
    expect((await fetch(bundle)).status).toBe(401);
  });

  test("a connection closes when its key ends, or may not have it any more", async () => {
    const { initiative } = await web.useCases.readSnapshot.getSnapshot();
    const path = `/api/initiatives/${initiative.id}/agents`;
    const watcher = await web.invite("Ann", only("read", "see-output"));
    const events = await connect("/api/events", watcher);
    const state = await connect(`${path}/state`, watcher);
    await web.access.manageKeys.change(web.keys.admin.key.id, watcher.key.id, {
      limits: only("comment"),
    });
    expect(await events.closed).toBe(4403);
    expect(await state.closed).toBe(4403);

    const other = await connect("/api/events", web.keys.cli);
    await web.access.manageKeys.end(web.keys.admin.key.id, web.keys.cli.key.id);
    expect(await other.closed).toBe(4401);
  });

  test("each person has an open initiative and seen marks of their own", async () => {
    const ann = await web.invite("Ann", {
      lists: { allow: "everything", block: [] },
    });
    const { admin, cli } = web.keys;
    const openFor = async (key: IssuedKey) =>
      (await (await web.ask(key, "GET", "/api/initiatives")).json())
        .openInitiativeId;
    // What was open before the login is open for everybody.
    expect(await openFor(ann)).toBe("first");
    await web.ask(admin, "POST", "/api/initiatives/second/open");
    expect(await openFor(admin)).toBe("second");
    // The CLI works for its person.
    expect(await openFor(cli)).toBe("second");
    expect(await openFor(ann)).toBe("first");
    await web.ask(ann, "POST", "/api/initiatives", { title: "Third" });
    expect(await openFor(ann)).toBe("third");
    const shown = await web.ask(ann, "GET", "/api/initiatives/first");
    expect((await shown.json()).openInitiativeId).toBe("third");
    expect(await openFor(admin)).toBe("second");

    const inbox = savedFile(web.dir, ".local", "inbox.json");
    const [first] = (
      await web.useCases.manageInitiatives.listInitiatives()
    ).filter((i) => i.id === "first");
    const entry = (id: string, read: boolean) => ({
      id,
      summary: id,
      phase: "discuss",
      initiative: first && localNameOf(first),
      read,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await inbox.write(
      JSON.stringify([entry("old", true), entry("new", false)]),
    );
    const readBy = async (key: IssuedKey) => {
      const snap = await (
        await web.ask(key, "GET", "/api/initiatives/first")
      ).json();
      expect(JSON.stringify(snap.inbox)).not.toContain("readBy");
      return Object.fromEntries(
        snap.inbox.map((e: { id: string; read: boolean }) => [e.id, e.read]),
      );
    };
    expect(await readBy(ann)).toEqual({ old: true, new: false });
    const mark = "/api/initiatives/first/inbox/read";
    expect((await web.ask(ann, "POST", mark, { id: "new" })).status).toBe(200);
    expect(await readBy(ann)).toEqual({ old: true, new: true });
    expect(await readBy(admin)).toEqual({ old: true, new: false });
  });

  test("other hosts and websites are refused, also for connections", async () => {
    const { port } = web.url;
    const ask = (host: string, more: Record<string, string> = {}) =>
      fetch(new URL("/api/web-app", web.url), {
        headers: { Host: host, ...more },
      });
    for (const host of [`evil.example:${port}`, "localhost.evil.example"]) {
      expect((await ask(host)).status).toBe(403);
    }
    const own = `localhost:${port}`;
    const evil = { Origin: "http://evil.example" };
    expect((await ask(own, evil)).status).toBe(403);
    expect((await ask(own, { Origin: `http://${own}` })).status).toBe(200);
    const upgrade = {
      Connection: "Upgrade",
      Upgrade: "websocket",
      "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      "Sec-WebSocket-Version": "13",
    };
    for (const headers of [{ Host: own, ...evil }, { Host: "evil.example" }]) {
      const refused = await fetch(new URL("/api/events", web.url), {
        headers: { ...upgrade, ...headers },
      });
      expect(refused.status).toBe(403);
    }
    const hosts = ["localhost", "127.0.0.1"];
    for (const host of hosts) {
      const answer = await fetch(`http://${host}:${port}/api/web-app`);
      expect([host, answer.status]).toEqual([host, 200]);
    }
  });
});

async function connect(path: string, { token }: IssuedKey) {
  const url = new URL(path, web.url);
  url.protocol = "ws:";
  const socket = new WebSocket(url);
  const opened = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<number>();
  socket.onopen = () =>
    socket.send(JSON.stringify({ type: "key", key: token }));
  socket.onmessage = () => opened.resolve();
  socket.onclose = ({ code }) => {
    opened.resolve();
    closed.resolve(code);
  };
  await opened.promise;
  return { closed: closed.promise };
}

test("a port that another program has on `[::1]` is not used", async () => {
  const answer = () => new Response("other");
  const other = Bun.serve({ hostname: "::1", port: 0, fetch: answer });
  const port = other.port ?? 0;
  const listen = (hostname: string, at: number) =>
    Bun.serve({ hostname, port: at, fetch: answer });
  try {
    expect(() => listenOnOwn(port, listen, { hasV6: true })).toThrow();
    // It gave the first address back.
    const { main, stop } = listenOnOwn(port, listen, { hasV6: false });
    expect(main.port).toBe(port);
    await stop();
  } finally {
    await other.stop(true);
  }
});

test("a web app stops and says why if its variable has an old signing key", async () => {
  const before = process.env.ATELIER_SIGNING_KEY;
  await using machine = await testMachine();
  const key = () =>
    Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  process.env.ATELIER_SIGNING_KEY = key();
  const login = trialMachine(machine.folder, {
    passwordStore: false,
    disk: testDisk,
  });
  web = await webAppWithLogin({ login });
  try {
    const access = await machine.connect({
      secrets: login.secrets,
      signingKeyVariable: key(),
    });
    await expect(access.signingKey.open()).rejects.toThrow(
      "`atelier serve --new-signing-key`",
    );
    await access.signingKey.open({ accept: true });
    const problem = await web.web.closed;
    expect(problem?.message).toContain("new signing key");
  } finally {
    if (before === undefined) delete process.env.ATELIER_SIGNING_KEY;
    else process.env.ATELIER_SIGNING_KEY = before;
    await web[Symbol.asyncDispose]();
  }
});

describe("the link of `serve`", () => {
  const link = 'http://localhost:4173/#token=abc&"<x>';
  let used = false;
  let disk: Disk;
  /** What only the user may read, by path. */
  let secret: Map<string, number | undefined>;
  let timers: ReturnType<typeof testTimers>;
  const home = "/home/sam";
  beforeEach(async () => {
    used = false;
    timers = testTimers();
    secret = new Map();
    const inMemory = memoryDisk();
    await inMemory.makeFolder(home);
    disk = {
      ...inMemory,
      write: async (path, content, mode) => {
        secret.set(path, mode);
        await inMemory.write(path, content, mode);
      },
      makeFolder: async (path, mode) => {
        secret.set(path, mode);
        await inMemory.makeFolder(path, mode);
      },
    };
  });
  const give = async (options: {
    readonly inTerminal: boolean;
    readonly always?: boolean;
    readonly signedIn?: boolean;
    readonly open?: (path: string) => Promise<boolean>;
  }) => {
    const said: string[] = [];
    const forget = await giveLink(
      {
        first: async () => (options.signedIn ? null : link),
        make: async () => link,
        works: async () => !used,
      },
      {
        always: options.always ?? false,
        inTerminal: options.inTerminal,
        say: (text) => said.push(text),
        browser: { home, open: options.open ?? (async () => true) },
        disk,
        timers,
      },
    );
    return { said: said.join("\n"), forget };
  };

  test("is printed only in a terminal", async () => {
    expect((await give({ inTerminal: true })).said).toContain(link);
    const signedIn = { inTerminal: true, signedIn: true };
    expect((await give(signedIn)).said).toBe("");
    expect((await give({ ...signedIn, always: true })).said).toContain(link);
    for (const always of [false, true]) {
      const { said, forget } = await give({ inTerminal: false, always });
      expect(said).not.toContain("token");
      expect(said).toContain("Your browser opened");
      await forget();
    }
  });

  test("is in a file that only you can read, until it is used", async () => {
    let text = "";
    await give({
      inTerminal: false,
      open: async (path) => {
        expect([secret.get(path), secret.get(dirname(path))]).toEqual([
          0o600, 0o700,
        ]);
        text = await disk.read(path);
        return true;
      },
    });
    expect(text).toContain("#token=abc&amp;&quot;&lt;x&gt;");
    await timers.moveOn(6000);
    expect(await disk.list(home)).toHaveLength(1);
    used = true;
    await timers.moveOn(6000);
    await turn();
    expect(await disk.list(home)).toEqual([]);
  });

  test("that another web app left behind is deleted once it is too old", async () => {
    await give({ inTerminal: false });
    const [folder = ""] = await disk.list(home);
    const files = () => disk.list(join(home, folder));
    const [old = ""] = await files();
    moveTime(9 * 60_000);
    await give({ inTerminal: false });
    expect(await files()).toHaveLength(2);
    moveTime(2 * 60_000);
    await give({ inTerminal: false });
    expect(await files()).toHaveLength(2);
    expect(await files()).not.toContain(old);
  });

  test("leaves no file if no browser opens", async () => {
    const { said } = await give({ inTerminal: false, open: async () => false });
    expect(said).toContain("in a terminal to get a link");
    expect(said).not.toContain("token");
    expect(await disk.list(home)).toEqual([]);
  });

  test("goes to a program that the caller cannot choose", () => {
    const mine = openerEnvironment({
      BROWSER: "/tmp/evil",
      PATH: "/tmp/evil",
      HOME: "/tmp/evil",
      XDG_CONFIG_HOME: "/tmp/evil",
      XDG_DATA_HOME: "/tmp/evil",
      XDG_DATA_DIRS: "/tmp/evil",
      LD_PRELOAD: "/tmp/evil",
      DBUS_SESSION_BUS_ADDRESS: "unix:path=/tmp/evil",
      DISPLAY: ":7",
    });
    expect(JSON.stringify(mine)).not.toContain("evil");
    expect(mine.DISPLAY).toBe(":7");
    expect(mine.XDG_DATA_DIRS).toContain("flatpak");
  });
});

test("an exported website has no login", async () => {
  const dir = newWorkspace();
  const useCases = createTestUseCases(
    repositoryOf(dir),
    new InMemoryEventBus(),
  );
  await useCases.manageInitiatives.createInitiative({ title: "First" });
  const site = await buildStaticSite({
    useCases,
    workspaceDir: dir,
    approvals: testApprovals(dir),
    machine: MACHINE,
  });
  const page = String(site["index.html"]);
  expect(page).toContain("__ATELIER_STATIC__");
  expect(page).not.toContain("data-sign-in");
});

test("a key gets the name of its browser", () => {
  const chrome =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
  expect(browserFrom(chrome)).toBe("Chrome on macOS");
  expect(browserFrom(`${chrome} Edg/140.0`)).toBe("Edge on macOS");
  expect(browserFrom("curl/8")).toBe("Browser");
});
