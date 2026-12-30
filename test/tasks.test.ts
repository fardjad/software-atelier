import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { runCli } from "../src/cli.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { atelierFor } from "../src/infrastructure/shared/atelier.ts";
import { createAtelierAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import type { PlaybookBundle } from "../src/model/index.ts";
import { registerHyperagenticServerRoutes } from "../src/playbooks/hyperagentic/infrastructure/web-server/server.ts";

import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const dirs: string[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function open(dir: string, playbooks = EMBEDDED_PLAYBOOK_BUNDLES) {
  return createTestUseCases(
    new FilesystemRepository(dir, playbooks),
    new InMemoryEventBus(),
    { playbooks },
  );
}

async function setup(playbooks = EMBEDDED_PLAYBOOK_BUNDLES) {
  const dir = await mkdtemp(join(tmpdir(), "atelier-tasks-"));
  dirs.push(dir);
  const useCases = open(dir, playbooks);
  const { id: initiative } = await useCases.manageInitiatives.createInitiative({
    title: "A",
  });
  return { dir, useCases, initiative };
}

/** Queues one comment for each text and sends them together. */
async function sendComments(useCases: UseCases, ...texts: readonly string[]) {
  for (const body of texts) {
    await useCases.comments.addComment({
      phase: "discover",
      target: { kind: "page", id: "p", label: "P" },
      body,
    });
  }
  const signal = await useCases.comments.sendQueuedComments();
  if (!signal) throw new Error("Nothing was sent");
  return signal;
}

async function claim(useCases: UseCases, claimForMs?: number) {
  const claimed = await useCases.claimTasks.claimNext(undefined, claimForMs);
  if (!claimed) throw new Error("Nothing to claim");
  const { signal, tasks, together } = claimed;
  return {
    signal,
    tasks,
    together,
    claimId: signal.claimId ?? "",
    ids: tasks.map((t) => t.id),
  };
}

const askQuestion = (useCases: UseCases, id = "q1") =>
  useCases.saveRecord.upsertRecord("questions", { title: "10 or 20?" }, id);
const answerQuestion = (useCases: UseCases, id = "q1") =>
  useCases.saveRecord.upsertRecord(
    "questions",
    {
      title: "10 or 20?",
      status: "answered",
      answer: { freeText: "10", selectedOptionIds: [], answeredAt: "now" },
    },
    id,
  );
const waitsFor = { collection: "questions", id: "q1" };

async function commentsByBody(useCases: UseCases) {
  const { comments } = await useCases.readSnapshot.getSnapshot();
  return Object.fromEntries(comments.map((c) => [c.body, c]));
}
async function signalById(useCases: UseCases, id: string) {
  const found = (await useCases.readSnapshot.getSnapshot()).signals.find(
    (s) => s.id === id,
  );
  if (!found) throw new Error(`No signal ${id}`);
  return found;
}

test("each comment gets its own result", async () => {
  const { useCases } = await setup();
  const { id } = await sendComments(useCases, "a", "b", "c", "d");
  const { claimId, ids } = await claim(useCases);
  for (const taskId of ids.slice(0, 3)) {
    await useCases.finishTasks.finish({
      taskIds: [taskId],
      claimId,
      result: "done",
      summary: `Did ${taskId}`,
    });
  }
  const last = await useCases.finishTasks.finish({
    taskIds: ids.slice(3),
    claimId,
    result: "failed",
    summary: "The page is gone",
  });
  expect(last.remaining).toEqual([]);

  const comments = await commentsByBody(useCases);
  expect(comments.a?.status).toBe("resolved");
  expect(comments.b?.resolutionNote).toBe(`Did ${ids[1]}`);
  expect(comments.d?.status).toBe("sent");
  expect(comments.d?.unfinished).toMatchObject({
    kind: "failed",
    reason: "The page is gone",
  });
  const { inbox } = await useCases.readSnapshot.getSnapshot();
  expect(inbox.map((e) => e.kind)).toEqual([
    "failed",
    undefined,
    undefined,
    undefined,
  ]);
  expect((await signalById(useCases, id)).status).toBe("done");
});

test("after a claim expires, the next agent gets only unfinished work", async () => {
  const { useCases } = await setup();
  await sendComments(useCases, "a", "b");
  const first = await claim(useCases, 20);
  await Bun.sleep(40);
  // Nobody else has taken it yet, but a claim that ran out saves no result.
  const didA = {
    taskIds: first.ids.slice(0, 1),
    claimId: first.claimId,
    result: "done",
    summary: "Did a",
  } as const;
  await expect(useCases.finishTasks.finish(didA)).rejects.toThrow("ran out");
  await expect(
    useCases.finishTasks.finishSignal(
      first.signal.id,
      "Did both",
      first.claimId,
    ),
  ).rejects.toThrow("ran out");
  // Long enough to save a result on a busy computer.
  await useCases.claimTasks.renew(first.signal.id, first.claimId, 250);
  // Finishing renews the claim on the rest.
  await useCases.finishTasks.finish(didA);
  await Bun.sleep(300);
  expect(await useCases.claimTasks.claimNext()).toBeNull();

  await useCases.claimTasks.release(first.signal.id);
  const second = await claim(useCases);
  expect(second.tasks.map((i) => i.message)).toEqual(["b"]);
  const late = { taskIds: second.ids, result: "done", summary: "x" } as const;
  for (const claimId of [first.claimId, ""]) {
    await expect(
      useCases.finishTasks.finish({ ...late, claimId }),
    ).rejects.toThrow("does not hold task");
  }
  await useCases.finishTasks.finish({ ...late, claimId: second.claimId });
});

test("finishing a signal finishes ready, claimed, expired, and released work", async () => {
  const { useCases } = await setup();
  const pending = await sendComments(useCases, "pending");
  await useCases.finishTasks.finishSignal(pending.id, "ok");
  const claimed = await sendComments(useCases, "claimed");
  await claim(useCases);
  await useCases.finishTasks.finishSignal(claimed.id, "ok");
  const expired = await sendComments(useCases, "expired");
  await claim(useCases, 1);
  await Bun.sleep(5);
  await useCases.finishTasks.finishSignal(expired.id, "ok");
  const released = await sendComments(useCases, "released");
  await claim(useCases);
  await useCases.claimTasks.release(released.id);
  await useCases.finishTasks.finishSignal(released.id, "ok");

  for (const comment of Object.values(await commentsByBody(useCases))) {
    expect(comment.status).toBe("resolved");
  }
});

test("a waiting task continues with its answer, which finishing the signal leaves alone", async () => {
  const { useCases } = await setup();
  const { id } = await sendComments(useCases, "a", "b");
  const { claimId, ids } = await claim(useCases);
  await askQuestion(useCases);
  const wait = {
    taskIds: ids.slice(0, 1),
    claimId,
    result: "waiting",
    waitsFor,
  } as const;
  await expect(
    useCases.finishTasks.finish({
      ...wait,
      waitsFor: { collection: "questions", id: "nope" },
    }),
  ).rejects.toThrow("not found");
  await useCases.finishTasks.finish(wait);

  await useCases.finishTasks.finishSignal(id, "Did b", claimId);
  expect((await signalById(useCases, id)).status).toBe("waiting");
  expect(await useCases.claimTasks.claimNext()).toBeNull();
  expect((await commentsByBody(useCases)).a?.unfinished?.waitsFor).toEqual(
    waitsFor,
  );

  await answerQuestion(useCases);
  expect(
    await useCases.readSignals.isAwaited({ collection: "questions", id: "q1" }),
  ).toBe(true);
  await useCases.finishTasks.finishSignal(id, "again");
  expect((await commentsByBody(useCases)).a?.status).toBe("sent");

  const next = await claim(useCases);
  expect(next.tasks).toMatchObject([
    { message: "a", answer: { data: { answer: { freeText: "10" } } } },
  ]);
  expect(
    await useCases.readSignals.isAwaited({ collection: "questions", id: "q1" }),
  ).toBe(false);
  await useCases.finishTasks.finishSignal(id, "Did a", next.claimId);
  const done = await signalById(useCases, id);
  expect(done.status).toBe("done");
  expect(done.waitedMs).toBeGreaterThan(0);
});

test("a question answered before the task waits is delivered at once", async () => {
  const { useCases } = await setup();
  await sendComments(useCases, "a");
  const { claimId, ids } = await claim(useCases);
  await askQuestion(useCases);
  await answerQuestion(useCases);
  const { answer, finished, remaining } = await useCases.finishTasks.finish({
    taskIds: ids,
    claimId,
    result: "waiting",
    waitsFor,
  });
  expect(answer?.id).toBe("q1");
  expect(finished).toEqual([]);
  expect(remaining).toEqual(ids);
});

test("a task that waits for several questions continues once, with all answers", async () => {
  const { useCases } = await setup();
  for (const id of ["q1", "q2", "q3"]) {
    await useCases.saveRecord.upsertRecord("questions", { title: id }, id);
  }
  const ref = (id: string) => ({ collection: "questions", id });
  const answer = (id: string) =>
    useCases.askUser.reply("questions", id, { selected: [], text: `To ${id}` });
  const { id } = await sendComments(useCases, "a");
  const first = await claim(useCases);
  const wait = (claimId: string) =>
    useCases.finishTasks.finish({
      taskIds: first.ids,
      claimId,
      result: "waiting",
      waitsFor: ref("q1"),
      alsoWaitsFor: [ref("q2"), ref("q3")],
    });
  await answer("q1");
  const outcome = await wait(first.claimId);
  expect(outcome.finished).toEqual(first.ids);
  expect((await commentsByBody(useCases)).a?.unfinished?.alsoWaitsFor).toEqual([
    ref("q2"),
    ref("q3"),
  ]);
  expect(
    await useCases.readSignals.isAwaited({ collection: "questions", id: "q2" }),
  ).toBe(true);

  await answer("q2");
  expect(await useCases.claimTasks.claimNext()).toBeNull();
  // A deleted question holds nothing up.
  await useCases.saveRecord.deleteRecord("questions", "q3");
  const next = await claim(useCases);
  expect(next.tasks[0]?.answers?.map((r) => r.id)).toEqual(["q1", "q2"]);
  expect(await useCases.claimTasks.claimNext()).toBeNull();

  // Everything is settled now, so the task does not have to wait again.
  const again = await useCases.finishTasks.finish({
    taskIds: next.ids,
    claimId: next.claimId,
    result: "waiting",
    waitsFor: ref("q1"),
    alsoWaitsFor: [ref("q2")],
  });
  expect(again.answers).toHaveLength(2);
  expect(again.remaining).toEqual(next.ids);
  await useCases.finishTasks.finish({
    taskIds: next.ids,
    claimId: next.claimId,
    result: "waiting",
    waitsFor: ref("q1"),
  });
  await useCases.finishTasks.finishSignal(id, "Done", next.claimId);
  expect((await commentsByBody(useCases)).a?.status).toBe("resolved");
});

test("tasks that wait for the same question are delivered together", async () => {
  const { useCases } = await setup();
  await askQuestion(useCases);
  for (const text of ["a", "b"]) {
    await sendComments(useCases, text);
    const { claimId, ids } = await claim(useCases);
    await useCases.finishTasks.finish({
      taskIds: ids,
      claimId,
      result: "waiting",
      waitsFor,
    });
  }
  await answerQuestion(useCases);
  const { claimId, ids, together } = await claim(useCases);
  const otherIds = together.flatMap((w) => w.tasks.map((t) => t.id));
  expect(otherIds).toHaveLength(1);
  const { remaining } = await useCases.finishTasks.finish({
    taskIds: [...ids, ...otherIds],
    claimId,
    result: "done",
    summary: "Both",
  });
  expect(remaining).toEqual([]);
  expect((await commentsByBody(useCases)).b?.resolutionNote).toBe("Both");
});

test("withdrawn work is not delivered, and its result is not saved", async () => {
  const { useCases } = await setup();
  await sendComments(useCases, "deleted", "resolved", "kept", "late");
  const comments = await commentsByBody(useCases);
  await useCases.comments.deleteComment(comments.deleted?.id ?? "");
  await useCases.comments.updateComment(comments.resolved?.id ?? "", {
    status: "resolved",
  });
  const { claimId, tasks, ids } = await claim(useCases);
  expect(tasks.map((i) => i.message)).toEqual(["kept", "late"]);

  await useCases.comments.deleteComment(comments.late?.id ?? "");
  const { finished, withdrawn } = await useCases.finishTasks.finish({
    taskIds: ids,
    claimId,
    result: "done",
    summary: "Did it",
  });
  expect(finished).toEqual(ids.slice(0, 1));
  expect(withdrawn).toEqual([
    { taskId: ids[1] ?? "", reason: "The comment was deleted." },
  ]);
});

test("deleting a waiting comment closes its task, and deleting its question continues it", async () => {
  const { useCases } = await setup();
  await askQuestion(useCases);
  const { id } = await sendComments(useCases, "a", "b");
  const { claimId, ids } = await claim(useCases);
  await useCases.finishTasks.finish({
    taskIds: ids,
    claimId,
    result: "waiting",
    waitsFor,
  });
  await useCases.comments.deleteComment(
    (await commentsByBody(useCases)).a?.id ?? "",
  );
  expect((await signalById(useCases, id)).tasks?.[0]?.status).toBe("closed");
  await useCases.saveRecord.deleteRecord("questions", "q1");
  const { tasks } = await claim(useCases);
  expect(tasks.map((i) => i.message)).toEqual(["b"]);
  expect(tasks[0]?.answer).toBeUndefined();
});

test("deleting an initiative removes its signals", async () => {
  const { useCases, initiative } = await setup();
  await sendComments(useCases, "a");
  const { claimId, ids } = await claim(useCases);
  const { id: b } = await useCases.manageInitiatives.createInitiative({
    title: "B",
  });
  await useCases.contentChanges.inInitiative(b, () =>
    sendComments(useCases, "in B"),
  );
  await useCases.manageInitiatives.deleteInitiative(initiative);
  const { signals } = await useCases.readSnapshot.getSnapshot();
  expect(signals.map((s) => s.tasks[0]?.message)).toEqual(["in B"]);
  await expect(
    useCases.finishTasks.finish({
      taskIds: ids,
      claimId,
      result: "done",
      summary: "Did a",
    }),
  ).rejects.toThrow("Its initiative was deleted");
});

test("failed work without a comment or step can be sent again once", async () => {
  const { useCases } = await setup();
  const { id } = await useCases.sendSignal.send({
    tasks: [{ action: "tidy", message: "Tidy up" }],
  });
  const { claimId, ids } = await claim(useCases);
  await expect(
    useCases.finishTasks.finish({ taskIds: ids, claimId, result: "failed" }),
  ).rejects.toThrow("Say why");
  await useCases.finishTasks.finish({
    taskIds: ids,
    claimId,
    result: "failed",
    summary: "No access",
  });
  const again = await useCases.sendSignal.sendAgain(id);
  await expect(useCases.sendSignal.sendAgain(id)).rejects.toThrow("no failed");
  expect((await claim(useCases)).signal.id).toBe(again.id);
  expect((await signalById(useCases, id)).tasks?.[0]?.summary).toBe(
    "No access",
  );
});

test("a failed comment is sent again, also without its old task", async () => {
  const { dir, useCases } = await setup();
  await sendComments(useCases, "a");
  const { claimId, ids } = await claim(useCases);
  await useCases.finishTasks.finish({
    taskIds: ids,
    claimId,
    result: "skipped",
    summary: "Not my work",
  });
  await Bun.write(join(dir, ".local", "signals.json"), "[]");
  const comment = (await commentsByBody(useCases)).a;
  const again = await useCases.sendSignal.sendCommentAgain(comment?.id ?? "");
  expect((await commentsByBody(useCases)).a).toMatchObject({
    status: "sent",
    signalId: again.id,
  });
  expect((await commentsByBody(useCases)).a?.unfinished).toBeUndefined();
  expect((await claim(useCases)).tasks[0]?.message).toBe("a");
});

async function cli(dir: string, ...args: readonly string[]) {
  await webAppFor(dir);
  const proc = Bun.spawn(
    [
      ...[process.execPath, "src/bin.ts", ...args],
      ...["--format", "json", "--workspace", dir],
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { json: stdout ? JSON.parse(stdout) : null, stderr };
}

/** Answers through the web API, like the button in the browser. */
async function answerInBrowser(useCases: UseCases) {
  const router = new Hono();
  registerHyperagenticServerRoutes({
    router,
    atelier: atelierFor(useCases),
    id: "",
    basePath: "",
    events: new InMemoryEventBus(),
  });
  const body = JSON.stringify({ freeText: "10" });
  await router.request("/questions/q1/answer", { method: "POST", body });
}

test("an agent finishes tasks one by one through the CLI", async () => {
  const { dir, useCases } = await setup();
  await sendComments(useCases, "a", "b", "c");
  expect((await cli(dir, "listen", "--once")).stderr).toContain(
    "Say which agent listens",
  );
  expect(
    (await cli(dir, "listen", "--agent", "tester", "--once")).stderr,
  ).toContain(`Say with --initiative for which initiative`);
  const { id } = await useCases.manageInitiatives.getInitiative();
  const listen = () =>
    cli(dir, "listen", "--agent", "tester", "--initiative", id, "--once");
  const { json: signal } = await listen();
  expect(signal.nextStep.listenAgain).toContain(
    `--agent tester --initiative ${id}`,
  );
  const [a, b, c] = signal.tasks.map((t: { id: string }) => t.id);
  const finish = (...args: readonly string[]) =>
    cli(dir, "finish", ...args, "--claim", signal.claimId);

  const done = await finish(a, "--as", "done", "--summary", "Did a");
  expect(done.json.remaining).toEqual([b, c]);
  expect((await finish(b, "--as", "failed")).stderr).toContain("Say why");
  await finish(b, "--as", "failed", "--summary", "No log");

  await askQuestion(useCases);
  await finish(c, "--waits-for", "questions/q1");
  await answerInBrowser(useCases);
  const { json: next } = await listen();
  expect(next.tasks).toMatchObject([{ id: c, answer: { id: "q1" } }]);
  // The answer came with the task, so no separate signal was sent.
  expect(await useCases.claimTasks.claimNext()).toBeNull();
}, 20_000);

test("an answer that came early is delivered once", async () => {
  const { useCases } = await setup();
  await sendComments(useCases, "a");
  const { claimId, ids } = await claim(useCases);
  await askQuestion(useCases);
  await answerInBrowser(useCases);
  const { answer } = await useCases.finishTasks.finish({
    taskIds: ids,
    claimId,
    result: "waiting",
    waitsFor,
  });
  expect(answer?.id).toBe("q1");
  expect(await useCases.claimTasks.claimNext()).toBeNull();
});

test("an initiative with a broken Playbook does not hold back work from others", async () => {
  const [builtin] = EMBEDDED_PLAYBOOK_BUNDLES;
  if (!builtin) throw new Error("No Playbook");
  const custom = {
    ...builtin,
    manifest: { ...builtin.manifest, id: "custom" },
  };
  const all = [...EMBEDDED_PLAYBOOK_BUNDLES, custom];
  const { dir, useCases, initiative } = await setup(all);
  const { id } = await useCases.manageInitiatives.createInitiative({
    title: "B",
    playbookId: "custom",
  });
  await sendComments(useCases, "in B");
  await useCases.manageInitiatives.openInitiative(initiative);
  await sendComments(useCases, "in A");

  const skipped: string[] = [];
  const broken = open(dir);
  const next = await broken.claimTasks.claimNext(undefined, undefined, (i) =>
    skipped.push(i),
  );
  expect(next?.tasks[0]?.message).toBe("in A");
  expect(skipped).toEqual([id]);
  expect((await claim(open(dir, all))).tasks[0]?.message).toBe("in B");
});

test("the user can cancel work that no agent has started, and send it again", async () => {
  const { dir, useCases } = await setup();
  const { app } = await createAtelierAppWithExtensions({
    useCases,
    events: new InMemoryEventBus(),
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const cancel = (id: string) =>
    app.request(`/api/initiatives/a/signals/${id}/cancel`, { method: "POST" });
  const signal = await sendComments(useCases, "one", "two");
  expect((await cancel(signal.id)).status).toBe(200);
  expect(await useCases.claimTasks.claimNext()).toBeNull();
  const [first] = (await useCases.readSnapshot.getSnapshot()).comments;
  expect(first).toMatchObject({
    status: "sent",
    unfinished: { kind: "skipped", reason: "You cancelled this." },
  });

  await useCases.sendSignal.sendCommentAgain(first?.id ?? "");
  const again = await claim(useCases);
  expect(again.tasks.map((i) => i.message)).toEqual(["one"]);
  // An agent works on it now, so it is too late.
  expect((await cancel(again.signal.id)).ok).toBe(false);
  await useCases.finishTasks.finish({
    taskIds: again.ids,
    claimId: again.claimId,
    result: "done",
    summary: "Done.",
  });
});

test("cancelling leaves work that waits for an answer alone", async () => {
  const { useCases } = await setup();
  const { id } = await sendComments(useCases, "one", "two");
  const { ids, claimId } = await claim(useCases);
  await askQuestion(useCases);
  await useCases.finishTasks.finish({
    taskIds: ids.slice(0, 1),
    claimId,
    result: "waiting",
    waitsFor: { collection: "questions", id: "q1" },
  });
  await useCases.claimTasks.release(id);
  await useCases.sendSignal.cancel(id);
  await answerQuestion(useCases);
  expect((await claim(useCases)).tasks.map((i) => i.message)).toEqual(["one"]);
});

test("comments that are written in the same moment keep their order", async () => {
  const { useCases } = await setup();
  const texts = Array.from({ length: 12 }, (_, i) => `Comment ${i}`);
  const { id } = await sendComments(useCases, ...texts);
  const { signal } = await claim(useCases);
  expect(signal.id).toBe(id);
  expect(signal.tasks.map((i) => i.message)).toEqual(texts);
});

test("a Playbook with an awaited record of another name lets an agent ask, wait, and get the reply", async () => {
  const [builtin] = EMBEDDED_PLAYBOOK_BUNDLES;
  if (!builtin) throw new Error("No embedded Playbook");
  const custom: PlaybookBundle = {
    ...builtin,
    manifest: { ...builtin.manifest, id: "asks", name: "Asks" },
    collections: [
      ...builtin.collections,
      {
        id: "asks",
        label: "Asks",
        cardinality: "list",
        validate: (data) => data as Record<string, unknown>,
        summarize: ({ title }, id) => ({
          title: typeof title === "string" ? title : id,
          searchText: typeof title === "string" ? title : "",
        }),
      },
    ],
    awaitedRecords: [
      {
        collection: "asks",
        isSettled: ({ data }) => data.status === "replied",
        create: (userRequest) => ({
          title: userRequest.title,
          text: userRequest.text,
          status: "open",
        }),
        read: ({ data }) => ({
          title: String(data.title),
          text: String(data.text),
          options: [],
        }),
        reply: (record, reply) => ({
          ...record.data,
          status: "replied",
          reply: { selected: reply.selected, text: reply.text },
        }),
        replyText: (record) => {
          const reply = record.data.reply as
            | { readonly text?: string }
            | undefined;
          return reply?.text ?? "";
        },
      },
    ],
  };
  const { useCases } = await setup([...EMBEDDED_PLAYBOOK_BUNDLES, custom]);
  await useCases.manageInitiatives.createInitiative({
    title: "Awaited",
    playbookId: "asks",
  });
  await useCases.sendSignal.send({
    tasks: [{ action: "comment", message: "Ask the user" }],
  });
  const { claimId, ids } = await claim(useCases);
  const asked = await useCases.askUser.ask({
    claimId,
    taskIds: ids,
    userRequest: {
      title: "Which?",
      text: "Pick one",
      options: [{ label: "A", recommended: true }, { label: "B" }],
    },
    pages: [],
  });
  expect(asked.collection).toBe("asks");
  expect(await useCases.readContent.getRecord("asks", asked.id)).toMatchObject({
    data: { title: "Which?", text: "Pick one", status: "open" },
  });
  expect(
    await useCases.readSignals.isAwaited({ collection: "asks", id: asked.id }),
  ).toBe(true);
  expect(await useCases.claimTasks.claimNext()).toBeNull();

  await useCases.askUser.reply("asks", asked.id, { selected: [1], text: "B" });
  expect(
    (await useCases.readContent.getRecord("asks", asked.id))?.data.status,
  ).toBe("replied");
  const next = await claim(useCases);
  expect(
    await useCases.readSignals.isAwaited({ collection: "asks", id: asked.id }),
  ).toBe(false);
  expect(next.tasks[0]?.answer).toMatchObject({
    collection: "asks",
    id: asked.id,
  });
  expect(next.tasks[0]?.answer?.data.reply).toEqual({
    selected: [1],
    text: "B",
  });
  await useCases.finishTasks.finish({
    taskIds: next.ids,
    claimId: next.claimId,
    result: "done",
    summary: "Done",
  });
});

test("a grouped finish saves each task origin's own accepted result fields", async () => {
  const [builtin] = EMBEDDED_PLAYBOOK_BUNDLES;
  if (!builtin) throw new Error("No embedded Playbook");
  const saved: Record<string, unknown> = {};
  const custom: PlaybookBundle = {
    ...builtin,
    manifest: { ...builtin.manifest, id: "jobs", name: "Jobs" },
    taskOrigins: [
      {
        kind: "job",
        wantsResult: () => true,
        saveResult: async (id, result) => {
          saved[id] = result.resultFields;
        },
        resultFields: [
          {
            name: "owner",
            schema: { type: "string" },
            tell: () => "Name an owner.",
            accept: ({ originId, result, reported }) => {
              if (result === "done" && !reported) {
                throw new Error("Name an owner.");
              }
              return `${originId}:${reported}`;
            },
          },
        ],
      },
    ],
  };
  const { useCases } = await setup([...EMBEDDED_PLAYBOOK_BUNDLES, custom]);
  await useCases.manageInitiatives.createInitiative({
    title: "Jobs",
    playbookId: "jobs",
  });
  await useCases.sendSignal.send({
    tasks: ["a", "b"].map((id) => ({
      action: "comment",
      message: `Do ${id}`,
      origin: { kind: "job", id },
    })),
  });
  const { claimId, ids, tasks } = await claim(useCases);
  expect(tasks[0]?.resultFields).toEqual({ owner: "Name an owner." });
  const done = {
    taskIds: ids,
    claimId,
    result: "done",
    summary: "Ok",
  } as const;
  await expect(useCases.finishTasks.finish(done)).rejects.toThrow(
    "Name an owner.",
  );
  await useCases.finishTasks.finish({
    ...done,
    resultFields: { owner: "Sam" },
  });
  expect(saved).toEqual({ a: { owner: "a:Sam" }, b: { owner: "b:Sam" } });
});

test("finish takes the result flag of each task's Playbook", async () => {
  const [builtin] = EMBEDDED_PLAYBOOK_BUNDLES;
  if (!builtin) throw new Error("No embedded Playbook");
  const saved: Record<string, unknown> = {};
  const bundle = (id: string, flag: string): PlaybookBundle => ({
    ...builtin,
    manifest: { ...builtin.manifest, id, name: id },
    taskOrigins: [
      {
        kind: "job",
        wantsResult: () => true,
        saveResult: async (id, result) => {
          saved[id] = result.resultFields;
        },
        resultFields: [
          {
            name: "owner",
            schema: { type: "string" },
            tell: () => "Name an owner.",
            accept: ({ reported }) => reported,
            option: {
              name: flag,
              value: "<name>",
              help: "Name the owner.",
              parse: ([name]) => `${flag}:${name}`,
            },
          },
        ],
      },
    ],
  });
  const playbooks = [
    builtin,
    bundle("jobs", "owner"),
    bundle("elsewhere", "assignee"),
  ];
  const { dir, useCases } = await setup(playbooks);
  for (const id of ["jobs", "elsewhere"]) {
    await useCases.manageInitiatives.createInitiative({
      title: id,
      playbookId: id,
    });
  }
  const start = (id: string) =>
    useCases.contentChanges.inInitiative(id, async () => {
      await useCases.sendSignal.send({
        tasks: [
          { action: "comment", message: "Do it", origin: { kind: "job", id } },
        ],
      });
      const { ids, claimId } = await claim(useCases);
      return [
        "finish",
        ...ids,
        "--claim",
        claimId,
        "--as",
        "done",
        "--summary",
        "Done",
        "--workspace",
        dir,
      ];
    });
  const jobs = await start("jobs");
  const elsewhere = await start("elsewhere");

  await webAppFor(dir, playbooks);
  await runCli([...jobs, "--owner", "Sam"], { playbooks });
  await expect(
    runCli([...elsewhere, "--owner", "Sam"], { playbooks }),
  ).rejects.toThrow("--owner");
  await runCli([...elsewhere, "--assignee", "Rae"], { playbooks });
  expect(saved).toEqual({
    jobs: { owner: "owner:Sam" },
    elsewhere: { owner: "assignee:Rae" },
  });

  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    await runCli(["finish", "--help"], { playbooks });
    const help = log.mock.calls[0]?.[0];
    expect(help).toContain("--owner");
    expect(help).toContain("--assignee");
    expect(help).toContain("--check");
  } finally {
    log.mockRestore();
  }
});
