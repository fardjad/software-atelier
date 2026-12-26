import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { createAtelierAppWithExtensions } from "./infrastructure/web/server.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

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
    new AtelierService(
      new FilesystemWorkspaceRepository(dir, BUILTIN_PLAYBOOK_BUNDLES),
      events,
      { playbooks: BUILTIN_PLAYBOOK_BUNDLES, origin },
    );
  const agent = open("cli");
  await agent.ensureInitialized("A");
  const { app } = await createAtelierAppWithExtensions({
    service: open("browser"),
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const post = async (path: string, body: object) => {
    const res = await app.request(`/api/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const save = async (data: object) =>
    (await agent.upsertRecord("decisions", { ...data }, "d")).data;
  const comment = (body: string, author: "human" | "agent" = "human") =>
    agent.addComment({
      phase: "discuss",
      target: { kind: "page", id: "p", label: "P" },
      body,
      author,
    });
  return { dir, agent, post, save, comment };
}

test("a new decision is proposed, and accepting it needs a real approval", async () => {
  const { agent, save, comment } = await setup();
  expect((await save(PROPOSAL)).status).toBe("proposed");
  await expect(save(ACCEPTED)).rejects.toThrow("Only the user can accept");

  await agent.upsertRecord("questions", { title: "Which?" }, "open");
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
  expect((await agent.getRecord("decisions", "d"))?.data.status).toBe(
    "proposed",
  );
});

test("an approval keeps the words of the user when the comment is deleted", async () => {
  const { agent, save, comment } = await setup();
  const { id } = await comment("Yes, 15 minutes");
  const approval = { kind: "comment", id, quote: "Something I never said" };
  const saved = await save({ ...ACCEPTED, approval });
  expect(saved.approval).toMatchObject({ id, quote: "Yes, 15 minutes" });

  await agent.deleteComment(id);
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
  const { dir, agent, save } = await setup();
  const { id } = await agent.ensureInitialized();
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
  await agent.upsertRecord("questions", question, "browser");
  await post("ext/hyperagentic-software/questions/browser/answer", {
    selectedOptionIds: ["ten"],
  });
  // An agent cannot claim that its answer came from the browser.
  const reported = { ...question, status: "answered", answer };
  await agent.upsertRecord("questions", reported, "cli");
  // Saving an answered question again does not change where it was answered.
  const stored = await agent.getRecord("questions", "browser");
  await agent.upsertRecord("questions", { ...stored?.data }, "browser");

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
  const seen = (await agent.getRecord("decisions", "d"))?.revision;
  await save({ ...PROPOSAL, verdict: "A different one" });
  const accept = (revision?: string) =>
    post("ext/hyperagentic-software/decisions/d/accept", { revision });
  expect((await accept(seen)).status).toBe(409);

  const now = (await agent.getRecord("decisions", "d"))?.revision;
  expect((await accept(now)).body.data).toMatchObject({
    status: "accepted",
    verdict: "A different one",
    approval: { kind: "button" },
  });
});

test("the rules also apply to change sets and the web API", async () => {
  const { agent, post } = await setup();
  const record = { collection: "decisions", id: "d", data: ACCEPTED };
  const { conflicts } = await agent.runOperation("apply-change-set", {
    records: [record],
  });
  expect(conflicts[0]?.reason).toContain("Only the user can accept");
  const viaApi = await post("records/decisions", { id: "d", data: ACCEPTED });
  expect(JSON.stringify(viaApi.body)).toContain("Only the user can accept");
  expect(await agent.getRecord("decisions", "d")).toBeNull();
});
