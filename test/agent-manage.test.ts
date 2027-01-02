/** Reload, restart, and the MCP servers that all agents share. */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { dirname, join } from "node:path";
import { createMcpConnections } from "../src/infrastructure/adapters/mcp/pi-connections.ts";
import type { RoleSettings } from "../src/model/index.ts";
import {
  accessTo,
  cleanUpAgents,
  cleanups,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
} from "./support/agent-harness.ts";
import { startLoginServer } from "./support/mcp-login-server.ts";
import { startMcpServer } from "./support/mcp-server.ts";
import { temporaryFolder, testDisk } from "./support/memory-disk.ts";
import { type Answer, finishCall } from "./support/model-service.ts";
import { LIMIT_MS } from "./support/patience.ts";
import { aMoment, until } from "./support/turns.ts";

afterEach(cleanUpAgents);

/** One with two tools, and no login. */
const testServer = () => {
  const server = startMcpServer();
  cleanups.push(() => server.stop());
  return { url: server.url, exposure: "direct" };
};
const skill = (name: string) =>
  `---\nname: ${name}\ndescription: About ${name}\n---\nDo ${name}.\n`;

/** The setup of a person, with MCP servers and a store for secrets. */
async function machine() {
  const home = await temporaryFolder();
  const write = async (path: string, content: string) => {
    const file = join(home, path);
    await testDisk.makeFolder(dirname(file));
    await testDisk.write(file, content);
  };
  const secrets = new Map<string, string>();
  const logged: string[] = [];
  const store = {
    get: async (name: string) => secrets.get(name) ?? null,
    set: async (name: string, value: string) => {
      secrets.set(name, value);
    },
    delete: async (name: string) => {
      secrets.delete(name);
    },
  };
  return {
    home,
    secrets,
    logged,
    setServers: (mcpServers: Readonly<Record<string, object>>) =>
      write(".pi/agent/mcp.json", JSON.stringify({ mcpServers })),
    addSkill: (name: string, text = skill(name)) =>
      write(`.agents/skills/${name}/SKILL.md`, text),
    connections: (
      events: { onChange?: () => void; onLogin?: (name: string) => void } = {},
      cwd = home,
      from = store,
    ) => {
      const connections = createMcpConnections({
        cwd,
        piDir: join(home, ".pi/agent"),
        disk: testDisk,
        store: from,
        onChange: () => {},
        onLogin: () => {},
        log: (text) => logged.push(text),
        ...events,
      });
      cleanups.push(async () => connections.stop());
      return connections;
    },
  };
}

const loginServer = () => {
  const server = startLoginServer();
  cleanups.push(async () => server.stop());
  return server;
};

/** With instances that the test plays. */
async function start(settings: Partial<RoleSettings> = {}) {
  const web = await setUpAgents();
  const change = (next: Partial<RoleSettings>) =>
    web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => next,
    );
  await change({ min: 1, max: 1, ...settings });
  const running = web.connect();
  const tab = await web.watch();
  const status = (id: string) =>
    running.controller.state().instances.find((i) => i.id === id);
  await until("idle", () => status("editor-1")?.status === "idle");
  return { ...web, ...running, tab, change, status };
}

describe("reload", () => {
  test("an idle instance does it right away, and a working one after its task", async () => {
    const web = await start({ max: 2, min: 2 });
    const [one, two] = web.instances;
    await until("both", () => web.status("editor-2")?.status === "idle");
    const { signal } = await web.comment("Work");
    await until("task", () => one?.has("task"));
    web.tab.act({ type: "reload", target: { roleId: "hyperagentic.editor" } });
    await until("reload", () => two?.has("reload"));
    expect(one?.has("reload")).toBe(false);
    expect(web.status("editor-1")?.next).toBe("reload");
    await one?.finish("done", "Did it");
    one?.settle();
    await until("reload", () => one?.has("reload"));
    expect(web.status("editor-1")?.next).toBeUndefined();
    expect(await web.taskOf({ signal })).toMatchObject({ status: "done" });
    expect(web.instances).toHaveLength(2);
  });

  test("changed skills or tools only reload the instances of that agent", async () => {
    const web = await start();
    await web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.implementer"],
      () => ({
        min: 1,
      }),
    );
    await until("both", () => web.status("implementer-1")?.status === "idle");
    await web.change({ skillsOff: ["mine"] });
    const told = await until("reload", () =>
      web.instances[0]?.told.find((t) => t.name === "reload"),
    );
    expect(told.data).toMatchObject({ settings: { skillsOff: ["mine"] } });
    expect(web.instances[1]?.has("reload")).toBe(false);
  });

  test("what an earlier report found never replaces a later one", async () => {
    const web = await start();
    const call = web.app.call.bind(web.app);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent: Promise<unknown>[] = [];
    let first = true;
    // The first save is slow, as when it waits for the lock of the workspace.
    spyOn(web.app, "call").mockImplementation((name, input) => {
      if (name !== "found") return call(name, input);
      const answer = first
        ? held.then(() => call(name, input))
        : call(name, input);
      first = false;
      sent.push(answer);
      return answer;
    });
    const events = web.instances[0]?.events;
    events?.hear("skills", { names: ["old"], problems: [] });
    events?.hear("skills", { names: ["new"], problems: [] });
    // Whatever is sent already arrives before the first one.
    await Promise.all(sent.slice(1));
    release();
    await until("both saves", () => sent.length === 2);
    await Promise.all(sent);
    expect((await web.user.manageRoles.getKnownTools()).skills).toEqual([
      "new",
    ]);
  });
});

describe("restart", () => {
  test("starts a new process with the same name and the current settings", async () => {
    const web = await start();
    await web.change({ thinking: "high" });
    await until("reload", () => web.instances[0]?.has("reload"));
    web.tab.act({
      type: "restart",
      target: { instanceId: "editor-1" },
      now: false,
    });
    const next = await web.instance(1);
    expect(web.instances[0]?.stopped).toBe(true);
    expect(next.setup).toMatchObject({
      instanceId: "editor-1",
      settings: { thinking: "high" },
    });
    await until("idle", () => web.status("editor-1")?.status === "idle");
    expect(web.instances).toHaveLength(2);
  });

  test("waits for the task, unless you do not want to wait", async () => {
    const web = await start();
    const first = await web.comment("One");
    await until("task", () => web.instances[0]?.has("task"));
    const restart = (now: boolean) =>
      web.tab.act({ type: "restart", target: {}, now });
    restart(false);
    await until("next", () => web.status("editor-1")?.next === "restart");
    // A reload would be part of it anyway.
    web.tab.act({ type: "reload", target: {} });
    await aMoment();
    expect(web.status("editor-1")?.next).toBe("restart");
    expect(web.instances).toHaveLength(1);
    await web.instances[0]?.finish("done", "Did it");
    web.instances[0]?.settle();
    const second = await web.instance(1);
    expect(await web.taskOf(first)).toMatchObject({ status: "done" });

    const other = await web.comment("Two");
    await until("task", () => second.has("task"));
    restart(true);
    const third = await web.instance(2);
    expect(third.setup.instanceId).toBe("editor-1");
    expect(await web.taskOf(other)).toMatchObject({
      status: "closed",
      skipped: true,
      summary: expect.stringContaining("You restarted the agent"),
    });
  });

  test("does not wait for the task of an instance that is still starting", async () => {
    const web = await start();
    const ready = Promise.withResolvers<void>();
    web.holdReady(ready.promise);
    const restart = () =>
      web.tab.act({ type: "restart", target: {}, now: true });
    restart();
    const second = await web.instance(1);
    const sent = await web.comment("One");
    await until("task", () => second.has("task"));
    restart();
    await web.instance(2);
    expect(second.stopped).toBe(true);
    expect((await web.taskOf(sent))?.summary).toContain("You restarted");
    ready.resolve();
  });

  test("a changed shell setting needs one, and shutting down does not start again", async () => {
    const web = await start();
    await web.change({ shell: false });
    expect((await web.instance(1)).setup.settings.shell).toBe(false);
    await until("idle", () => web.status("editor-1")?.status === "idle");
    await web.change({ min: 0 });
    await until(
      "setting",
      () => web.setup()?.settings["hyperagentic.editor"]?.settings.min === 0,
    );
    web.tab.act({ type: "shut-down", instanceId: "editor-1" });
    await until("gone", () => !web.status("editor-1"));
    await aMoment();
    expect(web.instances).toHaveLength(2);
  });
});

describe("MCP servers", () => {
  test("shows their tools, and why one does not work", async () => {
    const user = await machine();
    await user.setServers({
      wiki: testServer(),
      broken: { command: "/does/not/exist", args: ["--api-key", "k-123"] },
      variable: {
        url: "http://localhost:1/mcp?key=k-123",
        headers: { X: "$NO_SUCH" },
      },
      off: { ...testServer(), enabled: false },
    });
    const servers = user.connections();
    await servers.open(false);
    const [wiki, broken, variable, ...others] = servers.state();
    expect(wiki).toMatchObject({
      status: "connected",
      login: false,
      tools: ["search", "delete_page"],
    });
    expect(broken?.status).toBe("failed");
    expect(broken?.problem).toBeTruthy();
    expect(variable).toMatchObject({
      status: "failed",
      problem: '"X" of variable needs the variable NO_SUCH',
    });
    expect(others).toEqual([]);
    expect(JSON.stringify(servers.state())).not.toContain("k-123");
  });

  test("you sign in once, and the login stays until you sign out", async () => {
    const user = await machine();
    const server = loginServer();
    await user.setServers({ wiki: { url: server.url } });
    const changed: string[] = [];
    const servers = user.connections({ onLogin: (n) => changed.push(n) });
    await servers.open(false);
    expect(servers.state()).toMatchObject([
      { status: "signed-out", login: true },
    ]);
    expect(await servers.token("wiki", server.url)).toBeNull();

    const signingIn = servers.signIn("wiki");
    const page = await until("page", () => servers.state()[0]?.signInPage);
    expect(await (await fetch(page)).text()).toContain("Signed in");
    await signingIn;
    expect(server.clientName()).toBe("Atelier");
    expect(changed).toEqual(["wiki"]);
    expect(servers.state()).toEqual([
      {
        name: "wiki",
        address: server.url,
        status: "connected",
        login: true,
        tools: ["whoami"],
      },
    ]);
    // Only the address that it belongs to gets the login.
    await expect(servers.token("wiki", "http://other/mcp")).rejects.toThrow();

    // It is still there after a restart of the controller.
    const again = user.connections();
    await again.open(false);
    expect(again.state()[0]?.status).toBe("connected");
    expect(await again.token("wiki", server.url)).toBe("access-1");
    await again.signOut("wiki");
    expect(user.secrets.size).toBe(0);
    expect(again.state()[0]?.status).toBe("signed-out");
  });

  test("renews a login once for everybody, and says when that is over", async () => {
    const user = await machine();
    const server = loginServer();
    await user.setServers({ wiki: { url: server.url } });
    const servers = user.connections();
    await servers.open(false);
    const signingIn = servers.signIn("wiki");
    await fetch(await until("page", () => servers.state()[0]?.signInPage));
    await signingIn;
    server.expire();
    await Promise.all(
      [1, 2, 3].map(() => servers.refuse("wiki", server.url, "access-1")),
    );
    expect(server.refreshes()).toBe(1);
    expect(await servers.token("wiki", server.url)).toBe("access-2");
    // An older token was refused, but there is a newer one already.
    await servers.refuse("wiki", server.url, "access-1");
    expect(server.refreshes()).toBe(1);
    server.revoke();
    await servers.refuse("wiki", server.url, "access-2");
    expect(servers.state()[0]?.status).toBe("signed-out");
  });

  test("a new attempt replaces the old one, and it works without a password store", async () => {
    const user = await machine();
    const server = loginServer();
    await user.setServers({ wiki: { url: server.url } });
    const fail = async () => {
      throw new Error("No store");
    };
    const servers = user.connections({}, undefined, {
      get: fail,
      set: fail,
      delete: fail,
    });
    await servers.open(false);
    const first = servers.signIn("wiki");
    const old = await until("page", () => servers.state()[0]?.signInPage);
    const second = servers.signIn("wiki");
    await first;
    const page = await until("page", () => {
      const found = servers.state()[0]?.signInPage;
      return found === old ? undefined : found;
    });
    await fetch(page);
    await second;
    expect(servers.state()[0]).toMatchObject({ status: "connected" });
    expect(user.logged).toHaveLength(1);
    expect(user.logged[0]).toContain("until the controller stops");
  });
});

test("the settings show what was found before and what could not be read", async () => {
  const user = await machine();
  await user.addSkill("fine");
  await user.addSkill("bad", "No header");
  await user.setServers({ wiki: testServer(), empty: {} });
  const service = modelService(() => "Hello");
  const web = await setUpAgents();
  await web.user.manageRoles.changeKnownTools(() => ({
    skills: ["old"],
    extensions: [],
    mcpTools: { old: ["x"] },
  }));
  await web.user.manageRoles.changeSharedSettings(
    ["hyperagentic.editor"],
    () => ({
      min: 1,
    }),
  );
  const tab = await web.watch();
  await until("state", () => tab.state().skills.includes("old"));
  expect(tab.state().mcpServers).toMatchObject([
    { name: "old", tools: ["x"], status: "unknown" },
  ]);
  web.connect(
    SLOWER,
    accessTo(service.address),
    await piInstances({ home: user.home }),
    { servers: ({ cwd }, events) => user.connections(events, cwd) },
  );
  await until("the server", () =>
    tab.state().mcpServers.some((s) => s.name === "wiki" && s.tools.length > 0),
  );
  await until("the skill", () => tab.state().skills.includes("fine"));
  expect(tab.state().skills).not.toContain("old");
  const problems = await until("problems", () =>
    tab.state().loadProblems.length > 1 ? tab.state().loadProblems : undefined,
  );
  expect(problems.join("\n")).toContain('"empty" needs a command');
  expect(problems.join("\n")).toContain(join("bad", "SKILL.md"));
}, 15_000);

test(
  "a reload keeps the context and finds a new skill and server, and a login reaches a working instance",
  async () => {
    const user = await machine();
    const server = loginServer();
    await user.setServers({});
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const service = modelService(
      async ({ taskIds, messages }): Promise<Answer> => {
        const results = messages.filter((m) => m.role === "tool");
        const last = results.at(-1)?.text ?? "";
        if (messages.some((m) => m.text.includes("Who am I"))) {
          if (!results.some((r) => r.text.includes("notes"))) {
            await held;
            return { tool: "read", input: { path: "notes.txt" } };
          }
          if (!last.includes("Kim")) {
            return { tool: "mcp__login__whoami", input: {} };
          }
        }
        return finishCall(taskIds, "done", last || "Nothing");
      },
    );
    const web = await setUpAgents();
    await testDisk.write(join(web.project, "notes.txt"), "notes");
    const { controller } = web.connect(
      SLOWER,
      accessTo(service.address),
      await piInstances({ home: user.home }),
      { servers: ({ cwd }, events) => user.connections(events, cwd) },
    );
    const tab = await web.watch();
    const finished = (sent: Awaited<ReturnType<typeof web.comment>>) =>
      until("done", async () => {
        const task = await web.taskOf(sent);
        return task?.finishedAt ? task : undefined;
      });
    const idle = () =>
      until("idle", () =>
        controller.state().instances.every((i) => i.status === "idle"),
      );
    const root = await web.comment("Hello");
    await finished(root);
    await idle();
    expect(service.requests[0]?.system).not.toContain("About fresh");

    await user.addSkill("fresh");
    await user.setServers({
      wiki: testServer(),
      login: { url: server.url, exposure: "direct" },
    });
    tab.act({ type: "reload", target: {} });
    await until(
      "the servers",
      () => tab.state().mcpServers.filter((s) => s.status !== "connecting")[1],
    );
    await until("the skill", () => tab.state().skills.includes("fresh"));
    // The skills and the tools are saved by calls of their own.
    await until("the saved tools", async () => {
      const known = await web.user.manageRoles.getKnownTools();
      return known.skills.includes("fresh") && known.mcpTools.wiki;
    });
    expect(await web.user.manageRoles.getKnownTools()).toEqual({
      skills: ["fresh"],
      extensions: [],
      mcpTools: { wiki: ["search", "delete_page"], login: [] },
    });

    const comment = await web.user.comments.replyToComment(root.id, {
      body: "Who am I?",
    });
    const signal = await web.user.comments.sendQueuedComments();
    if (!signal) throw new Error("Nothing was sent");
    // A busy computer can give the first task more than one request.
    const asked = await until("request", () =>
      service.requests.find((r) =>
        r.messages.some((m) => m.text.includes("Who am I")),
      ),
    );
    // The conversation is still there.
    expect(JSON.stringify(asked.messages)).toContain("Hello");
    expect(asked.system).toContain("About fresh");
    expect(asked.tools).toContain("mcp__wiki__search");
    expect(asked.tools).not.toContain("mcp__login__whoami");
    // The instance works, and you sign in meanwhile.
    tab.act({ type: "mcp", name: "login", do: "sign-in" });
    const page = await until(
      "page",
      () => tab.state().mcpServers.find((s) => s.signInPage)?.signInPage,
    );
    await fetch(page);
    await until("signed in", () =>
      tab.state().mcpServers.every((s) => s.status === "connected"),
    );
    release();
    const task = await finished({ id: comment.id, signal });
    expect(task.summary).toContain("signed in as Kim");
  },
  LIMIT_MS,
);
