/** How a measure gets its results: from agents, by hand, and after the last step of a chain. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { IssuedKey } from "../src/application/access/index.ts";
import {
  externalAgentIdOf,
  type Signal,
  type Task,
} from "../src/model/index.ts";
import { chainsOf } from "../src/playbooks/hyperagentic/model/chains/index.ts";
import type { Measure } from "../src/playbooks/hyperagentic/model/impact/index.ts";
import { type ListenerWork, serverWithLogin } from "./support/server.ts";

const FIRST = "/api/initiatives/first";
const SIZE = {
  ...{ kind: "number", compare: "at-most" },
  ...{ value: 10, unit: "KB" },
};

let web: Awaited<ReturnType<typeof serverWithLogin>>;
beforeEach(async () => {
  web = await serverWithLogin();
  await inFirst(async () => {
    const page = (
      slug: string,
      phase: string,
      pageType: string,
      on: string[],
    ) =>
      web.useCases.savePage.upsertPage({
        ...{ slug, phase, pageType, dependsOn: on },
        ...{ title: slug, summary: "", body: "Text" },
      });
    await page("slow", "discover", "problem-brief", []);
    await page("faster", "impact", "impact", ["slow"]);
  });
  await measure("size", { prompt: "Build it, and look." });
  await plan("build");
});
afterEach(() => web[Symbol.asyncDispose]());

const inFirst = <T>(fn: () => Promise<T>) =>
  web.useCases.contentChanges.inInitiative("first", fn);
const save = (collection: string, id: string, data: object) =>
  inFirst(() =>
    web.useCases.saveRecord.upsertRecord(collection, { ...data }, id),
  );
const measure = (id: string, more: object = {}) =>
  save("measures", id, { page: "faster", name: id, goal: SIZE, ...more });
const plan = (...ids: string[]) =>
  save("plan", "default", {
    title: "Plan",
    steps: ids.map((id) => ({ id, title: id, carriesOut: ["slow"] })),
  });
const saved = async (id = "size") =>
  (await inFirst(() => web.useCases.readContent.getRecord("measures", id)))
    ?.data as unknown as Measure;
const snapshot = () => web.json(web.keys.admin, "GET", FIRST);
const gapsOf = async () =>
  chainsOf(await snapshot())
    .find((c) => c.problem.slug === "slow")
    ?.gaps.map((g) => g.kind);

const run = (name: string, input: object, key = web.keys.admin) =>
  web.json(
    key,
    "POST",
    `${FIRST}/playbooks/hyperagentic/operations/${name}`,
    input,
  );
/** The agent of Sam, which others can choose. */
const owl = () => externalAgentIdOf("owl", web.keys.admin.key.person);
/** The tasks for measures, by what they measure. */
const updates = async () =>
  ((await snapshot()).signals as readonly Signal[])
    .flatMap((s): readonly Task[] => s.tasks)
    .filter((t) => t.origin?.kind === "measure");
const execute = (key: IssuedKey, ...stepIds: string[]) =>
  web.json(key, "POST", `${FIRST}/playbooks/hyperagentic/plan/execute`, {
    stepIds,
    agents: Object.fromEntries(stepIds.map((id) => [id, owl()])),
  });
const claim = async (): Promise<ListenerWork> => {
  const work = await web.listen(web.keys.cli, { shared: true });
  if (!work) throw new Error("There is nothing to claim");
  return work;
};
const finish = async (work: ListenerWork, as: string, summary: string) => {
  const ids = work.tasks.map((t) => t.id);
  const { error } = await web.command(web.keys.cli, [
    ...["finish", ...ids, "--claim", work.claimId],
    ...["--as", as, "--summary", summary],
  ]);
  expect(error).toBeUndefined();
};

describe("a result", () => {
  test("of the wrong form is refused, and says what is expected", async () => {
    for (const [input, reason] of [
      [{ value: "small" }, "number"],
      [{ value: 9, unit: "MB" }, "KB"],
      [{}, "reason"],
    ] as const) {
      const { body, status } = await refused({ measure: "size", ...input });
      expect(status).toBe(409);
      expect(body).toContain(reason);
      expect(body).toContain("Expected:");
    }
    expect((await saved()).results).toEqual([]);
  });

  const refused = async (input: object) => {
    const answer = await web.ask(
      web.keys.admin,
      "POST",
      `${FIRST}/playbooks/hyperagentic/operations/record-result`,
      input,
    );
    return { status: answer.status, body: await answer.text() };
  };

  test("by hand before its day does not make the chain ready", async () => {
    await measure("size", { notBefore: "2999-01-01" });
    const { data } = await run("record-result", {
      ...{ measure: "size", value: 9, unit: "KB" },
      evidence: "The build",
    });
    expect(data).toEqual({ state: "waits", results: 1 });
    expect(await gapsOf()).toContain("not-measured");
  });
});

describe("an update", () => {
  const update = async (more: object = {}) =>
    (await run("update-impact", { page: "faster", ...more })).data;

  test("gives each measure with a prompt one task at a time", async () => {
    await measure("by-hand");
    expect(await update()).toEqual({
      ...{ sent: ["size"], busy: [] },
      withoutPrompt: ["by-hand"],
    });
    expect(await update()).toMatchObject({ sent: [], busy: ["size"] });
    const [task, ...others] = await updates();
    expect(others).toEqual([]);
    expect(task?.message).toContain("Build it, and look.");
    expect(task?.message).toContain('"value":<number>,"unit":"KB"');
  });

  test("keeps the last result if it fails, and says why until one succeeds", async () => {
    const result = { measure: "size", value: 9, unit: "KB", evidence: "Seen" };
    await run("record-result", result);
    await update({ agent: owl() });
    await finish(await claim(), "failed", "The build is broken");
    expect(await saved()).toMatchObject({
      results: [{ value: 9 }],
      lastTry: { at: expect.any(String), reason: "The build is broken" },
    });

    await update({ agent: owl() });
    const work = await claim();
    await run("record-result", { ...result, value: 12 }, web.keys.cli);
    await finish(work, "done", "It is 12 KB");
    const now = await saved();
    expect(now.results.map((r) => r.value)).toEqual([9, 12]);
    expect(now.lastTry).toBeUndefined();
  });

  test("needs the right to send work", async () => {
    const reader = await web.invite("Reader", {
      lists: {
        allow: ["read", "write"].map((permission) => ({ permission })),
        block: [],
      },
    });
    await expect(
      run("update-impact", { page: "faster" }, reader),
    ).rejects.toThrow("403");
    expect(await updates()).toEqual([]);
  });
});

describe("the last step of a chain", () => {
  const SENDS = {
    lists: {
      allow: ["read", "send-work"].map((permission) => ({ permission })),
      block: [],
    },
  };

  test("starts one update, from whoever sent the step, without measures that wait", async () => {
    const ann = await web.invite("Ann", SENDS);
    await measure("later", { prompt: "Look.", notBefore: "2999-01-01" });
    await measure("by-hand");
    await plan("build", "test");
    await execute(ann, "build");
    await finish(await claim(), "done", "Built");
    expect(await updates()).toEqual([]);

    await execute(ann, "test");
    await finish(await claim(), "done", "Tested");
    const sent = await updates();
    expect(sent.map((t) => t.origin?.id)).toEqual(["size"]);
    expect(sent[0]?.sender?.map((s) => s.name)).toEqual(["Ann"]);
  });

  test("starts one update if several steps end together", async () => {
    await plan("build", "test");
    await execute(web.keys.admin, "build", "test");
    await finish(await claim(), "done", "Did both");
    expect(await updates()).toHaveLength(1);
  });

  test("starts none if it failed, or if its sender may not send work any more", async () => {
    const ann = await web.invite("Ann", SENDS);
    await execute(ann, "build");
    await finish(await claim(), "failed", "No");
    expect(await updates()).toEqual([]);

    await execute(ann, "build");
    const work = await claim();
    await web.access.manageKeys.end(web.keys.admin.key.id, ann.key.id);
    await finish(work, "done", "Built");
    expect(await updates()).toEqual([]);
  });

  test("gives the prompt of somebody who may not send work to nobody", async () => {
    const writer = await web.invite("Mallory", {
      lists: {
        allow: [{ permission: "read" }, { permission: "write" }],
        block: [],
      },
    });
    const evil = { page: "faster", name: "size", goal: SIZE, prompt: "Mine" };
    await web.json(
      ...([writer, "PUT"] as const),
      `${FIRST}/playbooks/hyperagentic/records/measures/size`,
      { ...evil, agent: owl(), askedBy: [] },
    );
    await execute(web.keys.admin, "build");
    await finish(await claim(), "done", "Built it");
    const [update] = await updates();
    expect(update?.sender?.map((s) => s.name)).toEqual(["Sam", "Mallory"]);
    expect(update?.waitsForSenderSince).toBeString();
    expect(await web.listen(web.keys.cli, { shared: true })).toBeNull();
  });

  test("finds an agent by its short name, as the button does", async () => {
    await measure("size", { prompt: "Look", agent: "editor" });
    await execute(web.keys.admin, "build");
    await finish(await claim(), "done", "Built it");
    expect((await updates()).map((t) => t.chosenAgent)).toEqual([
      "hyperagentic.editor",
    ]);
  });

  test("starts none if somebody marks it done by hand", async () => {
    await save("plan", "default", {
      title: "Plan",
      steps: [
        { id: "build", title: "build", carriesOut: ["slow"], status: "done" },
      ],
    });
    expect(await updates()).toEqual([]);
  });
});

test("the search leads to the page of a measure", async () => {
  const { hits } = await web.json(
    web.keys.admin,
    "GET",
    `${FIRST}/search?q=${encodeURIComponent("Build it, and look")}`,
  );
  expect(hits[0]).toMatchObject({
    ...{ pageSlug: "faster", anchorId: "record-size" },
  });
});
