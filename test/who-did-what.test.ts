/** The names on what is saved, the list of what was done with a key, and who is here now. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { IssuedKey } from "../src/application/access/index.ts";
import {
  type AppLink,
  linkToApp,
} from "../src/infrastructure/controller/app-link.ts";
import type {
  KeyActivityView,
  PersonHere,
} from "../src/infrastructure/protocol/access.ts";
import { type ActorRef, EVERYTHING } from "../src/model/index.ts";
import { webAppWithLogin } from "./support/web-app.ts";

let web: Awaited<ReturnType<typeof webAppWithLogin>>;
let ann: IssuedKey;
beforeEach(async () => {
  web = await webAppWithLogin({ onDisk: true });
  ann = await web.invite("Ann", { lists: EVERYTHING });
});
afterEach(() => web[Symbol.asyncDispose]());

const FIRST = "/api/initiatives/first";
const PLAYBOOK = `${FIRST}/playbooks/hyperagentic`;
const FORGED = { actorId: "p-x", name: "Mallory", kind: "user", keyId: "k-x" };

const by = ({ key }: IssuedKey, name: string): ActorRef => ({
  actorId: key.person,
  name,
  kind: key.kind,
  keyId: key.id,
});
const sam = () => by(web.keys.admin, "Sam");
const asAnn = () => by(ann, "Ann");
const inFirst = <T>(fn: () => Promise<T>) =>
  web.useCases.contentChanges.inInitiative("first", fn);
const recordOf = async (collection: string, id: string) =>
  inFirst(async () => {
    const found = await web.useCases.readContent.getRecord(collection, id);
    if (!found) throw new Error(`There is no ${collection} ${id}`);
    return found;
  });
const command = async (key: IssuedKey, ...argv: readonly string[]) => {
  const { stdout, error } = await web.command(key, [
    ...argv,
    "--initiative",
    "first",
  ]);
  expect(error).toBeUndefined();
  return stdout;
};
const saveRecord = (
  key: IssuedKey,
  collection: string,
  id: string,
  data: object,
) =>
  command(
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
const savePage = (key: IssuedKey, body: string, more: object = {}) =>
  web.json(key, "POST", `${FIRST}/pages`, {
    slug: "goals",
    phase: "discuss",
    title: "Goals",
    summary: "",
    body,
    ...more,
  });
const pageOf = async (slug: string) =>
  inFirst(async () => {
    const { pages } = await web.useCases.readSnapshot.getSnapshot();
    return pages.find((page) => page.slug === slug);
  });
const DECISION = {
  title: "Use A",
  verdict: "A",
  rationale: "Because",
  status: "proposed",
  affectsNoPage: true,
};
const activityOf = (key: IssuedKey, as = web.keys.admin) =>
  web.json(
    as,
    "GET",
    `/api/access/keys/${key.key.id}/activity`,
  ) as Promise<KeyActivityView>;
const actionsOf = async (key: IssuedKey) =>
  (await activityOf(key)).entries.map(({ action }) => action);

const ROLE = "hyperagentic.editor";
/** Connects as the controller of the first initiative, and waits until it is accepted. */
const controller = async (): Promise<AppLink> => {
  const link = linkToApp({
    find: async () => ({ url: web.url.origin, key: web.keys.controller.token }),
    initiativeId: "first",
    controllerId: crypto.randomUUID(),
    hear: () => {},
    onConnection: () => {},
    onRefused: () => {},
  });
  for (let i = 0; i < 200; i++) {
    const got = link.call("roleToken", { roleId: ROLE });
    if (await got.catch(() => null)) return link;
    await Bun.sleep(20);
  }
  throw new Error("The controller was not accepted");
};
const leave = async (link: AppLink) => {
  link.tell("bye");
  await Bun.sleep(50);
  link.close();
};

describe("the name comes from the key, on", () => {
  test("a page and its later changes, whatever the body says", async () => {
    await savePage(ann, "One", { createdBy: FORGED, updatedBy: FORGED });
    expect(await pageOf("goals")).toMatchObject({
      createdBy: asAnn(),
      updatedBy: asAnn(),
    });
    const { revision } = (await pageOf("goals")) ?? {};
    await savePage(web.keys.admin, "One");
    expect((await pageOf("goals"))?.revision).toBe(revision ?? "none");
    await savePage(web.keys.admin, "Two");
    expect(await pageOf("goals")).toMatchObject({
      createdBy: asAnn(),
      updatedBy: sam(),
    });
  });

  test("an initiative", async () => {
    const { id } = await web.json(ann, "POST", "/api/initiatives", {
      title: "Theirs",
      createdBy: FORGED,
    });
    await web.json(web.keys.admin, "PATCH", `/api/initiatives/${id}`, {
      goal: "More",
    });
    const found = await web.useCases.manageInitiatives.findInitiative(id);
    expect(
      await web.useCases.contentChanges.inInitiative(
        found?.localName ?? "",
        () => web.useCases.manageInitiatives.getInitiative(),
      ),
    ).toMatchObject({ createdBy: asAnn(), updatedBy: sam() });
  });

  test("a decision, its approval, and the approval of its replacement", async () => {
    const cli = await web.make("cli", undefined, ann);
    await saveRecord(cli, "decisions", "a", {
      ...DECISION,
      proposedBy: FORGED,
    });
    expect((await recordOf("decisions", "a")).data).toMatchObject({
      proposedBy: by(cli, "Ann"),
    });
    const { revision } = await recordOf("decisions", "a");
    await web.json(web.keys.admin, "POST", `${PLAYBOOK}/decisions/a/accept`, {
      revision,
      by: FORGED,
    });
    const accepted = await recordOf("decisions", "a");
    expect(accepted.data).toMatchObject({
      status: "accepted",
      proposedBy: by(cli, "Ann"),
      approval: { kind: "button", by: sam() },
    });
    expect(accepted).toMatchObject({
      createdBy: by(cli, "Ann"),
      updatedBy: sam(),
    });
  });

  test("a question and its answer", async () => {
    const cli = await web.make("cli", undefined, ann);
    await saveRecord(cli, "questions", "q", {
      title: "Which?",
      options: [{ id: "a", label: "A" }],
      askedBy: FORGED,
    });
    await web.json(web.keys.admin, "POST", `${PLAYBOOK}/questions/q/answer`, {
      selectedOptionIds: ["a"],
      freeText: "",
      by: FORGED,
    });
    expect((await recordOf("questions", "q")).data).toMatchObject({
      askedBy: by(cli, "Ann"),
      answer: { by: sam() },
    });
  });

  test("a plan step and a round of its review", async () => {
    const step = { id: "s", title: "Build", status: "pending" };
    const plan = (steps: readonly object[]) => ({ title: "Plan", steps });
    await saveRecord(web.keys.cli, "plan", "default", plan([step]));
    const stepNow = async () => {
      const { data } = await recordOf("plan", "default");
      return (data as { steps: readonly { changedBy?: ActorRef }[] }).steps[0];
    };
    expect(await stepNow()).not.toHaveProperty("changedBy");
    await web.json(ann, "PATCH", `${PLAYBOOK}/plan/steps/s`, {
      status: "done",
      changedBy: FORGED,
    });
    expect(await stepNow()).toMatchObject({
      status: "done",
      changedBy: asAnn(),
    });
    // Another change of the plan does not say that somebody else did the step.
    const sent = { at: "2026-06-01T12:00:00.000Z", text: "Fix", about: ["s"] };
    await saveRecord(
      web.keys.cli,
      "plan",
      "default",
      plan([
        {
          ...(await stepNow()),
          rounds: { max: 2, sent: [{ ...sent, by: FORGED }] },
        },
      ]),
    );
    expect(await stepNow()).toMatchObject({
      changedBy: asAnn(),
      rounds: { sent: [{ by: by(web.keys.cli, "Sam") }] },
    });
  });

  test("a grilling and its rounds", async () => {
    await savePage(ann, "Text");
    await web.json(ann, "POST", `${PLAYBOOK}/grillings`, { page: "goals" });
    await command(
      web.keys.cli,
      "hyperagentic",
      "save-grilling-round",
      "--json",
      JSON.stringify({
        page: "goals",
        summary: "Looked",
      }),
    );
    expect((await recordOf("grillings", "grill-goals")).data).toMatchObject({
      startedBy: asAnn(),
      rounds: [{ actor: by(web.keys.cli, "Sam") }],
    });
  });

  test("a measure, a reconciling, and an iteration", async () => {
    await web.json(ann, "PUT", `${PLAYBOOK}/impact`, {
      summary: "Fine",
      revisions: { measures: {} },
      measures: [
        { id: "m", name: "M", target: "1", observed: "1", status: "met" },
      ],
    });
    expect(await recordOf("measures", "m")).toMatchObject({
      createdBy: asAnn(),
    });
    await savePage(web.keys.admin, "Text");
    await web.json(ann, "POST", `${FIRST}/reconcile`, {
      ids: ["page:goals"],
    });
    const { drift } = await inFirst(() =>
      web.useCases.readSnapshot.getSnapshot(),
    );
    expect(drift.nodes.find((n) => n.id === "page:goals")).toMatchObject({
      reconciledBy: asAnn(),
    });
    await web.json(ann, "POST", `${FIRST}/iterations/close`, {
      summary: "One",
      pages: ["goals"],
      closedBy: FORGED,
    });
    const { iterations } = await inFirst(() =>
      web.useCases.readSnapshot.getSnapshot(),
    );
    expect(iterations).toMatchObject([{ closedBy: asAnn() }]);
  });

  test("a task: who sent it, who has it, and who finished it", async () => {
    await web.json(ann, "POST", `${FIRST}/comments`, {
      phase: "discuss",
      target: { kind: "phase", id: "discuss" },
      body: "Look",
      actor: FORGED,
    });
    await web.json(ann, "POST", `${FIRST}/comments/send`, {});
    const cli = await web.make("cli", undefined, ann);
    const work = await web.listen(cli, { agent: "owl" });
    const taskNow = async () => {
      const { signals } = await web.json(web.keys.admin, "GET", FIRST);
      return signals[0].tasks[0];
    };
    expect(await taskNow()).toMatchObject({
      sender: [asAnn()],
      claimedBy: { ...by(cli, "Ann"), says: "owl" },
    });
    const { error } = await web.command(cli, [
      "finish",
      work?.tasks[0]?.id ?? "",
      "--claim",
      work?.claimId ?? "",
      "--as",
      "done",
      "--summary",
      "Done",
    ]);
    expect(error).toBeUndefined();
    expect(await taskNow()).toMatchObject({ finishedBy: by(cli, "Ann") });
    expect(await actionsOf(cli)).toContain('Finished the task about "discuss"');
  });

  test("what a request to a model cost", async () => {
    const link = await controller();
    link.tell("usage", {
      at: new Date().toISOString(),
      roleId: ROLE,
      actor: FORGED,
      instanceId: "i",
      model: "m",
      input: 1,
      cached: 0,
      cacheWrite: 0,
      output: 1,
      cost: 0.1,
    });
    let text = "";
    for (let i = 0; i < 200 && !text; i++) {
      await Bun.sleep(10);
      const files = new Bun.Glob("**/*.jsonl").scan({
        cwd: web.dir,
        dot: true,
        absolute: true,
      });
      for await (const file of files) {
        const content = await readFile(file, "utf8");
        if (content.includes('"cost":0.1')) text = content;
      }
    }
    expect(JSON.parse(text)).toMatchObject({
      actor: {
        kind: "agent",
        actorId: `role:${ROLE}`,
        keyId: web.keys.controller.key.id,
      },
    });
    await leave(link);
  });
});

test("the name that a command gives with --agent is only what it says", async () => {
  await command(
    web.keys.cli,
    "page",
    "upsert",
    "--slug",
    "notes",
    "--phase",
    "discuss",
    "--title",
    "Notes",
    "--body",
    "Text",
    "--agent",
    "claude",
  );
  expect(await pageOf("notes")).toMatchObject({
    createdBy: { ...by(web.keys.cli, "Sam"), says: "claude" },
  });
});

test("what was saved without names loads, and has no new version of the data", async () => {
  const version = () => readFile(join(web.dir, "workspace.json"), "utf8");
  const before = await version();
  // Without a caller, as before the login.
  await inFirst(() =>
    web.useCases.saveRecord.upsertRecord("decisions", DECISION, "old"),
  );
  const old = await recordOf("decisions", "old");
  expect(old).not.toHaveProperty("createdBy");
  expect(old.data).not.toHaveProperty("proposedBy");
  await saveRecord(web.keys.cli, "decisions", "old", {
    ...DECISION,
    title: "Use B",
  });
  const changed = await recordOf("decisions", "old");
  expect(changed).not.toHaveProperty("createdBy");
  expect(changed).toMatchObject({ updatedBy: by(web.keys.cli, "Sam") });
  // Nobody knows who proposed it, so it does not say that the last one did.
  expect(changed.data).not.toHaveProperty("proposedBy");
  expect(await version()).toBe(before);
});

describe("the list of what was done with a key", () => {
  test("stays after it was ended, with content and with access", async () => {
    await web.access.managePeople.makeAdmin(
      web.keys.admin.key.id,
      ann.key.person,
    );
    await savePage(ann, "Text");
    await saveRecord(web.keys.cli, "decisions", "a", DECISION);
    await web.json(ann, "POST", `${PLAYBOOK}/decisions/a/accept`, {
      revision: (await recordOf("decisions", "a")).revision,
    });
    await saveRecord(web.keys.cli, "questions", "q", {
      title: "Which?",
      options: [{ id: "a", label: "A" }],
    });
    await web.json(ann, "POST", `${PLAYBOOK}/questions/q/answer`, {
      selectedOptionIds: ["a"],
      freeText: "",
    });
    await web.json(ann, "POST", "/api/access/people", {
      who: { name: "Bo" },
      rights: { lists: { allow: "everything", block: [] } },
    });

    const folder = join(web.dir, "extensions", "notes");
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "atelier-extension.json"),
      JSON.stringify({ id: "notes", server: "server.ts" }),
    );
    await writeFile(join(folder, "server.ts"), "export const operations = [];");
    const { waiting } = await web.json(ann, "GET", "/api/extensions");
    for (const { name, digest } of waiting) {
      await web.json(ann, "POST", `/api/extensions/${name}/allow`, { digest });
    }

    const link = await controller();
    const state = new URL(`${FIRST}/agents/state`, web.url);
    state.protocol = "ws:";
    const socket = new WebSocket(state);
    socket.onopen = () => {
      const say = (message: object) => socket.send(JSON.stringify(message));
      say({ type: "key", key: ann.token });
      say({ type: "trust-project", trusted: true });
      say({
        type: "save-model-access",
        address: "http://me:secret@models.test/v1",
        source: "key",
        key: "sk-not-real",
      });
    };
    let actions: readonly string[] = [];
    const all = [
      'Created the page "Goals"',
      'Accepted "Use A"',
      'Answered "Which?"',
      "Bo",
      "extension",
      "project",
      "models.test",
    ];
    const missing = () =>
      all.filter((text) => !actions.some((action) => action.includes(text)));
    for (let i = 0; i < 100; i++) {
      actions = await actionsOf(ann);
      if (missing().length === 0) break;
      await Bun.sleep(20);
    }
    expect({ missing: missing(), actions }).toMatchObject({ missing: [] });
    socket.close();
    await leave(link);

    await web.access.manageKeys.end(web.keys.admin.key.id, ann.key.id);
    expect(await actionsOf(ann)).toEqual([...actions]);
    // The key itself is never in it.
    expect(JSON.stringify(await activityOf(ann))).not.toMatch(/sk-not|secret/);
  });

  test("is for the person of the key and for admins", async () => {
    await savePage(ann, "Text");
    const path = (key: IssuedKey) => `/api/access/keys/${key.key.id}/activity`;
    const status = async (as: IssuedKey, key: IssuedKey) =>
      (await web.ask(as, "GET", path(key))).status;
    expect(await status(ann, ann)).toBe(200);
    expect(await status(web.keys.admin, ann)).toBe(200);
    expect(await status(ann, web.keys.admin)).not.toBe(200);
    expect(await status(await web.make("cli"), ann)).toBe(403);
  });
});

/** Opens the web app in a tab. `heard` is who has it open, each time that the tab was told. */
async function open(key: IssuedKey) {
  const url = new URL("/api/events", web.url);
  url.protocol = "ws:";
  const socket = new WebSocket(url);
  const heard: (readonly string[])[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  socket.onopen = () =>
    socket.send(JSON.stringify({ type: "key", key: key.token }));
  socket.onmessage = ({ data }) => {
    const { people } = JSON.parse(String(data)) as {
      people?: readonly PersonHere[];
    };
    if (people) heard.push(people.map(({ name }) => name));
    resolve();
  };
  await promise;
  await Bun.sleep(50);
  return { socket, heard };
}

test("everybody sees who has the web app open, once for all of their tabs", async () => {
  const first = await open(web.keys.admin);
  const theirs = await open(ann);
  const theirSecond = await open(ann);
  expect(first.heard).toEqual([[], ["Sam"], ["Ann", "Sam"]]);
  expect(theirs.heard).toEqual([["Sam"], ["Ann", "Sam"]]);
  theirs.socket.close();
  await Bun.sleep(50);
  expect(first.heard.length).toBe(3);
  theirSecond.socket.close();
  await Bun.sleep(50);
  expect(first.heard.at(-1)).toEqual(["Sam"]);
  first.socket.close();
});

test("whoever can only open one initiative does not hear of people of others", async () => {
  await web.useCases.manageInitiatives.createInitiative({ title: "Second" });
  const limitedTo = async (name: string, id: string) => {
    const found = await web.useCases.manageInitiatives.findInitiative(id);
    return web.invite(name, {
      lists: EVERYTHING,
      initiatives: [found?.localName ?? ""],
    });
  };
  const kim = await open(await limitedTo("Kim", "first"));
  const lee = await open(await limitedTo("Lee", "second"));
  const sam = await open(web.keys.admin);
  expect(kim.heard.at(-1)).toEqual(["Kim", "Sam"]);
  expect(lee.heard.at(-1)).toEqual(["Lee", "Sam"]);
  expect(sam.heard.at(-1)).toEqual(["Kim", "Lee", "Sam"]);
  expect(kim.heard.flat()).not.toContain("Lee");
  expect(lee.heard.flat()).not.toContain("Kim");
  for (const { socket } of [kim, lee, sam]) socket.close();
});
