/** A controller and the web app with a login. The test plays what the agents call. */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { join } from "node:path";
import { MissingSecretStoreError } from "../src/infrastructure/adapters/secret-store.ts";
import {
  type AppLink,
  linkToApp,
} from "../src/infrastructure/controller/app-link.ts";
import {
  CONTROLLER_KEY_VARIABLE,
  controllerConnection,
} from "../src/infrastructure/controller/controller-key.ts";
import { piDir } from "../src/infrastructure/controller/instance-process.ts";
import { EMPTY_CONTROLLER_STATE } from "../src/infrastructure/protocol/agents.ts";
import type {
  ControllerSetup,
  RoleToken,
} from "../src/infrastructure/protocol/controller.ts";
import { ownPublicKey } from "../src/infrastructure/shared/find-connection.ts";
import { withoutKeyVariables } from "../src/infrastructure/shared/model-variables.ts";
import { TIMERS } from "../src/infrastructure/shared/timers.ts";
import {
  DECIDE_AND_SEND_WORK,
  EDIT,
  EVERYTHING,
  type Signal,
} from "../src/model/index.ts";
import { webAppWithLogin } from "./support/web-app.ts";
import { savedFile } from "./support/workspace.ts";

const EDITOR = "hyperagentic.editor";
const WRITER = "hyperagentic.implementer";

let web: Awaited<ReturnType<typeof webAppWithLogin>>;
beforeAll(async () => {
  web = await webAppWithLogin({ second: "Second" });
});
afterAll(() => web[Symbol.asyncDispose]());

const url = () => web.url.origin;
const links: AppLink[] = [];
/** Ends when a controller hears that somebody looks at a console. */
let shown = Promise.withResolvers<void>();
afterEach(async () => {
  setSystemTime();
  for (const link of links.splice(0)) {
    // The web app keeps the place of a controller that did not say goodbye.
    link.tell("bye");
    await Bun.sleep(3);
    link.close();
  }
});

/** Connects as the controller of an initiative, and waits until it is accepted or refused. */
async function connect(initiativeId: string, key = web.keys.controller.token) {
  const setup = Promise.withResolvers<ControllerSetup>();
  const latest: { setup?: ControllerSetup } = {};
  const link = linkToApp({
    find: async () => ({ url: url(), key }),
    initiativeId,
    controllerId: crypto.randomUUID(),
    hear: (name, data) => {
      if (name === "console" && (data as { type: string }).type === "show") {
        shown.resolve();
      }
      if (name !== "setup") return;
      latest.setup = data as ControllerSetup;
      setup.resolve(latest.setup);
    },
    onConnection: () => {},
    onRefused: (reason) => setup.reject(new Error(reason)),
  });
  links.push(link);
  await setup.promise;
  const tokenOf = async (roleId: string) =>
    ((await link.call("roleToken", { roleId })) as RoleToken).token;
  return { link, latest, tokenOf };
}

const until = async (what: string, check: () => unknown) => {
  for (let i = 0; i < 3000; i++) {
    if (await check()) return;
    await Bun.sleep(1);
  }
  throw new Error(`Never happened: ${what}`);
};

describe("a controller", () => {
  test("calls tools only for a role, and only in its own initiative", async () => {
    const first = await connect("first");
    const second = await connect("second");
    const outline = (link: AppLink, token?: string) =>
      link.call("tool", {
        name: "atelier_outline",
        input: {},
        ...(token ? { token } : {}),
      });
    await expect(outline(first.link)).rejects.toThrow("token");
    await expect(
      outline(first.link, web.keys.controller.token),
    ).rejects.toThrow("which role");

    // Both have the same key.
    const [one, two] = [
      await first.tokenOf(EDITOR),
      await second.tokenOf(EDITOR),
    ];
    expect(await outline(first.link, one)).toMatchObject({
      data: { initiative: { id: "first" } },
    });
    expect(await outline(second.link, two)).toMatchObject({
      data: { initiative: { id: "second" } },
    });
    await expect(outline(first.link, two)).rejects.toThrow("first");
    await expect(outline(second.link, one)).rejects.toThrow("second");
  });

  test("saves for a role only what the role may, and follows its file at once", async () => {
    const { link, tokenOf } = await connect("first");
    const token = await tokenOf(EDITOR);
    const run = () =>
      link.call("operation", {
        name: "scaffold-page",
        input: {},
        token,
      });
    const refused = async () =>
      run().then(
        () => "",
        (err: Error) => err.message,
      );
    // The input is wrong, so it got through to the operation.
    expect(await refused()).not.toContain("permission");
    const permissions = `/api/initiatives/first/roles/${EDITOR}/permissions`;
    const starts = [{ set: EDIT }, { set: DECIDE_AND_SEND_WORK }];
    const seen = { allow: starts, block: [] };
    const next = { ...seen, block: ["read"] };
    const change = async (key: typeof web.keys.admin, body: object) =>
      (await web.ask(key, "PUT", permissions, body)).status;
    expect(await change(web.keys.cli, { seen, next })).toBe(403);
    expect(await change(web.keys.admin, { seen: next, next: seen })).toBe(400);
    expect(await change(web.keys.admin, { seen, next })).toBe(200);
    await expect(
      link.call("tool", { name: "atelier_outline", input: {}, token }),
    ).rejects.toThrow('permission "read"');
    expect(await change(web.keys.admin, { seen: next, next: null })).toBe(200);
    await link.call("tool", { name: "atelier_outline", input: {}, token });
  });

  test("turns an answer that only selects an option into a decision and its task", async () => {
    const options = [{ id: "ten", label: "Ten minutes" }];
    const asAdmin = async (path: string, body: object) => {
      const { status } = await web.ask(
        web.keys.admin,
        "POST",
        `/api/initiatives/first/playbooks/hyperagentic/${path}`,
        body,
      );
      expect([path, status]).toEqual([path, 200]);
    };
    await web.useCases.contentChanges.inInitiative("first", () =>
      web.useCases.saveRecord.upsertRecord(
        "questions",
        { title: "How long?", options },
        "expiry",
      ),
    );
    await asAdmin("questions/expiry/answer", { selectedOptionIds: ["ten"] });

    const { link, tokenOf } = await connect("first");
    await typeInConsole(link, "editor-1", web.keys.admin.token);
    const { claimId } = (await link.call("message", {
      text: "Record my answer",
      agent: EDITOR,
      instance: "editor-1",
      claimForMs: 60_000,
    })) as { readonly claimId: string };
    const run = async (roleId: string, name: string, input: object) =>
      link.call("operation", {
        name,
        input,
        claimId,
        token: await tokenOf(roleId),
      });
    const decision = {
      records: [
        {
          collection: "decisions",
          id: "expiry",
          data: {
            title: "Expiry",
            verdict: "Ten minutes",
            status: "accepted",
            approval: { kind: "question", id: "expiry" },
          },
        },
      ],
    };
    expect(await run(EDITOR, "apply-change-set", decision)).toMatchObject({
      conflicts: [],
    });
    const saved = await web.useCases.contentChanges.inInitiative("first", () =>
      web.useCases.readContent.getRecord("decisions", "expiry"),
    );
    expect(saved?.data).toMatchObject({
      status: "accepted",
      approval: { quote: "Ten minutes", answeredIn: "browser" },
    });
    // A role without `decide` can propose, but not settle, undo, or answer anything.
    const settles = async (collection: string, id: string, data: object) =>
      run(WRITER, "apply-change-set", {
        records: [{ collection, id, data: { title: id, ...data } }],
      });
    const approval = { kind: "question", id: "expiry" };
    for (const [collection, id, data] of [
      ["decisions", "own", { verdict: "A", status: "accepted", approval }],
      ["decisions", "expiry", { verdict: "Ten minutes", status: "proposed" }],
      ["questions", "open", { status: "answered" }],
    ] as const) {
      const { conflicts } = (await settles(collection, id, data)) as {
        readonly conflicts: readonly object[];
      };
      expect([id, conflicts.length]).toEqual([id, 1]);
    }
    expect(
      await settles("decisions", "idea", { verdict: "A", status: "proposed" }),
    ).toMatchObject({ conflicts: [] });
    const task = { decision: "expiry" };
    await expect(run(WRITER, "request-decision-task", task)).rejects.toThrow(
      'permission "send-work"',
    );
    expect(await run(EDITOR, "request-decision-task", task)).toMatchObject({
      data: { sent: true },
    });
  });

  test("saves what somebody typed in a console as theirs, and nothing without a name", async () => {
    const instance = "editor-2";
    const { link, tokenOf } = await connect("first");
    const inFirst = <T>(fn: () => Promise<T>) =>
      web.useCases.contentChanges.inInitiative("first", fn);
    const read = async (collection: string, id: string) =>
      (await inFirst(() => web.useCases.readContent.getRecord(collection, id)))
        ?.data;
    await inFirst(() =>
      web.useCases.saveRecord.upsertRecord(
        "questions",
        { title: "Now?", options: [{ id: "yes", label: "Yes" }] },
        "now",
      ),
    );
    const answer = { collection: "questions", id: "now", instance };
    const reply = () =>
      link.call("answer", { ...answer, selected: [0], text: "" });
    const message = () =>
      link.call("message", {
        text: "Decide this",
        agent: EDITOR,
        instance,
        claimForMs: 60_000,
      });
    await expect(reply()).rejects.toThrow("who typed this");
    await expect(message()).rejects.toThrow("who typed this");

    // Only an admin types in a console. A key without that right leaves no name.
    const reader = await web.invite("Watcher", { lists: EVERYTHING });
    await typeInConsole(link, instance, reader.token);
    await expect(message()).rejects.toThrow("who typed this");

    const other = await web.invite("Other admin", { lists: EVERYTHING });
    await web.access.managePeople.makeAdmin(
      web.keys.admin.key.id,
      other.key.person,
    );
    await typeInConsole(link, instance, other.token);
    await reply();
    expect(await read("questions", "now")).toMatchObject({
      answer: { by: { name: "Other admin", kind: "user" } },
    });
    const { claimId, tasks } = (await message()) as {
      readonly claimId: string;
      readonly tasks: readonly { readonly id: string }[];
    };
    const { signals } = (await (
      await web.ask(web.keys.admin, "GET", "/api/initiatives/first")
    ).json()) as { readonly signals: readonly Signal[] };
    const typed = signals
      .flatMap((signal) => signal.tasks)
      .find((task) => task.id === tasks[0]?.id);
    expect(typed?.sender).toMatchObject([{ name: "Other admin" }]);

    const accept = async (id: string, messageId: string) =>
      link.call("operation", {
        name: "apply-change-set",
        claimId,
        token: await tokenOf(EDITOR),
        messages: [
          { id: messageId, text: "Use A", at: new Date().toISOString() },
        ],
        input: {
          records: [
            {
              collection: "decisions",
              id,
              data: {
                title: id,
                verdict: "A",
                status: "accepted",
                approval: { kind: "message" },
              },
            },
          ],
        },
      });
    link.tell("typed", { instance, messageId: "run-1.1" });
    await accept("typed", "run-1.1");
    expect(await read("decisions", "typed")).toMatchObject({
      status: "accepted",
      approval: { quote: "Use A" },
    });
    // The controller cannot make up what somebody typed.
    expect(await accept("made-up", "run-1.2")).toMatchObject({
      conflicts: [{ reason: expect.stringContaining("did not type") }],
    });
    // Nor can it say so long after somebody typed.
    setSystemTime(Date.now() + 5 * 60_000);
    try {
      link.tell("typed", { instance, messageId: "run-1.3" });
      expect(await accept("late", "run-1.3")).toMatchObject({
        conflicts: [{ reason: expect.stringContaining("did not type") }],
      });
      await expect(message()).rejects.toThrow("who typed this");
    } finally {
      setSystemTime();
    }
    await web.access.manageKeys.end(web.keys.admin.key.id, other.key.id);
    expect(await accept("ended", "run-1.1")).toMatchObject({
      conflicts: [{ reason: expect.stringContaining("may decide") }],
    });
    expect(await read("decisions", "ended")).toBeUndefined();
    await expect(message()).rejects.toThrow();
  });

  test("may do nothing itself, and a role token cannot end its key", async () => {
    const key = web.keys.controller;
    const ask = async (token: string, method: string, path: string) =>
      (
        await fetch(new URL(path, web.url), {
          method,
          headers: { Authorization: `Bearer ${token}` },
        })
      ).status;
    expect(await ask(key.token, "GET", "/api/initiatives/first")).toBe(403);
    const { tokenOf } = await connect("first");
    const token = await tokenOf(EDITOR);
    expect(await ask(token, "DELETE", "/api/key")).toBe(403);
    expect(await ask(token, "GET", "/api/saved-keys")).toBe(403);
    expect(await ask(key.token, "GET", "/api/saved-keys")).toBe(200);
  });
});

describe("what an admin sees about a role", () => {
  test("a wider file waits, and only an admin in a browser can allow it", async () => {
    const roleUrl = `/api/initiatives/first/roles/${WRITER}`;
    const file = savedFile(
      web.dir,
      ...["initiatives", "first", "roles", `${WRITER}.json`],
    );
    await file.write(JSON.stringify({ allow: "everything" }));
    const state = await watch("first", web.keys.admin.token);
    const waiting = () =>
      state().roleAccess[WRITER]?.waiting.map((p: { name: string }) => p.name);
    await until("waits", () => waiting()?.includes("decide"));
    const seen = waiting();
    const allow = async (key: typeof web.keys.admin) =>
      (await web.ask(key, "POST", `${roleUrl}/allow`, { seen })).status;
    expect(await allow(web.keys.cli)).toBe(403);
    expect(await allow(web.keys.admin)).toBe(200);
    await until("allowed", () => waiting()?.length === 0);
    await file.write("{}");
  });

  test("a stronger CLI key blocks the shell, and only admins see which", async () => {
    // The key of the CLI may do everything.
    const { link } = await connect("first");
    expect(await link.call("shell", { roleId: WRITER })).toContain(
      "blocked this command",
    );
    for (const roleId of [EDITOR, "hyperagentic.architect", "assistant"]) {
      expect([roleId, await link.call("shell", { roleId })]).toEqual([
        roleId,
        null,
      ]);
    }
    const guest = await web.invite("Reader", { lists: EVERYTHING });
    const [admin, other] = [
      await watch("first", web.keys.admin.token),
      await watch("first", guest.token),
    ];
    const block = (state: typeof admin) =>
      state().roleAccess[WRITER]?.shellBlocks[0];
    await until("blocked", () => block(admin) && block(other));
    expect(block(admin).key).toEqual({ name: "cli", person: "Sam" });
    expect(block(other).key).toBeUndefined();
  });

  test("trust needs an admin, and reaches the controller", async () => {
    const { latest } = await connect("first");
    expect(latest.setup?.trusted).toBeNull();
    const guest = await web.invite("Other", { lists: EVERYTHING });
    const answer = async (token: string) => {
      const state = await watch("first", token);
      state.send({ type: "trust-project", trusted: true });
      await Bun.sleep(25);
    };
    await answer(guest.token);
    await answer(web.keys.cli.token);
    expect(latest.setup?.trusted).toBeNull();
    await answer(web.keys.admin.token);
    await until("trusted", () => latest.setup?.trusted === true);
  });
});

/** Types in the console of an instance, as the browser of whoever has this key. */
/** The web app takes messages in their order, so it has the text when the console is shown. */
async function typeInConsole(link: AppLink, instance: string, key: string) {
  link.tell("state", {
    ...EMPTY_CONTROLLER_STATE,
    instances: [
      {
        id: instance,
        roleId: EDITOR,
        status: "idle",
        contextTokens: 0,
      },
    ],
  });
  // The answer to this comes after the web app has read the line before it.
  await link.call("roleToken", { roleId: EDITOR });
  const at = new URL(
    `/api/initiatives/first/agents/console/${instance}`,
    web.url,
  );
  at.protocol = "ws:";
  const socket = new WebSocket(at);
  shown = Promise.withResolvers();
  socket.onclose = ({ code }) =>
    shown.reject(new Error(`The console closed: ${code}`));
  socket.onopen = () => {
    for (const message of [
      { type: "key", key },
      { type: "input", data: "x" },
      { type: "size", cols: 80, rows: 24 },
    ]) {
      socket.send(JSON.stringify(message));
    }
  };
  await shown.promise;
  socket.close();
}

/** What a browser tab with this key gets. */
async function watch(initiativeId: string, key: string) {
  const at = new URL(`/api/initiatives/${initiativeId}/agents/state`, web.url);
  at.protocol = "ws:";
  const socket = new WebSocket(at);
  // biome-ignore lint/suspicious/noExplicitAny: It is what the browser parses.
  let state: any;
  socket.onmessage = ({ data }) => {
    state = JSON.parse(String(data));
  };
  socket.onopen = () => socket.send(JSON.stringify({ type: "key", key }));
  await until("state", () => state);
  return Object.assign(() => state, {
    send: (message: object) => socket.send(JSON.stringify(message)),
  });
}

describe("the key of the controller", () => {
  const connection = (
    over: Partial<Parameters<typeof controllerConnection>[0]> = {},
  ) => {
    const said: string[] = [];
    const own = web.machine.machine;
    return {
      said,
      find: controllerConnection({
        workspaceDir: web.dir,
        url: url(),
        store: own.secrets,
        machine: own,
        say: (text) => said.push(text),
        hasStopped: () => false,
        timers: {
          ...TIMERS,
          sleep: async (ms) => {
            setSystemTime(Date.now() + ms);
            await Bun.sleep(1);
          },
        },
        ...over,
      }),
    };
  };
  const allow = async (said: readonly string[]) => {
    await until("the code", () => said.some((s) => s.startsWith("Code: ")));
    const code = said.join("\n").match(/Code: (\S+)/)?.[1];
    const answer = await web.ask(
      web.keys.admin,
      "POST",
      "/api/access-requests/allow",
      { code, name: "Agents", block: [] },
    );
    expect(answer.status).toBe(200);
  };

  test("comes with a code that an admin allows, and is saved for the next start", async () => {
    const { find, said } = connection();
    const found = find();
    await allow(said);
    const { key } = (await found) ?? {};
    expect(key).toBeString();
    expect(said.join("\n")).not.toContain(key ?? "");

    const again = connection();
    expect((await again.find())?.key).toBe(key as string);
    expect(again.said).toEqual([]);
  }, 20_000);

  test("goes to no web app with another signing key", async () => {
    await using other = await webAppWithLogin();
    const sent: string[] = [];
    const { find } = connection({
      url: other.url.origin,
      store: {
        get: async (name) => {
          sent.push(name);
          return "secret";
        },
        set: async () => {},
        delete: async () => {},
      },
    });
    await expect(find()).rejects.toThrow("No key was sent");
    expect(sent.filter((name) => name.startsWith("controller:"))).toEqual([]);
  });

  test("comes from a variable only where there is no password store", async () => {
    const missing = () => Promise.reject(new MissingSecretStoreError());
    const none = { get: missing, set: missing, delete: missing };
    const locked = () => Promise.reject(new Error("It is locked."));
    process.env[CONTROLLER_KEY_VARIABLE] = web.keys.controller.token;
    try {
      expect((await connection({ store: none }).find())?.key).toBe(
        web.keys.controller.token,
      );
      const store = { get: locked, set: locked, delete: locked };
      await expect(connection({ store }).find()).rejects.toThrow("locked");
      const empty = connection({
        store: { get: async () => null, set: async () => {}, delete: missing },
        hasStopped: () => true,
      });
      await expect(empty.find()).rejects.toThrow();
      expect(empty.said.join("\n")).toContain("Code: ");

      process.env.ATELIER_PUBLIC_KEY = "A".repeat(43);
      await expect(connection({ store: none }).find()).rejects.toThrow(
        "is not the public half",
      );
      process.env.ATELIER_PUBLIC_KEY =
        (await ownPublicKey(web.machine.machine)) ?? "";
      expect((await connection({ store: none }).find())?.key).toBeString();
    } finally {
      delete process.env[CONTROLLER_KEY_VARIABLE];
      delete process.env.ATELIER_PUBLIC_KEY;
    }
  });

  test("reaches no agent, and no variable chooses the folder of Pi", async () => {
    expect(
      withoutKeyVariables({
        ATELIER_KEY: "a",
        ATELIER_SIGNING_KEY: "b",
        [CONTROLLER_KEY_VARIABLE]: "c",
        ATELIER_MODEL_KEY: "d",
        PATH: "/bin",
      }),
    ).toEqual({ PATH: "/bin" });
    const env = { PI_CODING_AGENT_DIR: "/tmp/theirs", HOME: "/tmp/other" };
    expect(piDir(env, true)).toBe("/tmp/theirs");
    expect(piDir(env, false)).not.toContain("/tmp/");
    expect(piDir(env, false)).toEndWith(join(".pi", "agent"));
  });
});
