import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-tasks-"));
  dirs.push(dir);
  const service = new AtelierService(
    new FilesystemWorkspaceRepository(dir, BUILTIN_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { playbooks: BUILTIN_PLAYBOOK_BUNDLES },
  );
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
    await Bun.sleep(2); // Comments are sorted by the time they were created.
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
