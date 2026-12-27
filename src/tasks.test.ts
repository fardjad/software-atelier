import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { createAtelierAppWithExtensions } from "./infrastructure/web/server.ts";
import { registerHyperagenticServerRoutes } from "./playbooks/hyperagentic/server.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function open(dir: string, playbooks = BUILTIN_PLAYBOOK_BUNDLES) {
  return new AtelierService(
    new FilesystemWorkspaceRepository(dir, playbooks),
    new InMemoryEventBus(),
    { playbooks },
  );
}

async function setup(playbooks = BUILTIN_PLAYBOOK_BUNDLES) {
  const dir = await mkdtemp(join(tmpdir(), "atelier-tasks-"));
  dirs.push(dir);
  const service = open(dir, playbooks);
  const { id: initiative } = await service.ensureInitialized("A");
  return { dir, service, initiative };
}
type Service = AtelierService;

/** Queues one comment for each text and sends them together. */
async function sendComments(service: Service, ...texts: readonly string[]) {
  for (const body of texts) {
    await service.addComment({
      phase: "discover",
      target: { kind: "page", id: "p", label: "P" },
      body,
    });
  }
  const signal = await service.flushQueuedComments();
  if (!signal) throw new Error("Nothing was sent");
  return signal;
}

async function claim(service: Service, leaseMs?: number) {
  const claimed = await service.claimNextPendingSignal(undefined, leaseMs);
  if (!claimed) throw new Error("Nothing to claim");
  const { signal, items, together } = claimed;
  return {
    signal,
    items,
    together,
    claimId: signal.claimId ?? "",
    ids: items.map((i) => i.taskId),
  };
}

const askQuestion = (service: Service, id = "q1") =>
  service.upsertRecord("questions", { title: "10 or 20?" }, id);
const answerQuestion = (service: Service, id = "q1") =>
  service.upsertRecord(
    "questions",
    {
      title: "10 or 20?",
      status: "answered",
      answer: { freeText: "10", selectedOptionIds: [], answeredAt: "now" },
    },
    id,
  );
const waitsFor = { collection: "questions", id: "q1" };

async function commentsByBody(service: Service) {
  const { comments } = await service.getSnapshot();
  return Object.fromEntries(comments.map((c) => [c.body, c]));
}
async function signalById(service: Service, id: string) {
  const found = (await service.getSnapshot()).signals.find((s) => s.id === id);
  if (!found) throw new Error(`No signal ${id}`);
  return found;
}

test("each comment gets its own result", async () => {
  const { service } = await setup();
  const { id } = await sendComments(service, "a", "b", "c", "d");
  const { claimId, ids } = await claim(service);
  for (const taskId of ids.slice(0, 3)) {
    await service.finishTasks({
      taskIds: [taskId],
      claimId,
      result: "done",
      summary: `Did ${taskId}`,
    });
  }
  const last = await service.finishTasks({
    taskIds: ids.slice(3),
    claimId,
    result: "failed",
    summary: "The page is gone",
  });
  expect(last.remaining).toEqual([]);

  const comments = await commentsByBody(service);
  expect(comments.a?.status).toBe("resolved");
  expect(comments.b?.resolutionNote).toBe(`Did ${ids[1]}`);
  expect(comments.d?.status).toBe("sent");
  expect(comments.d?.unfinished).toMatchObject({
    kind: "failed",
    reason: "The page is gone",
  });
  const { inbox } = await service.getSnapshot();
  expect(inbox.map((e) => e.kind)).toEqual([
    "failed",
    undefined,
    undefined,
    undefined,
  ]);
  expect((await signalById(service, id)).status).toBe("completed");
});

test("after a claim expires, the next agent gets only unfinished work", async () => {
  const { service } = await setup();
  await sendComments(service, "a", "b");
  const first = await claim(service, 20);
  await Bun.sleep(40);
  // Finishing renews the claim on the rest, and nobody else has taken it yet.
  await service.finishTasks({
    taskIds: first.ids.slice(0, 1),
    claimId: first.claimId,
    result: "done",
    summary: "Did a",
  });
  expect(await service.claimNextPendingSignal()).toBeNull();

  await service.releaseSignal(first.signal.id);
  const second = await claim(service);
  expect(second.items.map((i) => i.message)).toEqual(["b"]);
  const late = { taskIds: second.ids, result: "done", summary: "x" } as const;
  for (const claimId of [first.claimId, ""]) {
    await expect(service.finishTasks({ ...late, claimId })).rejects.toThrow(
      "does not hold task",
    );
  }
  await service.finishTasks({ ...late, claimId: second.claimId });
});

test("a plain ack completes pending, claimed, expired, and released work", async () => {
  const { service } = await setup();
  const pending = await sendComments(service, "pending");
  await service.acknowledgeSignal(pending.id, "ok");
  const claimed = await sendComments(service, "claimed");
  await claim(service);
  await service.acknowledgeSignal(claimed.id, "ok");
  const expired = await sendComments(service, "expired");
  await claim(service, 1);
  await Bun.sleep(5);
  await service.acknowledgeSignal(expired.id, "ok");
  const released = await sendComments(service, "released");
  await claim(service);
  await service.releaseSignal(released.id);
  await service.acknowledgeSignal(released.id, "ok");

  for (const comment of Object.values(await commentsByBody(service))) {
    expect(comment.status).toBe("resolved");
  }
});

test("a waiting task continues with its answer, which a plain ack leaves alone", async () => {
  const { service } = await setup();
  const { id } = await sendComments(service, "a", "b");
  const { claimId, ids } = await claim(service);
  await askQuestion(service);
  const wait = {
    taskIds: ids.slice(0, 1),
    claimId,
    result: "waiting",
    waitsFor,
  } as const;
  await expect(
    service.finishTasks({
      ...wait,
      waitsFor: { collection: "questions", id: "nope" },
    }),
  ).rejects.toThrow("not found");
  await service.finishTasks(wait);

  await service.acknowledgeSignal(id, "Did b", claimId);
  expect((await signalById(service, id)).status).toBe("waiting");
  expect(await service.claimNextPendingSignal()).toBeNull();
  expect((await commentsByBody(service)).a?.unfinished?.waitsFor).toEqual(
    waitsFor,
  );

  await answerQuestion(service);
  expect(await service.isAwaited("questions", "q1")).toBe(true);
  await service.acknowledgeSignal(id, "again");
  expect((await commentsByBody(service)).a?.status).toBe("sent");

  const next = await claim(service);
  expect(next.items).toMatchObject([
    { message: "a", answer: { data: { answer: { freeText: "10" } } } },
  ]);
  expect(await service.isAwaited("questions", "q1")).toBe(false);
  await service.acknowledgeSignal(id, "Did a", next.claimId);
  const done = await signalById(service, id);
  expect(done.status).toBe("completed");
  expect(done.waitedMs).toBeGreaterThan(0);
});

test("a question answered before the task waits is delivered at once", async () => {
  const { service } = await setup();
  await sendComments(service, "a");
  const { claimId, ids } = await claim(service);
  await askQuestion(service);
  await answerQuestion(service);
  const { answer, finished, remaining } = await service.finishTasks({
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
  const { service } = await setup();
  for (const id of ["q1", "q2", "q3"]) {
    await service.upsertRecord("questions", { title: id }, id);
  }
  const ref = (id: string) => ({ collection: "questions", id });
  const answer = (id: string) =>
    service.answerQuestion(id, { selected: [], text: `To ${id}` });
  const { id } = await sendComments(service, "a");
  const first = await claim(service);
  const wait = (claimId: string) =>
    service.finishTasks({
      taskIds: first.ids,
      claimId,
      result: "waiting",
      waitsFor: ref("q1"),
      alsoWaitsFor: [ref("q2"), ref("q3")],
    });
  await answer("q1");
  const outcome = await wait(first.claimId);
  expect(outcome.finished).toEqual(first.ids);
  expect((await commentsByBody(service)).a?.unfinished?.alsoWaitsFor).toEqual([
    ref("q2"),
    ref("q3"),
  ]);
  expect(await service.isAwaited("questions", "q2")).toBe(true);

  await answer("q2");
  expect(await service.claimNextPendingSignal()).toBeNull();
  // A deleted question holds nothing up.
  await service.deleteRecord("questions", "q3");
  const next = await claim(service);
  expect(next.items[0]?.answers?.map((r) => r.id)).toEqual(["q1", "q2"]);
  expect(await service.claimNextPendingSignal()).toBeNull();

  // Everything is settled now, so the task does not have to wait again.
  const again = await service.finishTasks({
    taskIds: next.ids,
    claimId: next.claimId,
    result: "waiting",
    waitsFor: ref("q1"),
    alsoWaitsFor: [ref("q2")],
  });
  expect(again.answers).toHaveLength(2);
  expect(again.remaining).toEqual(next.ids);
  await service.finishTasks({
    taskIds: next.ids,
    claimId: next.claimId,
    result: "waiting",
    waitsFor: ref("q1"),
  });
  await service.acknowledgeSignal(id, "Done", next.claimId);
  expect((await commentsByBody(service)).a?.status).toBe("resolved");
});

test("tasks that wait for the same question are delivered together", async () => {
  const { service } = await setup();
  await askQuestion(service);
  for (const text of ["a", "b"]) {
    await sendComments(service, text);
    const { claimId, ids } = await claim(service);
    await service.finishTasks({
      taskIds: ids,
      claimId,
      result: "waiting",
      waitsFor,
    });
  }
  await answerQuestion(service);
  const { claimId, ids, together } = await claim(service);
  const otherIds = together.flatMap((w) => w.items.map((i) => i.taskId));
  expect(otherIds).toHaveLength(1);
  const { remaining } = await service.finishTasks({
    taskIds: [...ids, ...otherIds],
    claimId,
    result: "done",
    summary: "Both",
  });
  expect(remaining).toEqual([]);
  expect((await commentsByBody(service)).b?.resolutionNote).toBe("Both");
});

test("withdrawn work is not delivered, and its result is not saved", async () => {
  const { service } = await setup();
  await sendComments(service, "deleted", "resolved", "kept", "late");
  const comments = await commentsByBody(service);
  await service.deleteComment(comments.deleted?.id ?? "");
  await service.updateComment(comments.resolved?.id ?? "", {
    status: "resolved",
  });
  const { claimId, items, ids } = await claim(service);
  expect(items.map((i) => i.message)).toEqual(["kept", "late"]);

  await service.deleteComment(comments.late?.id ?? "");
  const { finished, withdrawn } = await service.finishTasks({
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
  const { service } = await setup();
  await askQuestion(service);
  const { id } = await sendComments(service, "a", "b");
  const { claimId, ids } = await claim(service);
  await service.finishTasks({
    taskIds: ids,
    claimId,
    result: "waiting",
    waitsFor,
  });
  await service.deleteComment((await commentsByBody(service)).a?.id ?? "");
  expect((await signalById(service, id)).tasks?.[0]?.status).toBe("closed");
  await service.deleteRecord("questions", "q1");
  const { items } = await claim(service);
  expect(items.map((i) => i.message)).toEqual(["b"]);
  expect(items[0]?.answer).toBeUndefined();
});

test("deleting an initiative closes its tasks", async () => {
  const { service, initiative } = await setup();
  const { id } = await sendComments(service, "a");
  await service.createInitiative({ title: "B" });
  await service.deleteInitiative(initiative);
  expect((await signalById(service, id)).tasks?.[0]).toMatchObject({
    status: "closed",
    summary: "The initiative was deleted.",
  });
  expect(await service.claimNextPendingSignal()).toBeNull();
});

test("failed work without a comment or step can be sent again once", async () => {
  const { service } = await setup();
  const { id } = await service.emitSignal({
    mode: "single",
    items: [{ action: "migrate", message: "Migrate" }],
  });
  const { claimId, ids } = await claim(service);
  await expect(
    service.finishTasks({ taskIds: ids, claimId, result: "failed" }),
  ).rejects.toThrow("Say why");
  await service.finishTasks({
    taskIds: ids,
    claimId,
    result: "failed",
    summary: "No access",
  });
  const again = await service.sendTasksAgain(id);
  await expect(service.sendTasksAgain(id)).rejects.toThrow("no failed");
  expect((await claim(service)).signal.id).toBe(again.id);
  expect((await signalById(service, id)).tasks?.[0]?.summary).toBe("No access");
});

test("a failed comment is sent again, also without its old task", async () => {
  const { dir, service } = await setup();
  await sendComments(service, "a");
  const { claimId, ids } = await claim(service);
  await service.finishTasks({
    taskIds: ids,
    claimId,
    result: "skipped",
    summary: "Not my work",
  });
  await Bun.write(join(dir, ".local", "signals.json"), "[]");
  const comment = (await commentsByBody(service)).a;
  const again = await service.sendCommentAgain(comment?.id ?? "");
  expect((await commentsByBody(service)).a).toMatchObject({
    status: "sent",
    signalId: again.id,
  });
  expect((await commentsByBody(service)).a?.unfinished).toBeUndefined();
  expect((await claim(service)).items[0]?.message).toBe("a");
});

test("a signal claimed by the old version can be finished", async () => {
  const { dir, service } = await setup();
  const { id } = await sendComments(service, "a", "b");
  const path = join(dir, ".local", "signals.json");
  const [stored] = await Bun.file(path).json();
  const { tasks: _tasks, initiativeId: _initiative, ...old } = stored;
  await Bun.write(
    path,
    JSON.stringify([
      {
        ...old,
        status: "acknowledged",
        acknowledgedAt: new Date().toISOString(),
        claimId: "clm-old",
        claimExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    ]),
  );
  expect(await service.claimNextPendingSignal()).toBeNull();
  await service.acknowledgeSignal(id, "Done", "clm-old");
  expect((await commentsByBody(service)).b?.status).toBe("resolved");
});

async function cli(dir: string, ...args: readonly string[]) {
  const proc = Bun.spawn(
    [process.execPath, "src/bin.ts", ...args, "--workspace", dir],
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
async function answerInBrowser(service: Service) {
  const router = new Hono();
  registerHyperagenticServerRoutes({
    router,
    service,
    namespace: "",
    basePath: "",
    events: new InMemoryEventBus(),
  });
  const body = JSON.stringify({ freeText: "10" });
  await router.request("/questions/q1/answer", { method: "POST", body });
}

test("an agent finishes tasks one by one through the CLI", async () => {
  const { dir, service } = await setup();
  await sendComments(service, "a", "b", "c");
  expect((await cli(dir, "listen", "--once")).stderr).toContain(
    "Say which agent listens",
  );
  expect(
    (await cli(dir, "listen", "--agent", "tester", "--once")).stderr,
  ).toContain(`Say with --initiative for which initiative`);
  const { id } = await service.getConfig();
  const listen = () =>
    cli(dir, "listen", "--agent", "tester", "--initiative", id, "--once");
  const { json: signal } = await listen();
  expect(signal.nextStep.rearm).toContain(`--agent tester --initiative ${id}`);
  expect(signal.tasks).toBeUndefined();
  const [a, b, c] = signal.items.map((i: { taskId: string }) => i.taskId);
  const finish = (...args: readonly string[]) =>
    cli(dir, "finish", ...args, "--claim", signal.claimId);

  const done = await finish(a, "--as", "done", "--summary", "Did a");
  expect(done.json.remaining).toEqual([b, c]);
  expect((await finish(b, "--as", "failed")).stderr).toContain("Say why");
  await finish(b, "--as", "failed", "--summary", "No log");

  await askQuestion(service);
  await finish(c, "--waits-for", "questions/q1");
  await answerInBrowser(service);
  const { json: next } = await listen();
  expect(next.items).toMatchObject([{ taskId: c, answer: { id: "q1" } }]);
  // The answer came with the task, so no separate request was sent.
  expect(await service.claimNextPendingSignal()).toBeNull();
}, 20_000);

test("an answer that came early is delivered once", async () => {
  const { service } = await setup();
  await sendComments(service, "a");
  const { claimId, ids } = await claim(service);
  await askQuestion(service);
  await answerInBrowser(service);
  const { answer } = await service.finishTasks({
    taskIds: ids,
    claimId,
    result: "waiting",
    waitsFor,
  });
  expect(answer?.id).toBe("q1");
  expect(await service.claimNextPendingSignal()).toBeNull();
});

test("an initiative with a broken Playbook does not hold back work from others", async () => {
  const [builtin] = BUILTIN_PLAYBOOK_BUNDLES;
  if (!builtin) throw new Error("No Playbook");
  const custom = {
    ...builtin,
    manifest: { ...builtin.manifest, id: "custom" },
  };
  const all = [...BUILTIN_PLAYBOOK_BUNDLES, custom];
  const { dir, service, initiative } = await setup(all);
  const { id } = await service.createInitiative({
    title: "B",
    playbookId: "custom",
  });
  await sendComments(service, "in B");
  await service.switchInitiative(initiative);
  await sendComments(service, "in A");

  const skipped: string[] = [];
  const broken = open(dir);
  const next = await broken.claimNextPendingSignal(undefined, undefined, (i) =>
    skipped.push(i),
  );
  expect(next?.items[0]?.message).toBe("in A");
  expect(skipped).toEqual([id]);
  expect((await claim(open(dir, all))).items[0]?.message).toBe("in B");
});

test("the user can cancel work that no agent has started, and send it again", async () => {
  const { dir, service } = await setup();
  const { app } = await createAtelierAppWithExtensions({
    service,
    events: new InMemoryEventBus(),
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const cancel = (id: string) =>
    app.request(`/api/signals/${id}/cancel`, { method: "POST" });
  const signal = await sendComments(service, "one", "two");
  expect((await cancel(signal.id)).status).toBe(200);
  expect(await service.claimNextPendingSignal()).toBeNull();
  const [first] = (await service.getSnapshot()).comments;
  expect(first).toMatchObject({
    status: "sent",
    unfinished: { kind: "skipped", reason: "You cancelled this." },
  });

  await service.sendCommentAgain(first?.id ?? "");
  const again = await claim(service);
  expect(again.items.map((i) => i.message)).toEqual(["one"]);
  // An agent works on it now, so it is too late.
  expect((await cancel(again.signal.id)).ok).toBe(false);
  await service.finishTasks({
    taskIds: again.ids,
    claimId: again.claimId,
    result: "done",
    summary: "Done.",
  });
});

test("cancelling leaves work that waits for an answer alone", async () => {
  const { service } = await setup();
  const { id } = await sendComments(service, "one", "two");
  const { ids, claimId } = await claim(service);
  await askQuestion(service);
  await service.finishTasks({
    taskIds: ids.slice(0, 1),
    claimId,
    result: "waiting",
    waitsFor: { collection: "questions", id: "q1" },
  });
  await service.releaseSignal(id);
  await service.cancelSignal(id);
  await answerQuestion(service);
  expect((await claim(service)).items.map((i) => i.message)).toEqual(["one"]);
});

test("comments that are written in the same moment keep their order", async () => {
  const { service } = await setup();
  const texts = Array.from({ length: 12 }, (_, i) => `Comment ${i}`);
  const { id } = await sendComments(service, ...texts);
  const { signal } = await claim(service);
  expect(signal.id).toBe(id);
  expect(signal.items.map((i) => i.message)).toEqual(texts);
});
