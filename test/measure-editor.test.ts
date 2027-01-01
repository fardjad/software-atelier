import { expect, test } from "bun:test";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { appOfSam } from "./support/server.ts";
import { openAsSam } from "./support/signed-in.ts";
import { newWorkspace } from "./support/workspace.ts";

test("saving the measures replaces them, and refuses to overwrite a newer result", async () => {
  const dir = newWorkspace();
  try {
    const events = new InMemoryEventBus();
    const useCases = openAsSam(dir, events, { origin: "browser" });
    await useCases.manageInitiatives.createInitiative({ title: "Payments" });
    const assessment = await useCases.saveRecord.upsertRecord("assessment", {
      summary: "Early results",
      outcome: "partial",
    });
    const old = await useCases.saveRecord.upsertRecord(
      "measures",
      { name: "Time to fill in the form", target: "30 s", status: "pending" },
      "form-time",
    );
    const complaints = {
      id: "complaints",
      name: "Complaints per week",
      target: "0",
      observed: "1",
      status: "at-risk",
    };
    const { app } = await appOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const save = (revisions: {
      assessment: string | undefined;
      measures: Record<string, string | undefined>;
    }) =>
      app.request("/api/initiatives/payments/playbooks/hyperagentic/impact", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          summary: "January results",
          measures: [complaints],
          revisions,
        }),
      });

    const response = await save({
      assessment: assessment.revision,
      measures: { [old.id]: old.revision },
    });
    expect(response.status).toBe(200);
    expect(await useCases.readContent.listRecords("measures")).toMatchObject([
      { id: "complaints", data: complaints },
    ]);
    const saved = await useCases.readContent.getRecord("assessment", "default");
    expect(saved?.data.summary).toBe("January results");
    expect(saved?.data.outcome).toBeUndefined();

    const before = await useCases.readContent.getRecord(
      "measures",
      "complaints",
    );
    await useCases.saveRecord.upsertRecord("measures", {
      ...complaints,
      observed: "3",
    });
    const older = await save({
      assessment: saved?.revision,
      measures: { complaints: before?.revision },
    });
    expect(older.status).toBe(409);
    expect(
      (await useCases.readContent.getRecord("measures", "complaints"))?.data
        .observed,
    ).toBe("3");
  } finally {
  }
});
