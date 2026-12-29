import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AtelierService } from "../src/application/atelier-service.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { createAtelierAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import { PhaseOutline } from "../src/infrastructure/web-ui/components/PhaseOutline.tsx";
import { registerPlaybookClient } from "../src/infrastructure/web-ui/extending/block-registry.ts";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/client.tsx";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";

test("the sidebar Impact badge combines recorded results and calculated activity", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-impact-badge-"));
  try {
    const service = new AtelierService(
      new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
      new InMemoryEventBus(),
      { playbooks: EMBEDDED_PLAYBOOK_BUNDLES, origin: "browser" },
    );
    await service.createInitiative({ title: "Payments" });
    await service.upsertRecord(
      "measures",
      { name: "Errors", status: "met" },
      "errors",
    );
    await service.upsertRecord(
      "measures",
      { name: "Time", status: "pending" },
      "time",
    );
    await service.upsertRecord("assessment", { outcome: "validated" });
    const snapshot = await service.getSnapshot();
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
    const service = new AtelierService(
      new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
      events,
      { playbooks: EMBEDDED_PLAYBOOK_BUNDLES, origin: "browser" },
    );
    await service.createInitiative({ title: "Payments" });
    const assessment = await service.upsertRecord("assessment", {
      summary: "Early results",
      outcome: "partial",
    });
    const old = await service.upsertRecord(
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
      service,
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
    expect(await service.listRecords("measures")).toMatchObject([
      { id: "complaints", data: complaints },
    ]);
    const saved = await service.getRecord("assessment", "default");
    expect(saved?.data.summary).toBe("January results");
    expect(saved?.data.outcome).toBeUndefined();

    const before = await service.getRecord("measures", "complaints");
    await service.upsertRecord("measures", { ...complaints, observed: "3" });
    const older = await save({
      assessment: saved?.revision,
      measures: { complaints: before?.revision },
    });
    expect(older.status).toBe(409);
    expect(
      (await service.getRecord("measures", "complaints"))?.data.observed,
    ).toBe("3");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
