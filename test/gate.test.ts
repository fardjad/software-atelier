import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import type { IssuedKey } from "../src/application/access/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { WorkspaceServerExtension } from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  AGENT_ACTION_NEEDS,
  CONTRIBUTOR_COMMAND_NEEDS,
  CORE_COMMAND_NEEDS,
  declaredNeed,
} from "../src/infrastructure/web-server/needs.ts";
import { createAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import { READING_AND_COMMENTING } from "../src/model/index.ts";
import {
  EMBEDDED_PLAYBOOK_BUNDLES,
  HYPERAGENTIC_PLAYBOOK_BUNDLE,
} from "../src/playbooks/index.ts";
import { signInAsYou, testMachine } from "./support/access.ts";
import { testExtensionHost } from "./support/allowed-extensions.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { webAppWithLogin } from "./support/web-app.ts";

type Web = Awaited<ReturnType<typeof webAppWithLogin>>;
let web: Web;
beforeAll(async () => {
  web = await webAppWithLogin({ second: "Second" });
});
afterAll(() => web[Symbol.asyncDispose]());

const only = (...names: string[]) => ({
  lists: { allow: names.map((permission) => ({ permission })), block: [] },
});
const FIRST = "/api/initiatives/first";
const PLAYBOOK = `${FIRST}/playbooks/hyperagentic`;
const status = async (
  key: IssuedKey | null,
  method: string,
  path: string,
  body?: object,
) => (await web.ask(key, method, path, body)).status;

/** Every route of the web app, with the first handler of each. */
async function routesOf() {
  const { routes } = await createAppWithExtensions({
    useCases: web.useCases,
    events: new InMemoryEventBus(),
    workspaceDir: web.dir,
    port: 0,
    selfDev: false,
    extensionHost: testExtensionHost(web.dir, web.useCases),
    login: web.machine.machine,
  });
  const seen = new Map<string, string | undefined>();
  for (const route of routes()) {
    if (route.method === "ALL") continue;
    const name = `${route.method} ${route.path}`;
    if (!seen.has(name)) seen.set(name, declaredNeed(route));
  }
  return seen;
}

/** Opens a WebSocket and sends these messages. Ends with the code that closed it, or `text`. */
function connect(path: string, ...messages: readonly object[]) {
  const url = new URL(path, web.url);
  url.protocol = "ws:";
  const socket = new WebSocket(url);
  const heard: string[] = [];
  const { promise, resolve } = Promise.withResolvers<number | "open">();
  socket.onopen = () => {
    for (const message of messages) socket.send(JSON.stringify(message));
  };
  socket.onmessage = ({ data }) => {
    heard.push(String(data));
    resolve("open");
  };
  socket.onclose = ({ code }) => resolve(code);
  return { socket, heard, result: promise };
}
const keyOf = ({ token }: IssuedKey) => ({ type: "key", key: token });

describe("every way into the web app", () => {
  test("declares what it needs", async () => {
    const routes = await routesOf();
    const undeclared = [...routes].filter(([, need]) => need === undefined);
    expect(undeclared).toEqual([]);
    expect(routes.size).toBeGreaterThan(50);
    const open = [...routes].filter(([, need]) => need === "public");
    expect(open.map(([name]) => name).sort()).toEqual([
      // These two only need a key of any kind, and check that themselves.
      "DELETE /api/key",
      "GET /api/key",
      // Signing in with an extension, before there is a key.
      "GET /api/sso",
      "GET /api/sso/callback",
      "GET /api/sso/start",
      "GET /assets/atelier.svg",
      "GET /assets/client.js",
      "GET /assets/client.js.map",
      "GET /assets/styles.css",
      "GET /robots.txt",
      "POST /api/access-requests",
      "POST /api/access-requests/collect",
      "POST /api/sign-in",
      "POST /api/sign-in/preview",
      "POST /api/sso/callback",
    ]);
    // One of ours without a need would need `send-work`, so nobody would notice.
    const { operations = [] } = HYPERAGENTIC_PLAYBOOK_BUNDLE;
    expect(operations.filter((o) => !o.permission)).toEqual([]);
  });

  test("is in the reference with what it needs", async () => {
    const lines = (needs: Iterable<readonly [string, string | undefined]>) => {
      const rows = [...needs].filter(
        ([name]) => !name.startsWith("GET /assets/"),
      );
      const width = Math.max(...rows.map(([name]) => name.length)) + 2;
      return rows
        .map(([name, need]) => `${name.padEnd(width)}${need}`)
        .join("\n");
    };
    const ofPath = (name: string) => name.split(" ")[1] ?? "";
    const routes = [...(await routesOf())].sort(([a], [b]) =>
      ofPath(a) === ofPath(b)
        ? a.localeCompare(b)
        : ofPath(a).localeCompare(ofPath(b)),
    );
    const commands = {
      ...CORE_COMMAND_NEEDS,
      ...CONTRIBUTOR_COMMAND_NEEDS,
    };
    const path = join(
      import.meta.dir,
      "../docs/user/reference/permissions-and-keys.md",
    );
    const page = await Bun.file(path).text();
    const expected = [lines(Object.entries(commands)), lines(routes)];
    let next = 0;
    const right = page.replace(
      /^```text\n[\s\S]*?\n```$/gm,
      () => `\`\`\`text\n${expected[next++]}\n\`\`\``,
    );
    expect(next).toBe(expected.length);
    if (process.env.WRITE_NEEDS) await Bun.write(path, right);
    // If this fails, run `WRITE_NEEDS=1 bun test test/gate.test.ts`.
    expect(await Bun.file(path).text()).toBe(right);
  });

  test("is closed without a key, and with one that is not ours", async () => {
    const forged = { ...web.keys.admin, token: `${web.keys.admin.token}x` };
    const routes = [...(await routesOf())].filter(([, n]) => n !== "public");
    const paths = routes.map(([name]) => {
      const [method = "", path = ""] = name.split(" ");
      return [
        method,
        path.replace(":initiative", "first").replace(/:\w+/g, "x"),
      ];
    });
    for (const [method = "", path = ""] of [
      ...paths,
      ["GET", "/api/nothing"],
      ["POST", "/api/command"],
      ["POST", "/api/export"],
      ["POST", "/api/listen"],
      ["GET", `${FIRST}/agents/record/x`],
      ["GET", "/api/initiatives/unknown"],
    ]) {
      const where = `${method} ${path}`;
      expect([where, await status(null, method, path)]).toEqual([where, 401]);
      expect([where, await status(forged, method, path)]).toEqual([where, 401]);
    }
    for (const key of [null, forged]) {
      expect(await status(key, "GET", "/api/key")).toBe(401);
      expect(await status(key, "DELETE", "/api/key")).toBe(401);
    }
    expect(await status(null, "GET", "/")).toBe(200);
    expect(await status(null, "GET", "/api/web-app")).toBe(200);
  });

  test("also of an app without a server", async () => {
    await using machine = await testMachine();
    const { app } = await createAppWithExtensions({
      useCases: web.useCases,
      events: new InMemoryEventBus(),
      workspaceDir: web.dir,
      port: 0,
      selfDev: false,
      extensionHost: testExtensionHost(web.dir, web.useCases),
      login: machine.machine,
    });
    expect((await app.request("/api/initiatives")).status).toBe(401);
    expect((await app.request(FIRST)).status).toBe(401);
    expect((await app.request("/robots.txt")).status).toBe(200);
  });
});

describe("a key", () => {
  test("does what its lists allow, and nothing else", async () => {
    const guest = await web.invite("Guest", { lists: READING_AND_COMMENTING });
    const page = { slug: "a", phase: "discuss", title: "A" };
    expect(await status(guest, "GET", FIRST)).toBe(200);
    expect(await status(guest, "POST", `${FIRST}/pages`, page)).toBe(403);
    expect(await status(guest, "POST", `${FIRST}/comments/send`)).toBe(403);
    expect(
      await status(guest, "POST", `${PLAYBOOK}/operations/list-chains`, {}),
    ).toBe(200);
    for (const operation of ["start-grilling", "incorporate-decision"]) {
      const path = `${PLAYBOOK}/operations/${operation}`;
      expect(await status(guest, "POST", path, {})).toBe(403);
    }
    expect(
      await status(guest, "POST", `${PLAYBOOK}/questions/q/answer`, {}),
    ).toBe(403);
    expect(await status(web.keys.admin, "POST", `${FIRST}/pages`, page)).toBe(
      200,
    );
  });

  test("of a CLI never does what only an admin does in a browser", async () => {
    const { cli, admin, controller } = web.keys;
    const limit = { agentLimitPerDay: 3 };
    expect(await status(cli, "PATCH", FIRST, { goal: "G" })).toBe(200);
    expect(await status(cli, "PATCH", FIRST, limit)).toBe(403);
    expect(await status(admin, "PATCH", FIRST, limit)).toBe(200);
    const editor = `${FIRST}/roles/hyperagentic.editor`;
    const tools = { skillsOff: [], mcpTools: {}, extensionsOn: [] };
    expect(await status(cli, "PUT", `${editor}/tools`, tools)).toBe(200);
    expect(await status(cli, "PUT", `${editor}/settings`, {})).toBe(403);
    expect(await status(cli, "POST", "/api/extensions/x/allow", {})).toBe(403);
    expect(await status(cli, "GET", "/api/saved-keys")).toBe(403);
    expect(await status(controller, "GET", "/api/saved-keys")).toBe(200);
    expect(await status(controller, "GET", FIRST)).toBe(403);
  });

  test("for one initiative does not see the others", async () => {
    const { localName } =
      (await web.useCases.manageInitiatives.findInitiative("first")) ?? {};
    const limits = {
      lists: { allow: "everything", block: [] },
      initiatives: [localName ?? ""],
    } as const;
    const cli = await web.make("cli", limits);
    expect(await status(cli, "GET", FIRST)).toBe(200);
    const hidden = await web.ask(cli, "GET", "/api/initiatives/second");
    const missing = await web.ask(cli, "GET", "/api/initiatives/third");
    expect([hidden.status, missing.status]).toEqual([404, 404]);
    expect(await hidden.text()).toBe(
      (await missing.text()).replace("third", "second"),
    );
    expect(await status(cli, "POST", "/api/initiatives", { title: "N" })).toBe(
      403,
    );
    for (const how of [["second"], ["--id", "second"]]) {
      await expect(
        web.command(cli, ["initiative", "open", ...how]),
      ).resolves.toMatchObject({
        stdout: "",
        error: expect.stringContaining('"second"'),
      });
    }
  });

  test("opens an initiative for its person, and says which one that is", async () => {
    const kim = await web.invite("Kim", {
      lists: { allow: "everything", block: [] },
    });
    const cli = await web.make("cli", undefined, kim);
    const open = await web.command(cli, [
      ...["initiative", "open", "--id", "second", "--format", "json"],
    ]);
    expect(JSON.parse(open.stdout).id).toBe("second");
  });

  test("that ended does nothing any more", async () => {
    const cli = await web.make("cli");
    expect(await status(cli, "GET", FIRST)).toBe(200);
    await web.access.manageKeys.end(web.keys.admin.key.id, cli.key.id);
    expect(await status(cli, "GET", FIRST)).toBe(401);
  });
});

describe("a command", () => {
  const run = async (key: IssuedKey, ...argv: readonly string[]) => {
    const info = await (await fetch(new URL("/api/web-app", web.url))).json();
    const answer = await web.ask(key, "POST", "/api/command", {
      argv,
      session: info.commandSession,
      workspace: web.dir,
    });
    return (await answer.json()) as { stdout: string; error?: string };
  };

  test("needs what it does", async () => {
    const reader = await web.make("cli", only("read"));
    expect((await run(reader, "page", "list")).error).toBeUndefined();
    const writes = [
      ["page", "delete", "a"],
      ["init"],
      ["operation", "run", "apply-change-set", "--json", "{}"],
      ["hyperagentic", "record", "delete", "decisions", "x"],
      ["hyperagentic", "incorporate-decision", "--json", "{}"],
    ];
    for (const argv of writes) {
      expect((await run(reader, ...argv)).error).toContain('"write"');
    }
    expect((await run(reader, "finish", "x")).error).toContain('"take-work"');
    expect(
      (await run(reader, "hyperagentic", "start-grilling", "--json", "{}"))
        .error,
    ).toContain('"send-work"');
    expect(
      (await run(reader, "hyperagentic", "list-chains")).error,
    ).toBeUndefined();
  });

  test("stays in the initiatives of its key", async () => {
    const found = await web.useCases.manageInitiatives.findInitiative("second");
    const cli = await web.make("cli", {
      lists: { allow: "everything", block: [] },
      initiatives: [found?.localName ?? ""],
    });
    const list = (...more: string[]) => run(cli, "page", "list", ...more);
    expect((await list("--initiative", "second")).error).toBeUndefined();
    expect((await list("--initiative", "first")).error).toContain("not found");
    // The open one is the first.
    expect((await list()).error).toContain("The open initiative is not one");
    expect((await run(cli, "initiative", "open", "first")).error).toContain(
      "not found",
    );
    expect((await run(cli, "initiative", "create", "N")).error).toContain(
      "only work in some initiatives",
    );
  });
});

describe("a WebSocket", () => {
  const STATE = `${FIRST}/agents/state`;

  test("says nothing before its key was checked", async () => {
    const forged = { type: "key", key: "x" };
    for (const path of [
      "/api/events",
      STATE,
      `${FIRST}/controller?controller=c`,
    ]) {
      expect(await connect(path, forged).result).toBe(4401);
      // The first message has to be the key.
      expect(await connect(path, { type: "start" }).result).toBe(4401);
    }
    const silent = connect("/api/events");
    await Bun.sleep(100);
    expect(silent.heard).toEqual([]);
    silent.socket.close();
    // It does not say either whether something is there.
    const unknown = "/api/initiatives/unknown/agents/state";
    expect(await connect(unknown, forged).result).toBe(4401);
    expect(await connect(unknown, keyOf(web.keys.admin)).result).toBe(4404);
  });

  test("opens for a key that may see it", async () => {
    const guest = await web.invite("Watcher", {
      lists: READING_AND_COMMENTING,
    });
    for (const path of ["/api/events", STATE]) {
      const { result, socket } = connect(path, keyOf(guest));
      expect(await result).toBe("open");
      socket.close();
    }
    const console = `${FIRST}/agents/console/x`;
    expect(await connect(console, keyOf(guest)).result).toBe(4403);
    const controller = `${FIRST}/controller?controller=c`;
    expect(await connect(controller, keyOf(web.keys.admin)).result).toBe(4403);
  });

  test("checks each message, and closes when its key ended", async () => {
    const cli = await web.make("cli");
    const allow = { type: "allow-today", amount: 5 };
    const { result, socket } = connect(STATE, keyOf(cli), allow);
    expect(await result).toBe("open");
    const allowed = async () => {
      const own = connect(STATE, keyOf(web.keys.admin));
      await own.result;
      own.socket.close();
      return JSON.parse(own.heard[0] ?? "").usage.allowedToday;
    };
    await Bun.sleep(100);
    expect(await allowed()).toBe(0);
    const closed = new Promise<number>((resolve) => {
      socket.onclose = ({ code }) => resolve(code);
    });
    await web.access.manageKeys.end(web.keys.admin.key.id, cli.key.id);
    socket.send(JSON.stringify(allow));
    expect(await closed).toBe(4401);

    const own = connect(STATE, keyOf(web.keys.admin), allow);
    await own.result;
    await Bun.sleep(200);
    own.socket.close();
    expect(await allowed()).toBe(5);
  });

  test("leaves the hard decisions to an admin", () => {
    const needsAdmin = Object.entries(AGENT_ACTION_NEEDS)
      .filter(([, need]) => need === "admin")
      .map(([type]) => type);
    expect(needsAdmin.sort()).toEqual([
      "allow-today",
      "check-model-access",
      "mcp",
      "raise-limit",
      "save-model-access",
      "trust-project",
      "use-shared-access",
    ]);
  });
});

describe("a route of an extension", () => {
  const appWith = async (
    machine: Awaited<ReturnType<typeof testMachine>>,
    registerRoutes: WorkspaceServerExtension["registerRoutes"],
  ) =>
    createAppWithExtensions({
      useCases: createTestUseCases(
        new FilesystemRepository(web.dir, EMBEDDED_PLAYBOOK_BUNDLES),
        new InMemoryEventBus(),
      ),
      events: new InMemoryEventBus(),
      workspaceDir: web.dir,
      port: 0,
      selfDev: false,
      login: machine.machine,
      extensions: [
        {
          id: "builds",
          module: {
            access: {
              permissions: [{ name: "publish", description: "Publish" }],
            },
            operations: [],
            ...(registerRoutes ? { registerRoutes } : {}),
          },
        },
      ],
    });
  const BUILDS = `${FIRST}/extensions/builds`;

  test("without a need gets one, and names its own permissions", async () => {
    await using machine = await testMachine();
    const seen: string[] = [];
    const { app } = await appWith(machine, ({ router, needs }) => {
      router.use("*", async (c, next) => {
        seen.push(c.req.path);
        await next();
      });
      router.get("/list", (c) => c.text("list"));
      router.post("/start", (c) => c.text("start"));
      router.post("/publish", needs("publish"), (c) => c.text("publish"));
      router.onError((err, c) => c.text(`caught ${err.message}`));
    });
    const access = await machine.open(web.dir, { now: () => new Date() });
    const admin = await signInAsYou(access);
    const cli = (...names: string[]) =>
      access.manageKeys.make(admin.key.id, {
        kind: "cli",
        name: "cli",
        limits: only(...names),
      });
    const ask = async (key: IssuedKey, method: string, path: string) =>
      (
        await app.request(`${BUILDS}${path}`, {
          method,
          headers: { Authorization: `Bearer ${key.token}` },
        })
      ).status;
    const reader = await cli("read");
    expect(await ask(reader, "POST", "/start")).toBe(403);
    expect(await ask(reader, "POST", "/publish")).toBe(403);
    // Its own code has not seen what was refused.
    expect(seen).toEqual([]);
    expect(await ask(reader, "GET", "/list")).toBe(200);
    expect(await ask(await cli("send-work"), "POST", "/start")).toBe(200);
    const publisher = await cli("builds.publish");
    expect(await ask(publisher, "POST", "/publish")).toBe(403);
    // An admin has to confirm what an extension adds.
    const confirm = async (method: string, body?: object) =>
      app.request("/api/access/new-permissions", {
        method,
        headers: {
          Authorization: `Bearer ${admin.token}`,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const { version } = await (await confirm("GET")).json();
    const { status } = await confirm("POST", { version, leftOut: [] });
    expect(status).toBe(200);
    expect(await ask(publisher, "POST", "/publish")).toBe(200);
    expect(await ask(publisher, "GET", "/list")).toBe(403);
  });

  test("cannot be public, or name a permission that does not exist", async () => {
    await using machine = await testMachine();
    const said = spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const [need, message] of [
        ["public", "cannot be public"],
        ["wirte", 'There is no permission "wirte"'],
      ] as const) {
        said.mockClear();
        await appWith(machine, ({ router, needs }) => {
          router.get("/x", needs(need), (c) => c.text("x"));
        });
        expect(JSON.stringify(said.mock.calls.map(String))).toContain(
          JSON.stringify(message).slice(1, -1),
        );
      }
    } finally {
      said.mockRestore();
    }
  });
});
