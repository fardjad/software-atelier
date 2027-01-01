import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { IssuedKey } from "../src/application/access/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { WorkspaceServerExtension } from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { EMPTY_CONTROLLER_STATE } from "../src/infrastructure/protocol/agents.ts";
import { createAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import { computeRecordRevision, localNameOf } from "../src/model/index.ts";
import { signInAsYou, testMachine } from "./support/access.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { serverWithLogin } from "./support/server.ts";
import { aMoment, until } from "./support/turns.ts";
import { repositoryOf } from "./support/workspace.ts";

/** What code saves inside of a request, and what a person or a key with fewer permissions sees. */
let web: Awaited<ReturnType<typeof serverWithLogin>>;
beforeEach(async () => {
  web = await serverWithLogin({ second: "Second" });
});
afterEach(() => web[Symbol.asyncDispose]());

const FIRST = "/api/initiatives/first";
const PLAYBOOK = `${FIRST}/playbooks/hyperagentic`;
const only = (...names: string[]) => ({
  lists: { allow: names.map((permission) => ({ permission })), block: [] },
});
const post = (key: IssuedKey, path: string, body: object = {}) =>
  web.ask(key, "POST", `${PLAYBOOK}/${path}`, body);

const inFirst = <T>(fn: () => Promise<T>) =>
  web.useCases.contentChanges.inInitiative("first", fn);
const save = (collection: string, id: string, data: object) =>
  inFirst(() =>
    web.useCases.saveRecord.upsertRecord(collection, { ...data }, id),
  );
const read = async (collection: string, id: string) =>
  (await inFirst(() => web.useCases.readContent.getRecord(collection, id)))
    ?.data as Record<string, unknown> | undefined;
const quote = { kind: "quote", quote: "Yes" };
const decision = (more: object = {}) => ({
  title: "Use A",
  verdict: "A",
  rationale: "Because",
  ...more,
});
const page = (slug: string, more: object = {}) =>
  inFirst(() =>
    web.useCases.savePage.upsertPage({
      slug,
      phase: "discuss",
      pageType: "note",
      title: slug,
      summary: "",
      body: "Text",
      ...more,
    }),
  );

/** Runs a command with a key, and returns why it failed. */
async function command(key: IssuedKey, ...argv: readonly string[]) {
  const info = await (await fetch(new URL("/api/server", web.url))).json();
  const answer = await web.ask(key, "POST", "/api/command", {
    argv,
    session: info.commandSession,
    workspace: web.dir,
  });
  return (await answer.json()) as { stdout: string; error?: string };
}

describe("somebody who may change records but not decide", () => {
  /** A browser key of somebody else, and a key of a CLI. */
  const writers = async () => {
    const may = only("read", "write");
    return [await web.invite("Writer", may), await web.make("cli", may)];
  };

  test("cannot accept, confirm, replace, take back, or answer", async () => {
    await save("decisions", "proposed", decision());
    await save(
      "decisions",
      "accepted",
      decision({ status: "accepted", approval: quote }),
    );
    await save(
      "decisions",
      "other",
      decision({ status: "accepted", approval: quote }),
    );
    await save("questions", "open", { title: "Which?" });
    await save("questions", "answered", {
      title: "Which?",
      status: "answered",
      answer: {
        selectedOptionIds: [],
        freeText: "A",
        answeredAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const accepted = await read("decisions", "accepted");
    const answered = await read("questions", "answered");
    const confirmation = [
      "decisions",
      "accepted",
      {
        ...accepted,
        approval: { ...quote, confirmedAt: "2026-01-01T00:00:00.000Z" },
      },
    ] as const;
    const tries: readonly (readonly [string, string, object])[] = [
      [
        "decisions",
        "proposed",
        decision({ status: "accepted", approval: quote }),
      ],
      ["decisions", "new", decision({ status: "accepted", approval: quote })],
      ["decisions", "accepted", decision({ status: "proposed" })],
      [
        "decisions",
        "accepted",
        decision({
          verdict: "B",
          status: "accepted",
          approval: { kind: "quote", quote: "No, B" },
        }),
      ],
      [
        "decisions",
        "accepted",
        decision({
          status: "replaced",
          replacement: { by: ["other"], approval: quote },
        }),
      ],
      [
        "questions",
        "open",
        {
          title: "Which?",
          status: "answered",
          answer: {
            selectedOptionIds: [],
            freeText: "B",
            answeredAt: "2026-01-01T00:00:00.000Z",
          },
        },
      ],
      ["questions", "answered", { title: "Which?", status: "open" }],
    ];
    for (const key of await writers()) {
      // From a CLI, a confirmation is ignored, whatever it may do.
      const own = key.key.kind === "user" ? [...tries, confirmation] : tries;
      for (const [collection, id, data] of own) {
        const what = `${key.key.kind} ${collection}/${id}`;
        const sent = await web.ask(
          key,
          "PUT",
          `${PLAYBOOK}/records/${collection}/${id}`,
          data,
        );
        expect([what, sent.ok, await sent.text()]).toEqual([
          what,
          false,
          expect.stringContaining("`decide`"),
        ]);
        const { error } = await command(
          key,
          "hyperagentic",
          "record",
          "upsert",
          collection,
          "--id",
          id,
          "--json",
          JSON.stringify(data),
        );
        expect([what, error]).toEqual([
          what,
          expect.stringContaining("`decide`"),
        ]);
      }
      for (const [collection, id] of [
        ["decisions", "accepted"],
        ["questions", "answered"],
      ]) {
        const path = `${PLAYBOOK}/records/${collection}/${id}`;
        expect((await web.ask(key, "DELETE", path)).ok).toBe(false);
        const argv = ["record", "delete", collection ?? "", id ?? ""];
        const { error } = await command(key, "hyperagentic", ...argv);
        expect(error).toContain("`decide`");
      }
      expect((await post(key, "decisions/proposed/accept")).status).toBe(403);
      expect((await post(key, "questions/open/answer")).status).toBe(403);
    }
    expect(await read("decisions", "accepted")).toEqual(accepted);
    expect(await read("questions", "answered")).toEqual(answered);
  });

  test("can change the words around it, and delete what nobody decided", async () => {
    const accepted = decision({ status: "accepted", approval: quote });
    await save("decisions", "accepted", accepted);
    for (const key of await writers()) {
      await save("decisions", "proposed", decision());
      await save("questions", "open", { title: "Which?" });
      const rationale = `Changed by ${key.key.kind}`;
      const sent = await web.ask(
        key,
        "PUT",
        `${PLAYBOOK}/records/decisions/accepted`,
        { ...accepted, rationale },
      );
      expect(sent.status).toBe(200);
      expect(await read("decisions", "accepted")).toMatchObject({ rationale });
      for (const path of ["decisions/proposed", "questions/open"]) {
        const gone = `${PLAYBOOK}/records/${path}`;
        expect((await web.ask(key, "DELETE", gone)).status).toBe(200);
      }
      await page("built", { body: "It is built." });
      const plan = (status: "pending" | "done") => ({
        title: "P",
        steps: [
          {
            id: crypto.randomUUID(),
            title: "A",
            status,
            carriesOut: ["built"],
          },
        ],
      });
      await save("plan", "default", plan("pending"));
      await page("the-plan", { phase: "plan", pageType: "executable-plan" });
      const reasons = { built: "Enough" };
      const early = await web.ask(key, "POST", `${FIRST}/archive`, {
        ...{ pages: ["built"], reasons },
      });
      expect(early.status).toBe(400);
      expect(await early.text()).toContain("permission `decide`");
      await inFirst(() =>
        web.useCases.archive.archive({
          ...{ pages: ["built"], reasons },
          basis: { kind: "quote", quote: "Enough" },
        }),
      );
      const back = await web.ask(key, "POST", `${FIRST}/unarchive`, {
        pages: ["built"],
      });
      expect([back.status, await back.text()]).toEqual([
        ...[400, expect.stringContaining("permission `decide`")],
      ]);
      await inFirst(() =>
        web.useCases.unarchive.unarchive({
          ...{ pages: ["built"] },
          basis: { kind: "quote", quote: "We need it" },
        }),
      );
      await save("plan", "default", plan("done"));
      await inFirst(() => web.useCases.reconcile.markArtifactsReconciled());
      const closed = await web.ask(key, "POST", `${FIRST}/archive`);
      expect([closed.status, await closed.text()]).toEqual([
        200,
        expect.anything(),
      ]);
      await save("decisions", "accepted", accepted).catch(() => {});
    }
  });
});

describe("an action saves its own work for somebody who may not change records", () => {
  test("answering and accepting, with read, comment, and decide", async () => {
    const key = await web.invite("Decider", only("read", "comment", "decide"));
    await save("questions", "q", { title: "Which?" });
    await save("decisions", "d", decision());
    const answer = await post(key, "questions/q/answer", { freeText: "A" });
    expect([answer.status, await answer.text()]).toEqual([
      200,
      expect.anything(),
    ]);
    expect((await read("questions", "q"))?.status).toBe("answered");
    const proposed = await inFirst(() =>
      web.useCases.readContent.getRecord("decisions", "d"),
    );
    const accept = await post(key, "decisions/d/accept", {
      revision: proposed && computeRecordRevision(proposed),
    });
    expect([accept.status, await accept.text()]).toEqual([
      200,
      expect.anything(),
    ]);
    expect(await read("decisions", "d")).toMatchObject({ status: "accepted" });
    // The record itself stays closed.
    const path = `${PLAYBOOK}/records/decisions/d`;
    expect((await web.ask(key, "PUT", path, decision())).status).toBe(403);
  });

  test("the last answer of a grilling round", async () => {
    await page("login");
    const sender = await web.invite("Sender", only("read", "send-work"));
    const start = await post(sender, "grillings", { page: "login" });
    expect(start.status).toBe(201);
    const claimed = await web.useCases.claimTasks.claimNext();
    await inFirst(() =>
      web.useCases.runOperation.runOperation("save-grilling-round", {
        page: "login",
        summary: "Looked at it",
        questions: [{ id: "q1", title: "Which?" }],
      }),
    );
    await web.useCases.finishTasks.finish({
      taskIds: claimed?.tasks.map((t) => t.id) ?? [],
      claimId: claimed?.claimId ?? "",
      result: "done",
      summary: "Done",
    });
    const decider = await web.invite("Decider", only("read", "decide"));
    const answer = await post(decider, "questions/q1/answer", {
      freeText: "A",
    });
    expect([answer.status, await answer.text()]).toEqual([
      200,
      expect.anything(),
    ]);
    // The answer is there, and the next round waits.
    expect((await read("questions", "q1"))?.status).toBe("answered");
    const { signals } = await (
      await web.ask(web.keys.admin, "GET", FIRST)
    ).json();
    const next = signals.at(-1).tasks[0];
    expect(next.message).toContain("Which? (question q1): A");
    // Whoever may not send work can still answer, but somebody else has to send what follows.
    expect(next).toMatchObject({
      sender: [{ name: "Decider" }],
      waitsForSenderSince: expect.any(String),
    });
  });

  test("executing a plan and closing a gap", async () => {
    const key = await web.invite("Sender", only("read", "send-work"));
    await save("plan", "default", {
      title: "P",
      steps: [
        {
          id: "a",
          title: "Build a",
          description: "Build it",
          acceptanceCriteria: ["Works"],
        },
      ],
    });
    const run = await post(key, "plan/execute");
    expect([run.status, await run.text()]).toEqual([201, expect.anything()]);
    await inFirst(() =>
      web.useCases.manageInitiatives.updateInitiative({
        enabledPhases: ["discover"],
      }),
    );
    await page("slow", { phase: "discover", pageType: "problem-brief" });
    const gap = await post(key, "chains/slow/close-gap", {
      gap: "no-discussion",
    });
    expect([gap.status, await gap.text()]).toEqual([201, expect.anything()]);
    const { enabledPhases } = await inFirst(() =>
      web.useCases.manageInitiatives.getInitiative(),
    );
    expect(enabledPhases).toContain("discuss");
    // With the same key, the phases cannot be changed on their own.
    expect(
      (await web.ask(key, "PATCH", FIRST, { enabledPhases: ["discover"] }))
        .status,
    ).toBe(403);
  });
});

test("a route of an extension saves only what its caller or its need allows", async () => {
  await using machine = await testMachine();
  const registerRoutes: WorkspaceServerExtension["registerRoutes"] = ({
    router,
    needs,
    atelier,
  }) => {
    const saveOne = () =>
      atelier.upsertRecord(
        "glossary",
        { area: "A", term: "T", definition: "D" },
        "t",
      );
    router.get("/declared", needs("read"), async (c) =>
      c.json(await saveOne()),
    );
    router.get("/quiet", async (c) => c.json(await saveOne()));
    router.get("/own-work", needs("read", { saves: ["glossary"] }), async (c) =>
      c.json(await saveOne()),
    );
    router.get("/limit", needs("write"), async (c) =>
      c.json(await atelier.updateInitiative({ agentLimitPerDay: 5 })),
    );
    router.get("/operation", needs("read"), async (c) =>
      c.json(
        await atelier.runOperation("apply-change-set", {
          pages: [{ slug: "p", phase: "discuss", title: "P", body: "B" }],
        }),
      ),
    );
  };
  const { app } = await createAppWithExtensions({
    useCases: createTestUseCases(repositoryOf(web.dir), new InMemoryEventBus()),
    events: new InMemoryEventBus(),
    workspaceDir: web.dir,
    port: 0,
    selfDev: false,
    login: machine.machine,
    extensions: [{ id: "words", module: { operations: [], registerRoutes } }],
  });
  const access = await machine.open(web.dir);
  const admin = await signInAsYou(access);
  const cli = (...names: string[]) =>
    access.manageKeys.make(admin.key.id, {
      kind: "cli",
      name: "cli",
      limits: only(...names),
    });
  const get = async ({ token }: IssuedKey, path: string) =>
    (
      await app.request(`${FIRST}/extensions/words/${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).status;
  const reader = await cli("read");
  for (const path of ["declared", "quiet", "operation"]) {
    expect([path, await get(reader, path)]).toEqual([path, 403]);
  }
  expect(await read("glossary", "t")).toBeUndefined();
  expect(await get(reader, "own-work")).toBe(200);
  const writer = await cli("read", "write");
  for (const path of ["declared", "quiet"]) {
    expect(await get(writer, path)).toBe(200);
  }
  // What the agents may cost is up to an admin.
  expect(await get(writer, "limit")).toBe(403);
  expect(await get(admin, "limit")).toBe(200);
});

describe("a key for one initiative", () => {
  const limited = async () => {
    const initiative = await inFirst(() =>
      web.useCases.manageInitiatives.getInitiative(),
    );
    return web.make("cli", {
      lists: { allow: "everything", block: [] },
      initiatives: [localNameOf(initiative)],
    });
  };

  test("finds no other one in a list", async () => {
    const key = await limited();
    await web.useCases.manageInitiatives.openInitiative("second");
    const lists = [
      await (await web.ask(key, "GET", "/api/initiatives")).text(),
      await (await web.ask(key, "GET", FIRST)).text(),
      (await command(key, "initiative", "list")).stdout,
      JSON.stringify(await command(key, "page", "list")),
      JSON.stringify(await command(key, "outline", "--initiative", "nothing")),
    ];
    for (const text of lists) expect(text).not.toMatch(/second/i);
    expect(lists[0]).toContain("first");
    expect(lists[2]).toContain("first");
  });

  test("hears of no change in another one, and nothing after it ended", async () => {
    const key = await limited();
    const listen = async (by: IssuedKey) => {
      const url = new URL("/api/events", web.url);
      url.protocol = "ws:";
      const socket = new WebSocket(url);
      const heard: string[] = [];
      const ready = Promise.withResolvers<void>();
      const closed = Promise.withResolvers<number>();
      socket.onopen = () =>
        socket.send(JSON.stringify({ type: "key", key: by.token }));
      socket.onmessage = ({ data }) => {
        // Every tab hears that keys changed, but not whose.
        if (!String(data).includes("access-changed")) heard.push(String(data));
        ready.resolve();
      };
      socket.onclose = ({ code }) => closed.resolve(code);
      await ready.promise;
      return { heard, socket, closed: closed.promise };
    };
    const own = await listen(key);
    const all = await listen(web.keys.admin);
    const write = (initiative: string, slug: string) =>
      web.ask(web.keys.admin, "POST", `/api/initiatives/${initiative}/pages`, {
        slug,
        phase: "discuss",
        title: "P",
      });
    // What was saved before the tabs opened can still arrive.
    await aMoment();
    const count = own.heard.length;
    const allBefore = all.heard.length;
    await write("second", "p");
    await until("heard", () => all.heard.length > allBefore);
    await aMoment();
    expect(own.heard.length).toBe(count);
    await write("first", "p");
    await until("heard", () => own.heard.length > count);

    await web.access.manageKeys.end(web.keys.admin.key.id, key.key.id);
    await write("first", "p2");
    expect(await own.closed).toBe(4401);
    all.socket.close();
  });
});

test("the state of the agents leaves out what they do for a key without `see-output`", async () => {
  const { id } = await inFirst(() =>
    web.useCases.manageInitiatives.getInitiative(),
  );
  const open = async (path: string, by: IssuedKey) => {
    const url = new URL(`/api/initiatives/${id}/${path}`, web.url);
    url.protocol = "ws:";
    const socket = new WebSocket(url);
    const heard: string[] = [];
    socket.onmessage = ({ data }) => heard.push(String(data));
    await new Promise((resolve) => {
      socket.onopen = resolve;
    });
    socket.send(JSON.stringify({ type: "key", key: by.token }));
    return { socket, heard };
  };
  const controller = await open("controller?controller=c", web.keys.controller);
  const tell = (name: string, data: object) =>
    controller.socket.send(JSON.stringify({ tell: name, data }));
  await until("accepted", () => controller.heard.length > 0);
  const reader = await open(
    "agents/state",
    await web.invite("Reader", only("read")),
  );
  const watcher = await open(
    "agents/state",
    await web.invite("Watcher", only("read", "see-output")),
  );
  tell("state", {
    ...EMPTY_CONTROLLER_STATE,
    instances: [
      {
        id: "editor-1",
        roleId: "hyperagentic.editor",
        status: "working",
        action: "SECRET COMMAND",
        contextTokens: 0,
      },
    ],
  });
  tell("group", {
    id: "g1",
    roleId: "hyperagentic.editor",
    title: "FINISHED WORK",
    origin: "comment",
    status: "done",
    tasks: [],
    tokens: { input: 0, cached: 0, output: 0 },
    cost: null,
  });
  const all = ({ heard }: typeof reader) => heard.join("\n");
  await until(
    "the output",
    () =>
      all(watcher).includes("SECRET COMMAND") &&
      all(watcher).includes("FINISHED WORK"),
  );
  await until("the state", () => all(reader).includes("editor-1"));
  expect(all(reader)).not.toContain("SECRET COMMAND");
  expect(all(reader)).not.toContain("FINISHED WORK");
  for (const { socket } of [controller, reader, watcher]) socket.close();
});
