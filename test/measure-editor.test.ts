import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { createAtelierAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import { PhaseOutline } from "../src/infrastructure/web-ui/components/PhaseOutline.tsx";
import { registerPlaybookClient } from "../src/infrastructure/web-ui/extending/block-registry.ts";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";

test("the sidebar Impact badge combines recorded results and calculated activity", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-impact-badge-"));
  try {
    const useCases = createTestUseCases(
      new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
      new InMemoryEventBus(),
      { origin: "browser" },
    );
    await useCases.manageInitiatives.createInitiative({ title: "Payments" });
    await useCases.saveRecord.upsertRecord(
      "measures",
      { name: "Errors", status: "met" },
      "errors",
    );
    await useCases.saveRecord.upsertRecord(
      "measures",
      { name: "Time", status: "pending" },
      "time",
    );
    await useCases.saveRecord.upsertRecord("assessment", {
      outcome: "validated",
    });
    const snapshot = await useCases.readSnapshot.getSnapshot();
    registerPlaybookClient(
      { id: snapshot.playbook.id, playbookId: snapshot.playbook.id },
      HYPERAGENTIC_CLIENT,
    );

    const noop = () => {};
    const html = renderToStaticMarkup(
      createElement(PhaseOutline, {
        snapshot: {
          ...snapshot,
          selfDev: false,
          impact: {
            numbers: {
              ...snapshot.impact.numbers,
              driftTotal: 0,
              highLeverageSharePercent: null,
              medianTimeToClaimMs: 12000,
            },
          },
        },
        activePhase: "discover",
        activeView: { kind: "initiative-home" },
        onSelectView: noop,
        onNewPage: noop,
        onEnablePhase: noop,
        onRemovePhase: noop,
        onDeletePage: noop,
        onSwitchInitiative: noop,
        onCreateInitiative: noop,
        onDeleteInitiative: noop,
      }),
    );
    const row = html
      .split('data-atelier-component="impact-nav"')[1]
      ?.split("</button>")[0];
    expect(row).toContain(">1/2</span>");
    expect(row).toContain("background-color:var(--positive-subtle)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the Impact editor replaces measures and refuses to overwrite a newer result", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-measure-editor-"));
  try {
    const events = new InMemoryEventBus();
    const useCases = createTestUseCases(
      new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
      events,
      { origin: "browser" },
    );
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
    const { app } = await createAtelierAppWithExtensions({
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
    await rm(dir, { recursive: true, force: true });
  }
});
