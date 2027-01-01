import { expect, test } from "bun:test";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { Decision } from "../src/playbooks/hyperagentic/model/decisions/index.ts";
import { openAsSam } from "./support/signed-in.ts";
import { appOfSam } from "./support/web-app.ts";
import { newWorkspace, savedFile } from "./support/workspace.ts";

const PROPOSAL = { title: "Expiry", verdict: "15 minutes" };
const ACCEPTED = { ...PROPOSAL, status: "accepted" };
const quote = (text: string) => ({ kind: "quote", quote: text });

async function setup() {
  const dir = newWorkspace();
  const events = new InMemoryEventBus();
  const open = (origin: "browser" | "cli") =>
    openAsSam(dir, events, { origin });
  const agent = open("cli");
  const user = open("browser");
  const { id } = await agent.manageInitiatives.createInitiative({ title: "A" });
  const { app } = await appOfSam({
    useCases: user,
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
    (author === "human" ? user : agent).comments.addComment({
      phase: "discuss",
      target: { kind: "page", id: "p", label: "P" },
      body,
      author,
    });
  return { dir, id, agent, post, save, comment };
}

test("no way to save accepts a decision without an approval", async () => {
  const { agent, post, save } = await setup();
  const refused = "Only the user can accept";
  await expect(save(ACCEPTED)).rejects.toThrow(refused);
  const record = { collection: "decisions", id: "d", data: ACCEPTED };
  const { conflicts } = await agent.runOperation.runOperation(
    "apply-change-set",
    { records: [record] },
  );
  expect(conflicts[0]?.reason).toContain(refused);
  const viaApi = await post("records/decisions", { id: "d", data: ACCEPTED });
  expect(JSON.stringify(viaApi.body)).toContain(refused);
  expect(await agent.readContent.getRecord("decisions", "d")).toBeNull();
});

test("an approval has the words of a comment and says where a question was answered", async () => {
  const { agent, post, save, comment } = await setup();
  const acceptWith = async (kind: string, id: string) =>
    (await save({ ...ACCEPTED, verdict: id, approval: { kind, id } })).approval;
  const byAgent = await comment("I approve", "agent");
  await expect(acceptWith("comment", byAgent.id)).rejects.toThrow(
    "not written by the user",
  );
  const { id } = await comment("Yes, 15 minutes");
  expect(await acceptWith("comment", id)).toMatchObject({
    id,
    quote: "Yes, 15 minutes",
  });

  const question = {
    title: "Which?",
    options: [{ id: "ten", label: "Ten minutes" }],
  };
  await agent.saveRecord.upsertRecord("questions", question, "browser");
  await post("questions/browser/answer", { selectedOptionIds: ["ten"] });
  const answer = {
    selectedOptionIds: ["ten"],
    freeText: "",
    answeredAt: "2026-01-01T00:00:00.000Z",
  };
  const reported = { ...question, status: "answered", answer };
  await agent.saveRecord.upsertRecord("questions", reported, "cli");
  for (const answeredIn of ["browser", "cli"]) {
    expect(await acceptWith("question", answeredIn)).toMatchObject({
      quote: "Ten minutes",
      answeredIn,
    });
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

test("confirming an approval lets nothing drift, and another verdict does", async () => {
  const { agent, post, save } = await setup();
  await save({ ...ACCEPTED, approval: quote("15 is fine") });
  await agent.saveRecord.upsertRecord(
    "decisions",
    { ...PROPOSAL, dependsOn: ["d"] },
    "later",
  );
  const read = (id: string) => agent.readContent.getRecord("decisions", id);
  const drifted = async () =>
    (await agent.readSnapshot.getSnapshot()).drift.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id);
  const confirm = async (id: string, revision?: string) =>
    (await post(`decisions/${id}/confirm`, { revision })).status;

  expect(await confirm("d", "outdated")).toBe(409);
  expect(await confirm("later", (await read("later"))?.revision)).toBe(409);
  expect(await confirm("d", (await read("d"))?.revision)).toBe(200);
  expect((await read("d"))?.data.approval).toMatchObject({
    ...quote("15 is fine"),
    confirmedAt: expect.any(String),
  });
  expect(await drifted()).toEqual([]);

  await save({ ...ACCEPTED, verdict: "10", approval: quote("Make it 10") });
  expect(await drifted()).toEqual(["record:decisions:later"]);
});

test("the user confirms a decision without an approval, and both of one not to act", async () => {
  const { dir, id, agent, post, save } = await setup();
  const confirm = async () => {
    const [record] = await agent.readContent.listRecords("decisions");
    const { revision } = record ?? {};
    const { status, body } = await post("decisions/d/confirm", { revision });
    expect(status).toBe(200);
    return (body as { data: Decision }).data;
  };
  // This one was accepted before approvals existed.
  await savedFile(
    dir,
    ...["initiatives", id, "records", "decisions", "d.json"],
  ).write(
    JSON.stringify({
      ...{ id: "d", collection: "decisions" },
      data: { ...ACCEPTED, id: "d" },
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  expect((await confirm()).approval).toMatchObject({
    kind: "button",
    confirmedAt: expect.any(String),
  });

  await save({ ...ACCEPTED, verdict: "None", approval: quote("Fine") });
  await save({
    ...{ ...ACCEPTED, verdict: "None", problems: ["slow"], noWork: true },
    noWorkApproval: quote("Leave it"),
  });
  expect(await confirm()).toMatchObject({
    approval: { ...quote("Fine"), confirmedAt: expect.any(String) },
    noWorkApproval: {
      ...quote("Leave it"),
      confirmedAt: expect.any(String),
    },
  });
});

test("what builds on a replaced decision is reported, and the user confirms the replacement", async () => {
  const { agent, post, save } = await setup();
  const saveAs = (id: string, data: object) =>
    agent.saveRecord.upsertRecord("decisions", { ...data }, id);
  await saveAs("new", { ...ACCEPTED, approval: quote("Take the new one") });
  const old = await save({ ...ACCEPTED, approval: quote("15 is fine") });
  await saveAs("later", {
    ...ACCEPTED,
    approval: quote("Yes"),
    dependsOn: ["d"],
  });
  const approval = quote("The new one replaces it");
  await save({
    ...{ ...old, status: "replaced" },
    replacement: { by: ["new"], approval },
  });

  const { validation } = await agent.readSnapshot.getSnapshot();
  expect(
    validation.issues
      .filter((i) => i.code === "builds-on-replaced-decision")
      .map((i) => i.artifactId),
  ).toEqual(["record:decisions:later"]);
  const { conflicts } = await agent.runOperation.runOperation(
    "request-decision-task",
    { decision: "d" },
  );
  expect(conflicts[0]?.reason).toContain("replaced by new");

  const read = () => agent.readContent.getRecord("decisions", "d");
  await post("decisions/d/confirm", { revision: (await read())?.revision });
  const { data } = (await read()) ?? {};
  expect(data?.replacement).toMatchObject({
    approval: { ...approval, confirmedAt: expect.any(String) },
  });
  expect(data?.approval).not.toHaveProperty("confirmedAt");
});
