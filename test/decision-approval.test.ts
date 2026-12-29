import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { createAtelierAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import { checkNeededFor } from "../src/playbooks/hyperagentic/decision-checks.ts";
import type { Decision } from "../src/playbooks/hyperagentic/schemas.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const PROPOSAL = { title: "Expiry", verdict: "15 minutes" };
const ACCEPTED = { ...PROPOSAL, status: "accepted" };
const quote = (text: string) => ({ kind: "quote", quote: text });

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-approval-"));
  dirs.push(dir);
  const events = new InMemoryEventBus();
  const open = (origin: "browser" | "cli") =>
    createTestUseCases(
      new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
      events,
      { origin },
    );
  const agent = open("cli");
  const { id } = await agent.manageInitiatives.createInitiative({ title: "A" });
  const { app } = await createAtelierAppWithExtensions({
    useCases: open("browser"),
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const post = async (path: string, body: object) => {
    const res = await app.request(
      `/api/initiatives/${id}/playbooks/hyperagentic/${path}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    return { status: res.status, body: await res.json() };
  };
  const save = async (data: object) =>
    (await agent.saveRecord.upsertRecord("decisions", { ...data }, "d")).data;
  const comment = (body: string, author: "human" | "agent" = "human") =>
    agent.comments.addComment({
      phase: "discuss",
      target: { kind: "page", id: "p", label: "P" },
      body,
      author,
    });
  return { dir, id, agent, post, save, comment };
}

test("a new decision is proposed, and accepting it needs a real approval", async () => {
  const { agent, save, comment } = await setup();
  expect((await save(PROPOSAL)).status).toBe("proposed");
  await expect(save(ACCEPTED)).rejects.toThrow("Only the user can accept");

  await agent.saveRecord.upsertRecord("questions", { title: "Which?" }, "open");
  const byAgent = await comment("I approve", "agent");
  for (const [approval, reason] of [
    [{ kind: "comment", id: "nope" }, "not found"],
    [{ kind: "comment", id: byAgent.id }, "not written by the user"],
    [{ kind: "question", id: "nope" }, "not found"],
    [{ kind: "question", id: "open" }, "not answered"],
    [{ kind: "quote" }, "Quote the message"],
    [{ kind: "button" }, "Only the user"],
  ] as const) {
    await expect(save({ ...ACCEPTED, approval })).rejects.toThrow(reason);
  }
  expect(
    (await agent.readContent.getRecord("decisions", "d"))?.data.status,
  ).toBe("proposed");
});

test("an approval keeps the words of the user when the comment is deleted", async () => {
  const { agent, save, comment } = await setup();
  const { id } = await comment("Yes, 15 minutes");
  const approval = { kind: "comment", id, quote: "Something I never said" };
  const saved = await save({ ...ACCEPTED, approval });
  expect(saved.approval).toMatchObject({ id, quote: "Yes, 15 minutes" });

  await agent.comments.deleteComment(id);
  // Saving it again, with or without a status and approval, changes neither.
  expect((await save({ ...saved, title: "New title" })).approval).toEqual(
    saved.approval,
  );
  expect(await save(PROPOSAL)).toMatchObject({
    status: "accepted",
    approval: saved.approval,
  });
});

test("changing an accepted verdict needs a new approval", async () => {
  const { save } = await setup();
  const saved = await save({ ...ACCEPTED, approval: quote("15 is fine") });
  const changed = { ...saved, verdict: "10 minutes" };
  await expect(save(changed)).rejects.toThrow("needs a new one");
  await expect(save({ ...PROPOSAL, verdict: "10 minutes" })).rejects.toThrow(
    "needs a new approval",
  );
  await save({ ...changed, approval: quote("Make it 10") });

  const proposed = await save({ ...changed, status: "proposed" });
  expect(proposed.approval).toBeUndefined();
});

test("a decision that was accepted before approvals existed stays accepted", async () => {
  const { dir, id, save } = await setup();
  await Bun.write(
    join(dir, "initiatives", id, "records", "decisions", "d.json"),
    JSON.stringify({
      id: "d",
      collection: "decisions",
      data: { ...ACCEPTED, id: "d" },
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  expect((await save({ ...PROPOSAL, title: "Renamed" })).status).toBe(
    "accepted",
  );
  await expect(save({ ...PROPOSAL, verdict: "10" })).rejects.toThrow(
    "needs a new approval",
  );
});

test("it is recorded whether an answer came from the browser or the CLI", async () => {
  const { agent, post, save } = await setup();
  const options = [{ id: "ten", label: "Ten minutes" }];
  const answer = {
    selectedOptionIds: ["ten"],
    freeText: "",
    answeredAt: "2026-01-01T00:00:00.000Z",
    answeredIn: "browser",
  };
  const question = { title: "Which?", options };
  await agent.saveRecord.upsertRecord("questions", question, "browser");
  await post("questions/browser/answer", {
    selectedOptionIds: ["ten"],
  });
  // An agent cannot claim that its answer came from the browser.
  const reported = { ...question, status: "answered", answer };
  await agent.saveRecord.upsertRecord("questions", reported, "cli");
  // Saving an answered question again does not change where it was answered.
  const stored = await agent.readContent.getRecord("questions", "browser");
  await agent.saveRecord.upsertRecord(
    "questions",
    { ...stored?.data },
    "browser",
  );

  for (const id of ["browser", "cli"]) {
    const approval = { kind: "question", id };
    const { approval: saved } = await save({
      ...ACCEPTED,
      verdict: id,
      approval,
    });
    expect(saved).toMatchObject({ quote: "Ten minutes", answeredIn: id });
  }
});

test("the user accepts the version they see with a button", async () => {
  const { agent, post, save } = await setup();
  await save(PROPOSAL);
  const seen = (await agent.readContent.getRecord("decisions", "d"))?.revision;
  await save({ ...PROPOSAL, verdict: "A different one" });
  const accept = (revision?: string) =>
    post("decisions/d/accept", { revision });
  expect((await accept(seen)).status).toBe(409);

  const now = (await agent.readContent.getRecord("decisions", "d"))?.revision;
  expect((await accept(now)).body.data).toMatchObject({
    status: "accepted",
    verdict: "A different one",
    approval: { kind: "button" },
  });
});

test("the rules also apply to change sets and the web API", async () => {
  const { agent, post } = await setup();
  const record = { collection: "decisions", id: "d", data: ACCEPTED };
  const { conflicts } = await agent.runOperation.runOperation(
    "apply-change-set",
    {
      records: [record],
    },
  );
  expect(conflicts[0]?.reason).toContain("Only the user can accept");
  const viaApi = await post("records/decisions", { id: "d", data: ACCEPTED });
  expect(JSON.stringify(viaApi.body)).toContain("Only the user can accept");
  expect(await agent.readContent.getRecord("decisions", "d")).toBeNull();
});

test("only the user confirms an approval, and nothing that depends on it drifts", async () => {
  const { dir, id: initiative, agent, post, save } = await setup();
  await save({ ...ACCEPTED, approval: quote("15 is fine") });
  // An agent cannot confirm it.
  const byAgent = { ...quote("15 is fine"), confirmedAt: "2026-01-01" };
  const saved = await save({ ...ACCEPTED, approval: byAgent });
  expect(saved.approval).not.toHaveProperty("confirmedAt");
  // This one was accepted before approvals existed.
  await agent.saveRecord.upsertRecord(
    "decisions",
    { ...ACCEPTED, approval: quote("Yes") },
    "old",
  );
  const file = join(
    dir,
    "initiatives",
    initiative,
    "records",
    "decisions",
    "old.json",
  );
  const { approval: _, ...data } = (await Bun.file(file).json()).data;
  await Bun.write(
    file,
    JSON.stringify({
      id: "old",
      collection: "decisions",
      data,
      updatedAt: data.updatedAt,
    }),
  );
  await agent.saveRecord.upsertRecord(
    "decisions",
    { ...PROPOSAL, dependsOn: ["d", "old"] },
    "later",
  );
  const read = async (id: string) =>
    await agent.readContent.getRecord("decisions", id);
  const drifted = async () =>
    (await agent.readSnapshot.getSnapshot()).drift.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id);

  const confirm = (id: string, revision?: string) =>
    post(`decisions/${id}/confirm`, { revision });
  expect((await confirm("d", "outdated")).status).toBe(409);
  expect((await confirm("later", (await read("later"))?.revision)).status).toBe(
    409,
  );
  for (const id of ["d", "old"]) {
    expect((await confirm(id, (await read(id))?.revision)).status).toBe(200);
  }
  expect((await read("d"))?.data.approval).toMatchObject({
    ...quote("15 is fine"),
    confirmedAt: expect.any(String),
  });
  expect((await read("old"))?.data.approval).toMatchObject({
    kind: "button",
    confirmedAt: expect.any(String),
  });
  expect(await drifted()).toEqual([]);

  // A new verdict needs a new approval, and that one is not confirmed.
  const next = { ...ACCEPTED, verdict: "10", approval: quote("Make it 10") };
  expect((await save(next)).approval).not.toHaveProperty("confirmedAt");
  expect(await drifted()).toEqual(["record:decisions:later"]);
});

test("only the user replaces a decision, and what builds on it is reported", async () => {
  const { agent, post, save } = await setup();
  const saveAs = (id: string, data: object) =>
    agent.saveRecord.upsertRecord("decisions", { ...data }, id);
  await saveAs("new", { ...ACCEPTED, approval: quote("Take the new one") });
  await saveAs("idea", PROPOSAL);
  const old = await save({ ...ACCEPTED, approval: quote("15 is fine") });
  await saveAs("later", {
    ...ACCEPTED,
    approval: quote("Yes"),
    dependsOn: ["d"],
  });

  const replaced = (replacement?: object) =>
    save({ ...old, status: "replaced", ...(replacement && { replacement }) });
  const approval = quote("The new one replaces it");
  for (const [replacement, reason] of [
    [undefined, "Say what replaces"],
    [{ approval }, "Say what replaces"],
    [{ by: ["new"] }, "Only the user can replace"],
    [{ by: ["d"], approval }, "cannot replace"],
    [{ by: ["idea"], approval }, "cannot replace"],
    [{ by: ["nope"], approval }, "cannot replace"],
    [{ by: ["new"], approval: { kind: "button" } }, "Only the user"],
  ] as const) {
    await expect(replaced(replacement)).rejects.toThrow(reason);
  }
  await expect(
    saveAs("idea", {
      ...PROPOSAL,
      status: "replaced",
      replacement: { reason: "Not needed", approval },
    }),
  ).rejects.toThrow("Only an accepted decision");

  const saved = await replaced({ by: ["new"], approval });
  expect(saved).toMatchObject({
    status: "replaced",
    approval: quote("15 is fine"),
    replacement: { by: ["new"], approval },
  });
  // Saving it again changes nothing, and the old approval does not bring it back.
  expect(await save({ ...PROPOSAL, title: "Renamed" })).toMatchObject({
    status: "replaced",
    replacement: saved.replacement,
  });
  await expect(save({ ...PROPOSAL, verdict: "20" })).rejects.toThrow("Keep");
  await expect(save(old)).rejects.toThrow("before the decision was replaced");

  const { validation } = await agent.readSnapshot.getSnapshot();
  expect(
    validation.issues
      .filter((i) => i.code === "builds-on-replaced-decision")
      .map((i) => i.artifactId),
  ).toEqual(["record:decisions:later"]);
  const { conflicts } = await agent.runOperation.runOperation(
    "request-decision-task",
    {
      decision: "d",
    },
  );
  expect(conflicts[0]?.reason).toContain("replaced by new");

  const { revision } =
    (await agent.readContent.getRecord("decisions", "d")) ?? {};
  await post("decisions/d/confirm", { revision });
  const { data } = (await agent.readContent.getRecord("decisions", "d")) ?? {};
  expect(data?.replacement).toMatchObject({
    approval: { ...approval, confirmedAt: expect.any(String) },
  });
  expect(data?.approval).not.toHaveProperty("confirmedAt");

  expect(
    await save({ ...ACCEPTED, approval: quote("Use it again") }),
  ).not.toHaveProperty("replacement");
});

test("the user confirms both approvals of a decision not to act at once", async () => {
  const { agent, post, save } = await setup();
  const accepted = await save({ ...ACCEPTED, approval: quote("Fine") });
  await save({
    ...accepted,
    problems: ["slow"],
    noWork: true,
    noWorkApproval: quote("Leave it"),
  });
  const revision = (await agent.readContent.listRecords("decisions"))[0]
    ?.revision;
  const { status, body } = await post("decisions/d/confirm", { revision });
  expect(status).toBe(200);
  const { data } = body as { data: Decision };
  expect(data.approval?.confirmedAt).toBeString();
  expect(data.noWorkApproval).toMatchObject({ quote: "Leave it" });
  expect(checkNeededFor(data)).toBeNull();
  expect(
    checkNeededFor({ ...data, noWorkApproval: { kind: "quote", quote: "x" } }),
  ).toBe("reported");
});
