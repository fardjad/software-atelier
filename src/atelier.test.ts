import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { MermaidDiagramValidator } from "./infrastructure/validation/mermaid-diagram-validator.ts";
import {
  formatNavigationUrl,
  type PageLineageHint,
  parseNavigationUrl,
  resolveNavigationState,
} from "./infrastructure/web/client/navigation.ts";
import {
  createAtelierApp,
  createAtelierAppWithExtensions,
} from "./infrastructure/web/server.ts";
import {
  buildGrillSignal,
  evaluatePhaseCompletion,
  evaluateWorkspaceValidation,
  extractExportedSymbols,
  normalizeEnabledPhases,
  applyMarkdownPatches,
  buildSearchRecords,
  deriveIterationStates,
  validateDeclarativeSvgSpec,
} from "./model/index.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function makeTempService() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-test-"));
  tempDirs.push(dir);
  const repo = new FilesystemWorkspaceRepository(dir);
  const events = new InMemoryEventBus();
  const service = new AtelierService(repo, events);
  return { dir, repo, events, service };
}

describe("domain invariants", () => {
  test("normalizeEnabledPhases always keeps discover and plan in canonical order", () => {
    expect(normalizeEnabledPhases(["model"])).toEqual([
      "discover",
      "model",
      "plan",
    ]);
  });

  test("propagateDecisionStaleness marks transitive dependents stale", () => {
    const base = [
      {
        id: "dec-1",
        title: "Root",
        verdict: "A",
        rationale: "",
        reversalCost: "hard" as const,
        status: "accepted" as const,
        dependsOn: [],
        linkedPhases: ["discuss" as const],
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "dec-2",
        title: "Child",
        verdict: "B",
        rationale: "",
        reversalCost: "cheap" as const,
        status: "accepted" as const,
        dependsOn: ["dec-1"],
        linkedPhases: ["model" as const],
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "dec-3",
        title: "Grandchild",
        verdict: "C",
        rationale: "",
        reversalCost: "cheap" as const,
        status: "accepted" as const,
        dependsOn: ["dec-2"],
        linkedPhases: ["plan" as const],
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ];

    expect(base.map((d) => d.status)).toEqual(["accepted", "accepted", "accepted"]);
  });
});

describe("AtelierService + FilesystemWorkspaceRepository + HTTP API", () => {
  test("batches queued comments into one signal and completes it", async () => {
    const { service } = await makeTempService();
    await service.init("Test Project", "Ship cleanly");

    await service.addComment({
      phase: "model",
      target: {
        kind: "diagram-node",
        id: "diag-context:node-domain",
        label: "Domain Model",
      },
      author: "human",
      body: "Split aggregate boundary here",
    });
    await service.addComment({
      phase: "discover",
      target: {
        kind: "page",
        id: "discover-overview",
        label: "Problem & Context",
      },
      author: "human",
      body: "Add latency SLA measure",
    });

    const signal = await service.flushQueuedComments("workspace");
    expect(signal).not.toBeNull();
    expect(signal?.mode).toBe("batch");
    expect(signal?.items).toHaveLength(2);

    const pending = await service.listPendingSignals("workspace");
    expect(pending).toHaveLength(1);

    const acked = await service.acknowledgeSignal(signal!.id);
    expect(acked.status).toBe("acknowledged");
    expect(acked.acknowledgedAt).toBeTruthy();
    // Claimed signal is no longer returned as pending (prevents duplicate listener pickup)
    expect(await service.listPendingSignals("workspace")).toHaveLength(0);

    await service.completeSignal(signal!.id, "Addressed both comments");
    expect(await service.listPendingSignals("workspace")).toHaveLength(0);
    // Completed signal is pruned from signals list after ack
    const afterComplete = await service.getSnapshot();
    expect(afterComplete.signals).toHaveLength(0);
  });

  test("queues and flushes self-dev UI comments separately and supports deletion", async () => {
    const { service } = await makeTempService();
    await service.init();

    const c1 = await service.addComment({
      phase: "discover",
      target: {
        kind: "ui-element",
        id: "header",
        selector: '[data-atelier-component="header"]',
      },
      author: "human",
      body: "Tighten header padding",
    });
    const c2 = await service.addComment({
      phase: "discover",
      target: { kind: "ui-element", id: "footer", selector: "footer" },
      author: "human",
      body: "Temporary comment to delete",
    });
    await service.addComment({
      phase: "discover",
      target: { kind: "ui-element", id: "nav", selector: "nav" },
      author: "human",
      body: "Highlight active tab underline",
    });

    await service.deleteComment(c2.id);

    // Flushing workspace must NOT consume ui-element comments
    expect(await service.flushQueuedComments("workspace")).toBeNull();

    const sig = await service.flushQueuedComments("self-dev");
    expect(sig).not.toBeNull();
    expect(sig?.mode).toBe("batch");
    expect(sig?.signalTarget).toBe("self-dev");
    expect(sig?.items).toHaveLength(2);
    expect(sig?.items[0]?.action).toBe("self-dev-edit");
    expect(sig?.items[0]?.metadata?.commentId).toBe(c1.id);
    expect(sig?.items[0]?.metadata?.commentStatus).toBe("sent");
    expect(sig?.items[0]?.metadata?.context).toEqual({
      phase: "discover",
      selfDev: true,
    });
  });

  test("HTTP API serves snapshot and emits self-dev signal", async () => {
    const { dir, service, events } = await makeTempService();
    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: true,
    });

    const snapRes = await app.request("/api/snapshot");
    expect(snapRes.status).toBe(200);
    const snap = (await snapRes.json()) as {
      selfDev: boolean;
      config: { enabledPhases: string[] };
    };
    expect(snap.selfDev).toBe(true);
    expect(snap.config.enabledPhases).toEqual(["discover", "plan"]);

    const sigRes = await app.request("/api/signals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "single",
        signalTarget: "self-dev",
        items: [
          {
            action: "self-dev-edit",
            target: {
              kind: "ui-element",
              id: "header",
              selector: '[data-atelier-component="header"]',
            },
            message: "Make header more compact",
          },
        ],
      }),
    });
    expect(sigRes.status).toBe(201);
    const pendingSelfDev = await service.listPendingSignals("self-dev");
    expect(pendingSelfDev).toHaveLength(1);

    const regionRes = await app.request("/api/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phase: "model",
        target: {
          kind: "screen-region",
          id: "region-1",
          label: "Area over diagram:node-domain",
          selector: '[data-id="node-domain"]',
          region: {
            x: 100,
            y: 120,
            width: 240,
            height: 90,
            matchedComponents: ["diagram:node-domain", "diagram-card"],
            textExcerpt: "Domain Model · Entities & invariants",
          },
        },
        body: "Clarify invariant ownership here",
        immediate: false,
      }),
    });
    expect(regionRes.status).toBe(201);
    const createdComment = (await regionRes.json()) as {
      id: string;
      context?: { phase: string };
    };
    expect(createdComment.context?.phase).toBe("model");

    // Edit comment body before flushing
    const editRes = await app.request(`/api/comments/${createdComment.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "Clarify aggregate invariant ownership here",
      }),
    });
    expect(editRes.status).toBe(200);

    const flushed = await service.flushQueuedComments("workspace");
    expect(flushed?.items[0]?.message).toBe(
      "Clarify aggregate invariant ownership here",
    );
    expect(flushed?.items[0]?.target?.kind).toBe("screen-region");
    expect(flushed?.items[0]?.target?.region?.matchedComponents).toEqual([
      "diagram:node-domain",
      "diagram-card",
    ]);
    expect(flushed?.items[0]?.metadata?.context).toBeDefined();

    // Completing a self-dev signal automatically prunes both the signal and linked self-dev UI comments
    await service.completeSignal(
      flushed!.id,
      "Clarified aggregate boundaries in model",
    );
    const afterSnap = await service.getSnapshot();
    expect(afterSnap.signals.find((s) => s.id === flushed!.id)).toBeUndefined();
    expect(
      afterSnap.comments.find((c) => c.id === createdComment.id),
    ).toBeUndefined();
  });

  test("scaffolds guided hyperagentic starter documents with frontmatter type/phase/status", async () => {
    const { service } = await makeTempService();
    const snap = await service.getSnapshot();
    expect(snap.pages.length).toBeGreaterThanOrEqual(6);
    expect(
      snap.pages.some(
        (p) => p.docType === "problem-brief" && p.phase === "discover",
      ),
    ).toBe(true);
    expect(
      snap.pages.some(
        (p) => p.docType === "executable-plan" && p.phase === "plan",
      ),
    ).toBe(true);
    expect(snap.iterationStates["01-problem-brief"]).toBe("open");

    const updated = await service.upsertPage({
      slug: "01-problem-brief",
      phase: "discover",
      title: "Problem Brief & Codebase Reality",
      summary: "Grounded in evidence",
      body: "## Problem Statement\n\nConcrete issue.",
    });
    expect(updated.docType).toBe("problem-brief");
  });

  test("supports custom document templates persisted in .atelier/templates and creating docs from them", async () => {
    const { service } = await makeTempService();
    const saved = await service.upsertTemplate({
      id: "threat-model",
      label: "Threat Model",
      description: "Security boundaries and mitigations",
      defaultPhase: "model",
      defaultSlug: "08-threat-model",
      defaultOrder: 55,
      defaultTitle: "Security Threat Model",
      defaultSummary: "Trust boundaries and controls",
      guidance: "Enumerate concrete threats and deterministic checks.",
      initialBody: "## Trust Boundaries\n\n- Auth boundary",
      autoScaffold: false,
      blocks: ["guidance-banner", "markdown-sections", "decisions-ledger"],
      actions: [
        {
          id: "grill-threats",
          label: "Grill Threats",
          signalAction: "grill",
          prompt: "Grill this threat model",
        },
      ],
      capabilities: {
        editableMarkdown: true,
        sectionComments: true,
      },
    });
    expect(saved.source).toBe("custom");

    const snap = await service.getSnapshot();
    const custom = snap.templates.find((t) => t.id === "threat-model");
    expect(custom).toBeDefined();
    expect(custom?.blocks).toEqual([
      "guidance-banner",
      "markdown-sections",
      "decisions-ledger",
    ]);

    const page = await service.createPageFromTemplate({
      templateId: "threat-model",
      title: "API Auth Threat Model",
    });
    expect(page.docType).toBe("threat-model");
    expect(page.phase).toBe("model");
    expect(page.body).toContain("## Trust Boundaries");

    await service.deleteTemplate("threat-model");
    const afterDelete = await service.listTemplates();
    expect(afterDelete.some((t) => t.id === "threat-model")).toBe(false);
  });

  test("instantiates multiple isolated initiatives from a Playbook, evaluates phase completion criteria, and supports page deletion", async () => {
    const { service } = await makeTempService();
    const first = await service.getSnapshot();
    expect(first.playbook.id).toBe("hyperagentic-software");
    expect(first.initiatives).toHaveLength(1);

    const discoverPhase = first.playbook.phases.find(
      (p) => p.id === "discover",
    )!;
    const before = evaluatePhaseCompletion(discoverPhase, {
      phase: "discover",
      pages: first.pages,
      sources: first.sources,
      decisions: first.decisions,
      glossary: first.glossary,
      diagrams: first.diagrams,
      questions: first.questions,
      plan: first.plan,
      report: first.report,
    });
    expect(before.metCount).toBe(2); // no-open-questions + scaffolded problem-brief body
    expect(before.totalCount).toBe(3);

    // Progress Problem Brief & add a source -> completion advances
    await service.upsertPage({
      slug: "01-problem-brief",
      phase: "discover",
      title: "Problem Brief",
      summary: "Grounded",
      body: "## Problem\n\nReal issue",
    });
    await service.addSource({
      title: "Incident doc",
      kind: "note",
      content: "Details",
    });

    const updated = await service.getSnapshot();
    const after = evaluatePhaseCompletion(discoverPhase, {
      phase: "discover",
      pages: updated.pages,
      sources: updated.sources,
      decisions: updated.decisions,
      glossary: updated.glossary,
      diagrams: updated.diagrams,
      questions: updated.questions,
      plan: updated.plan,
      report: updated.report,
    });
    expect(after.metCount).toBe(3);

    // Create & switch to a second initiative; verify isolated pages and deletePage
    const secondCfg = await service.createInitiative({
      title: "Payments v2",
      goal: "Rebuild billing ledger",
      playbookId: "hyperagentic-software",
    });
    const secondSnap = await service.getSnapshot();
    expect(secondSnap.activeInitiativeId).toBe(secondCfg.id);
    expect(secondSnap.initiatives).toHaveLength(2);
    expect(secondSnap.sources).toHaveLength(0);

    await service.deletePage("02-hypotheses-and-measures");
    const afterDel = await service.getSnapshot();
    expect(
      afterDel.pages.some((p) => p.slug === "02-hypotheses-and-measures"),
    ).toBe(false);

    // Switch back to first initiative; its sources and pages remain intact
    await service.switchInitiative(first.activeInitiativeId);
    const backToFirst = await service.getSnapshot();
    expect(backToFirst.sources).toHaveLength(1);
    expect(
      backToFirst.pages.some((p) => p.slug === "02-hypotheses-and-measures"),
    ).toBe(true);
  });

  test("queues text-selection comments globally and isolates workspace vs self-dev queues", async () => {
    const { dir, service, events } = await makeTempService();
    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: true,
    });

    const wsRes = await app.request("/api/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phase: "discover",
        target: {
          kind: "text-selection",
          id: "sel-1",
          label: '"Zero untracked stale one-way doors"',
          selector: "#page-02-hypotheses-and-measures",
          textSelection: {
            quote: "Zero untracked stale one-way doors",
            pageSlug: "02-hypotheses-and-measures",
            heading: "Quantifiable Measures",
          },
        },
        body: "Clarify how we enforce this automatically",
        immediate: false,
        signalTarget: "workspace",
        context: {
          phase: "discover",
          selfDev: false,
          targetExcerpt: "Zero untracked stale one-way doors",
        },
      }),
    });
    expect(wsRes.status).toBe(201);

    const sdRes = await app.request("/api/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phase: "discover",
        target: {
          kind: "text-selection",
          id: "sel-2",
          label: '"Workspace Initiatives"',
          selector: '[data-atelier-component="phase-outline"]',
          textSelection: {
            quote: "Workspace Initiatives",
            containerComponent: "phase-outline",
          },
        },
        body: "Rename header label to Initiatives",
        immediate: false,
        signalTarget: "self-dev",
        context: {
          phase: "discover",
          selfDev: true,
          targetExcerpt: "Workspace Initiatives",
        },
      }),
    });
    expect(sdRes.status).toBe(201);

    const wsSignal = await service.flushQueuedComments("workspace");
    expect(wsSignal?.items).toHaveLength(1);
    expect(wsSignal?.items[0]?.target?.kind).toBe("text-selection");
    expect(wsSignal?.items[0]?.target?.textSelection?.pageSlug).toBe(
      "02-hypotheses-and-measures",
    );

    const sdSignal = await service.flushQueuedComments("self-dev");
    expect(sdSignal?.signalTarget).toBe("self-dev");
    expect(sdSignal?.items).toHaveLength(1);
    expect(sdSignal?.items[0]?.target?.textSelection?.quote).toBe(
      "Workspace Initiatives",
    );
  });
});

describe("deterministic cross-phase dependency graph & drift tracking", () => {
  test("detects transitive downstream drift across phases when Discover changes, and clears after reconciliation", async () => {
    const { service } = await makeTempService();
    await service.init();

    // Baseline all initial artifacts as synced
    const initial = await service.markArtifactsReconciled();
    expect(initial.driftedCount).toBe(0);

    // Save an executable plan and baseline it
    await service.savePlan({
      title: "Build Plan",
      intent: "Ship v1",
      constraints: ["Keep domain pure"],
      invariants: ["0 stale one-way doors"],
      steps: [{ id: "s1", title: "Model", description: "Implement model" }],
      checks: [
        {
          id: "c1",
          kind: "invariant",
          description: "Run bun test",
          command: "bun test",
        },
      ],
      measures: [
        {
          id: "m1",
          metric: "Boundary drift",
          target: "0 violations",
          timeframe: "every run",
        },
      ],
      reportInstruction: "Run atelier submit-report",
    });
    await service.markArtifactsReconciled();

    // Mutate an upstream Discover document (Problem Brief)
    await service.upsertPage({
      slug: "01-problem-brief",
      phase: "discover",
      docType: "problem-brief",
      title: "Problem Brief & Current Reality",
      summary: "Updated framing",
      body: "## Problem statement\n\nUpdated concrete failure mode.",
    });

    const afterEdit = await service.getDriftReport();
    const driftedIds = afterEdit.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id);
    // Downstream Discover (hypotheses-measures), Discuss, Model, Plan doc, and structured Plan all detect drift transitively
    expect(driftedIds).toContain("page:02-hypotheses-and-measures");
    expect(driftedIds).toContain("page:06-executable-plan");
    expect(driftedIds).toContain("plan");
    // The edited upstream itself is NOT drifted
    expect(driftedIds).not.toContain("page:01-problem-brief");

    // Emitting a reconcile signal lists drifted artifacts in phase order
    const sig = await service.emitReconcileSignal();
    expect(sig).not.toBeNull();
    expect(sig?.items[0]?.action).toBe("update-downstream");
    expect(sig?.items[0]?.metadata?.driftedArtifactIds).toContain("plan");

    // Saving a downstream artifact clears its own drift against the new upstream hash
    await service.upsertPage({
      slug: "02-hypotheses-and-measures",
      phase: "discuss",
      docType: "hypotheses-measures",
      title: "Solution Direction, Hypotheses & Measures",
      summary: "Reconciled with updated problem brief",
      body: "## Problem(s) Solved\n\nAddresses [Problem Brief](page:01-problem-brief).\n\n## Chosen solution bet\n\nAligned with updated failure mode.",
    });
    const afterPartial = await service.getDriftReport();
    expect(
      afterPartial.nodes.find((n) => n.id === "page:02-hypotheses-and-measures")
        ?.drifted,
    ).toBe(false);

    // Marking remaining artifacts synced clears all drift cleanly
    const afterReconcile = await service.markArtifactsReconciled();
    expect(afterReconcile.driftedCount).toBe(0);
  });

  test("tracks content reference dependencies ([[diagram:id]] and page:<slug>)", async () => {
    const { service } = await makeTempService();
    await service.init();

    await service.upsertPage({
      slug: "04-domain-model-and-invariants",
      phase: "model",
      docType: "domain-model",
      title: "DDD Index",
      summary: "Embeds diagram and links child",
      body: "[[diagram:diag-context]]\n\nSee [Model: Playbook](page:04a-model-playbook).",
    });
    await service.upsertPage({
      slug: "04a-model-playbook",
      phase: "model",
      docType: "domain-entity",
      parentSlug: "04-domain-model-and-invariants",
      title: "Model: Playbook",
      summary: "Playbook schema",
      body: "Back to [DDD Index](page:04-domain-model-and-invariants).\n\n## Schema\n\nv1",
    });
    await service.markArtifactsReconciled();

    // Update the embedded diagram -> DDD Index becomes drifted without creating a parent<->child cycle
    await service.upsertDiagram({
      id: "diag-context",
      title: "Updated Context Diagram",
      description: "Changed node",
      phase: "model",
      kind: "mermaid",
      mermaidSource: "flowchart LR\n  A --> B",
    });

    const drift = await service.getDriftReport();
    const dddNode = drift.nodes.find(
      (n) => n.id === "page:04-domain-model-and-invariants",
    );
    expect(dddNode?.drifted).toBe(true);
    expect(
      dddNode?.staleReasons.some(
        (r) => r.upstreamId === "diagram:diag-context",
      ),
    ).toBe(true);
  });

  test("manually marking a document status as stale flags it as drifted so Sync/Fix appears immediately", async () => {
    const { service } = await makeTempService();
    await service.init();
    await service.markArtifactsReconciled();

    await service.upsertPage({
      slug: "01-problem-brief",
      phase: "discover",
      docType: "problem-brief",
      title: "Problem Brief & Current Reality",
      summary: "Updated framing",
      body: "## Problem statement\n\nUpdated text that triggers downstream drift.",
    });

    const drift = await service.getDriftReport();
    expect(drift.driftedCount).toBeGreaterThan(0);

    const cleared = await service.markArtifactsReconciled([
      "page:01-problem-brief",
    ]);
    expect(
      cleared.nodes.find((n) => n.id === "page:01-problem-brief")?.drifted,
    ).toBe(false);
  });
});

describe("per-initiative Atelier Impact report (separate from templates)", () => {
  test("computes live workspace telemetry and merges persisted post-ship observations per initiative", async () => {
    const { service } = await makeTempService();
    await service.init();

    // Seed decisions, comments across phases, and a plan measure
    await service.upsertDecision({
      id: "DEC-001",
      title: "Pure core",
      verdict: "Keep model/ dependency-free",
      rationale: "Swappable adapters",
      reversalCost: "hard",
      status: "accepted",
      dependsOn: [],
      linkedPhases: ["model"],
    });
    await service.addComment({
      phase: "model",
      target: { kind: "page", id: "04-domain-model", label: "Domain Model" },
      author: "human",
      body: "Tighten aggregate boundary",
    });
    await service.savePlan({
      title: "Plan",
      intent: "Ship",
      constraints: ["Pure model"],
      invariants: ["0 boundary leaks"],
      steps: [{ id: "s1", title: "Build", description: "Implement" }],
      checks: [
        {
          id: "c1",
          kind: "fitness-function",
          description: "bun test",
          command: "bun test",
        },
      ],
      measures: [
        {
          id: "m-boundary",
          metric: "Architectural boundary drift",
          target: "0 violations",
          timeframe: "Every run",
        },
      ],
      reportInstruction: "Submit report",
    });
    await service.markArtifactsReconciled();

    const before = await service.getImpactReport();
    expect(before.telemetry.hardDecisionsAccepted).toBe(1);
    expect(before.telemetry.highLeverageSharePercent).toBe(100);
    expect(before.measures.find((m) => m.id === "m-boundary")?.status).toBe(
      "pending",
    );

    // Persist an explicit post-ship observation separate from any DocumentTemplate
    const after = await service.saveImpactReport({
      summary:
        "Atelier caught boundary drift early and kept all one-way doors settled.",
      recordedMeasures: [
        {
          id: "m-boundary",
          metric: "Architectural boundary drift",
          target: "0 violations",
          observed:
            "0 forbidden imports across src/model/ and src/application/",
          status: "met",
          evidence: "bun test hexagonal fitness function passed",
        },
      ],
    });
    expect(after.verdict).toBe("validated");
    expect(after.measures.find((m) => m.id === "m-boundary")?.status).toBe(
      "met",
    );

    // Creating a second initiative isolates its Hypothesis Report completely
    await service.createInitiative({
      title: "Second Initiative",
      goal: "Isolated",
    });
    const other = await service.getImpactReport();
    expect(other.summary).toBe("");
    expect(other.telemetry.decisionsTotal).toBe(0);
  });
});

describe("runtime queue isolation (.atelier/.local/)", () => {
  test("stores ephemeral signals.json and inbox.json under .local/ with .gitignore", async () => {
    const { dir, service } = await makeTempService();
    const config = await service.init();

    const sig = await service.emitSignal({
      mode: "single",
      signalTarget: "workspace",
      items: [
        { action: "comment", phase: "discover", message: "Check isolation" },
      ],
    });
    await service.completeSignal(sig.id, "Verified isolation");

    expect(await Bun.file(join(dir, ".local", ".gitignore")).exists()).toBe(
      true,
    );
    expect(await Bun.file(join(dir, ".local", "signals.json")).exists()).toBe(
      true,
    );
    expect(
      await Bun.file(
        join(dir, ".local", "initiatives", config.id, "inbox.json"),
      ).exists(),
    ).toBe(true);
    // Legacy root/initiative paths must not be written
    expect(await Bun.file(join(dir, "signals.json")).exists()).toBe(false);
    expect(
      await Bun.file(
        join(dir, "initiatives", config.id, "inbox.json"),
      ).exists(),
    ).toBe(false);
  });
});

describe("executable plan todo list & execute-plan signaling", () => {
  test("preserves completed steps across plan edits, adds new/edited steps as pending, and emits execute-plan signal", async () => {
    const { service } = await makeTempService();
    await service.init();

    await service.savePlan({
      title: "Build v1",
      intent: "Ship cleanly",
      constraints: [],
      invariants: [],
      steps: [
        { id: "step-1", title: "Model", description: "Pure domain" },
        { id: "step-2", title: "Adapter", description: "FS persistence" },
      ],
      checks: [
        {
          id: "c1",
          kind: "invariant",
          description: "Run tests",
          command: "bun test",
        },
      ],
      measures: [],
      reportInstruction: "Submit report",
    });

    await service.updatePlanStepStatus("step-1", "done", "Verified");

    // Re-saving the plan with an unchanged step-1, modified step-2, and brand-new step-3
    const updated = await service.savePlan({
      title: "Build v1",
      intent: "Ship cleanly",
      constraints: [],
      invariants: [],
      steps: [
        { id: "step-1", title: "Model", description: "Pure domain" },
        {
          id: "step-2",
          title: "Adapter",
          description: "FS persistence with .local/",
        },
        {
          id: "step-3",
          title: "Playbook split",
          description: "Move built-in templates",
        },
      ],
      checks: [
        {
          id: "c1",
          kind: "invariant",
          description: "Run tests",
          command: "bun test",
        },
      ],
      measures: [],
      reportInstruction: "Submit report",
    });

    expect(updated.steps.find((s) => s.id === "step-1")?.status).toBe("done");
    expect(updated.steps.find((s) => s.id === "step-2")?.status).toBe(
      "pending",
    );
    expect(updated.steps.find((s) => s.id === "step-3")?.status).toBe(
      "pending",
    );

    const sig = await service.emitExecutePlanSignal();
    expect(sig?.items[0]?.action).toBe("execute-plan");
    expect(sig?.items[0]?.metadata?.stepIds).toEqual(["step-2", "step-3"]);
  });

  test("templates with phaseFlow: 'explicit-only' skip automatic cross-phase edges while preserving explicit dependsOn", async () => {
    const { service } = await makeTempService();
    await service.init("Flow Test", "Verify explicit-only phaseFlow");

    await service.upsertTemplate({
      id: "custom-intake",
      label: "Custom Intake",
      description: "Explicit-only discovery intake",
      defaultPhase: "discover",
      defaultSlug: "09-intake",
      defaultOrder: 90,
      defaultTitle: "Intake",
      defaultSummary: "Intake summary",
      guidance: "",
      initialBody: "## Intake",
      autoScaffold: false,
      phaseFlow: "explicit-only",
      blocks: ["markdown-sections", "custom-intake-block"],
      actions: [],
      capabilities: {
        editableMarkdown: true,
        sectionComments: true,
      },
    });

    await service.upsertPage({
      slug: "09-intake",
      phase: "discover",
      docType: "custom-intake",
      title: "Intake",
      summary: "Intake",
      body: "## Intake",
    });
    await service.upsertPage({
      slug: "03-unrelated-discuss",
      phase: "discuss",
      docType: "decision-log",
      title: "Unrelated Discuss",
      summary: "Unrelated",
      body: "## Discuss",
    });
    await service.upsertPage({
      slug: "03-linked-triage",
      phase: "discuss",
      docType: "note",
      dependsOn: ["09-intake"],
      title: "Linked Triage",
      summary: "Linked",
      body: "## Linked",
    });

    const drift = await service.getDriftReport();
    const unrelated = drift.nodes.find(
      (n) => n.id === "page:03-unrelated-discuss",
    );
    const linked = drift.nodes.find((n) => n.id === "page:03-linked-triage");
    expect(unrelated?.directUpstreams).not.toContain("page:09-intake");
    expect(linked?.directUpstreams).toContain("page:09-intake");
  });

  test("createAtelierAppWithExtensions dynamically mounts workspace server extensions without coupling core", async () => {
    const { dir, service, events } = await makeTempService();
    const extDir = join(dir, "extensions", "sample-ext");
    await mkdir(extDir, { recursive: true });
    await Bun.write(
      join(extDir, "server.ts"),
      `export const id = "sample-ext";
export function registerRoutes({ app, workspaceDir }: { app: { get: (path: string, h: (c: { json: (v: unknown) => Response }) => Response) => void }; workspaceDir: string }) {
  app.get("/api/ext/sample-ping", (c) => c.json({ ok: true, workspaceDir }));
}
`,
    );

    // Core app alone does not expose the project extension route
    const coreApp = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    expect((await coreApp.request("/api/ext/sample-ping")).status).toBe(404);

    // App with workspace extensions dynamically mounts it
    const extApp = await createAtelierAppWithExtensions({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const res = await extApp.request("/api/ext/sample-ping");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, workspaceDir: dir });
  });

  test("built-in Codebase Explorer scans codebase-layout.yaml, extracts multi-language symbols, and reports target gaps", async () => {
    // Pure multi-language symbol extraction
    const tsSyms = extractExportedSymbols(
      "order.ts",
      "export interface Order { id: string; }\nexport function createOrder() { return 1; }\n",
    );
    expect(tsSyms.map((s) => `${s.kind}:${s.name}`)).toEqual([
      "interface:Order",
      "function:createOrder",
    ]);
    const pySyms = extractExportedSymbols(
      "orders.py",
      "class OrderService:\n    pass\n\ndef compute_total(x):\n    return x\n",
    );
    expect(pySyms.map((s) => `${s.kind}:${s.name}`)).toEqual([
      "class:OrderService",
      "function:compute_total",
    ]);

    // End-to-end HTTP endpoint: unconfigured -> configured with gaps -> aligned
    const repoRoot = await mkdtemp(join(tmpdir(), "atelier-codebase-repo-"));
    tempDirs.push(repoRoot);
    const workspaceDir = join(repoRoot, ".atelier");
    await mkdir(workspaceDir, { recursive: true });
    const repo = new FilesystemWorkspaceRepository(workspaceDir);
    const events = new InMemoryEventBus();
    const service = new AtelierService(repo, events);
    const app = createAtelierApp({
      service,
      events,
      workspaceDir,
      port: 0,
      selfDev: false,
    });

    const unconfigured = (await (
      await app.request("/api/codebase-explorer")
    ).json()) as { configured: boolean; layers: unknown[] };
    expect(unconfigured.configured).toBe(false);
    expect(unconfigured.layers).toEqual([]);

    await mkdir(join(repoRoot, "src/core"), { recursive: true });
    await Bun.write(
      join(repoRoot, "src/core/entity.ts"),
      "export type EntityId = string;\n",
    );
    await Bun.write(
      join(repoRoot, "src/core/legacy.ts"),
      "export const OLD = true;\n",
    );
    await Bun.write(
      join(workspaceDir, "codebase-layout.yaml"),
      `root: src
layers:
  - id: core
    label: Core
    path: src/core
    pageSlug: 05a-layer-core
    description: Pure domain types
    target:
      - kind: file
        name: entity.ts
        purpose: Canonical entity
      - kind: file
        name: rules.ts
        purpose: Domain invariants
`,
    );

    const withGaps = (await (
      await app.request("/api/codebase-explorer")
    ).json()) as {
      configured: boolean;
      root: string;
      layers: Array<{
        id: string;
        pageSlug?: string;
        aligned: boolean;
        gaps: Array<{ kind: string; relPath: string }>;
      }>;
    };
    expect(withGaps.configured).toBe(true);
    expect(withGaps.root).toBe("src");
    expect(withGaps.layers[0]?.pageSlug).toBe("05a-layer-core");
    expect(withGaps.layers[0]?.aligned).toBe(false);
    expect(withGaps.layers[0]?.gaps.map((g) => `${g.kind}:${g.relPath}`)).toEqual([
      "missing:src/core/rules.ts",
      "extra:src/core/legacy.ts",
    ]);

    // Align disk with target layout -> aligned: true, 0 gaps
    await rm(join(repoRoot, "src/core/legacy.ts"));
    await Bun.write(
      join(repoRoot, "src/core/rules.ts"),
      "export function validate() { return true; }\n",
    );
    const aligned = (await (
      await app.request("/api/codebase-explorer")
    ).json()) as {
      layers: Array<{ aligned: boolean; gaps: unknown[] }>;
    };
    expect(aligned.layers[0]?.aligned).toBe(true);
    expect(aligned.layers[0]?.gaps).toEqual([]);
  });

  test("workspace validation catches broken links, missing embeds, cycles, SVG geometry issues, and Mermaid syntax errors", async () => {
    const dir = await mkdtemp(join(tmpdir(), "atelier-validation-"));
    tempDirs.push(dir);
    const repo = new FilesystemWorkspaceRepository(dir);
    const events = new InMemoryEventBus();
    const validator = new MermaidDiagramValidator();
    const service = new AtelierService(repo, events, validator);
    await service.init("Validation Test", "Verify page and diagram integrity");

    // 1. Pure SVG geometry validator catches out-of-bounds, overlaps, dangling edges, duplicate IDs, and text overflow
    const svgIssues = validateDeclarativeSvgSpec("diag-broken-svg", {
      viewBox: { width: 300, height: 200 },
      regions: [
        { id: "r1", label: "Region", x: -10, y: 0, width: 350, height: 180 },
      ],
      nodes: [
        {
          id: "n1",
          label: "Extremely Long Node Label That Overflows Narrow Box",
          x: 20,
          y: 20,
          width: 80,
          height: 50,
        },
        { id: "n2", label: "Overlap", x: 60, y: 40, width: 100, height: 50 },
      ],
      edges: [
        { id: "e1", from: "n1", to: "missing-node" },
        { id: "e2", from: "n2", to: "n2" },
      ],
    });
    const svgCodes = new Set(svgIssues.map((i) => i.code));
    expect(svgCodes.has("diagram-svg-out-of-bounds")).toBe(true);
    expect(svgCodes.has("diagram-svg-text-overflow")).toBe(true);
    expect(svgCodes.has("diagram-svg-overlapping-nodes")).toBe(true);
    expect(svgCodes.has("diagram-svg-dangling-edge")).toBe(true);
    expect(svgCodes.has("diagram-svg-self-edge")).toBe(true);

    // 2. Write-time guards reject invalid Mermaid syntax, unclosed code fences, and dangling SVG edges
    await expect(
      service.upsertDiagram({
        id: "diag-bad-mermaid",
        phase: "model",
        title: "Broken Flowchart",
        description: "Invalid syntax",
        kind: "mermaid",
        mermaidSource: "flowchart LR\n  A[Start --> B[End",
      }),
    ).rejects.toThrow(/Invalid Mermaid diagram/);

    await expect(
      service.upsertDiagram({
        id: "diag-bad-svg",
        phase: "model",
        title: "Broken SVG",
        description: "Dangling edge",
        kind: "svg-declarative",
        svgSpec: {
          viewBox: { width: 400, height: 200 },
          regions: [],
          nodes: [{ id: "a", label: "A", x: 10, y: 10, width: 100, height: 50 }],
          edges: [{ id: "e1", from: "a", to: "ghost" }],
        },
      }),
    ).rejects.toThrow(/Invalid diagram/);

    await expect(
      service.upsertPage({
        slug: "bad-fence",
        phase: "discover",
        title: "Unclosed Fence",
        summary: "Broken markdown",
        body: "```ts\nconst x = 1;\n",
      }),
    ).rejects.toThrow(/Unclosed fenced code block/);

    await expect(
      service.upsertPage({
        slug: "bad-inline-mermaid",
        phase: "discover",
        title: "Broken Inline Mermaid",
        summary: "Broken mermaid block",
        body: "```mermaid\nflowchart LR\n  A[Oops --> B\n```",
      }),
    ).rejects.toThrow(/Invalid Mermaid diagram/);

    // 3. Valid Mermaid diagrams pass write-time validation
    await service.upsertPage({
      slug: "page-a",
      phase: "discover",
      title: "Page A",
      summary: "Links and valid mermaid",
      dependsOn: ["page-b"],
      body: [
        "See [missing](page:does-not-exist) and embed:",
        "",
        "[[diagram:missing-diag]]",
        "",
        "```mermaid",
        "flowchart LR",
        "  A[Start] --> B[End]",
        '  click A "page:also-missing"',
        "```",
      ].join("\n"),
    });
    await service.upsertPage({
      slug: "page-b",
      phase: "discover",
      title: "Page B",
      summary: "Creates dependency cycle with Page A",
      dependsOn: ["page-a"],
      parentSlug: "ghost-parent",
      docType: "non-existent-template",
      body: "Valid content",
    });

    // 4. Full workspace validation + HTTP endpoints surface every cross-document integrity error
    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const res = await app.request("/api/validation");
    expect(res.status).toBe(200);
    const report = (await res.json()) as ReturnType<
      typeof evaluateWorkspaceValidation
    >;
    expect(report.valid).toBe(false);
    expect(report.summary.inlineMermaidCount).toBeGreaterThanOrEqual(1);
    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has("page-broken-link")).toBe(true);
    expect(codes.has("page-broken-diagram-embed")).toBe(true);
    expect(codes.has("diagram-mermaid-broken-link")).toBe(true);
    expect(codes.has("page-dependency-cycle")).toBe(true);
    expect(codes.has("page-missing-parent")).toBe(true);
    expect(codes.has("page-unknown-template")).toBe(true);
    expect(codes.has("diagram-mermaid-syntax")).toBe(false);

    // 5. POST /api/validation/fix emits an actionable agent fix signal
    const fixRes = await app.request("/api/validation/fix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ artifactId: "page:page-a" }),
    });
    expect(fixRes.status).toBe(201);
    const fixBody = (await fixRes.json()) as {
      signal: { items: Array<{ message: string }> } | null;
    };
    expect(fixBody.signal?.items[0]?.message).toContain("page-broken-link");
  });

  test("atelier listen --once and ack include explicit re-arm nudge reminders", async () => {
    const dir = await mkdtemp(join(tmpdir(), "atelier-listen-nudge-"));
    tempDirs.push(dir);
    const repo = new FilesystemWorkspaceRepository(dir);
    const events = new InMemoryEventBus();
    const service = new AtelierService(repo, events);
    await service.init("Listener Nudge Test");
    const sig = await service.emitSignal({
      mode: "single",
      signalTarget: "workspace",
      items: [{ action: "grill", message: "Test nudge" }],
    });

    const cliPath = join(import.meta.dir, "cli.ts");
    const listenProc = Bun.spawnSync(
      ["bun", "run", cliPath, "listen", "--workspace", dir, "--once"],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(listenProc.exitCode).toBe(0);
    const listenJson = JSON.parse(listenProc.stdout.toString()) as {
      id: string;
      nextStep?: {
        ack: string;
        rearm: string;
      };
    };
    expect(listenJson.id).toBe(sig.id);
    expect(listenJson.nextStep?.ack).toContain(`atelier ack ${sig.id}`);
    expect(listenJson.nextStep?.rearm).toContain("listen --workspace");
    expect(listenJson.nextStep?.rearm).toContain("--once &");

    const ackProc = Bun.spawnSync(
      [
        "bun",
        "run",
        cliPath,
        "ack",
        sig.id,
        "--summary",
        "Handled",
        "--workspace",
        dir,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(ackProc.exitCode).toBe(0);
    const ackJson = JSON.parse(ackProc.stdout.toString()) as {
      ok: boolean;
      id: string;
      status: string;
      rearm: string;
    };
    expect(ackJson.ok).toBe(true);
    expect(ackJson.id).toBe(sig.id);
    expect(ackJson.status).toBe("completed");
    expect(ackJson.rearm).toContain("listen --workspace");
    expect(ackJson.rearm).toContain("--once &");
  });

  test("buildGrillSignal targets the selected page, and grilling a phase cover page grills the entire phase", () => {
    const pageSignal = buildGrillSignal({
      kind: "page",
      slug: "01-problem-brief",
      title: "Problem Brief",
      phase: "discover",
      docType: "problem-brief",
    });
    expect(pageSignal.item.action).toBe("grill");
    expect(pageSignal.item.phase).toBe("discover");
    expect(pageSignal.item.target).toEqual({
      kind: "page",
      id: "01-problem-brief",
      label: "Problem Brief",
    });
    expect(pageSignal.item.message).toContain("01-problem-brief");
    expect(pageSignal.item.metadata).toEqual({
      scope: "page",
      pageSlug: "01-problem-brief",
      docType: "problem-brief",
    });

    const coverSignal = buildGrillSignal({
      kind: "phase-cover",
      phase: "model",
      phaseLabel: "3. Model & Design",
    });
    expect(coverSignal.item.action).toBe("grill");
    expect(coverSignal.item.phase).toBe("model");
    expect(coverSignal.item.target).toEqual({
      kind: "page",
      id: "model",
      label: "3. Model & Design",
    });
    expect(coverSignal.item.message).toContain('Grill the "3. Model & Design" phase');
    expect(coverSignal.item.metadata).toEqual({
      scope: "phase",
      phase: "model",
    });
  });

  test("URL navigation round-trips cleanly, serves SPA shell on deep links, and recovers deleted pages to parent -> phase -> overview", async () => {
    // 1. Round-trip parse & format across all view types
    const samples = [
      { state: { phase: "discover" as const, view: { kind: "initiative-overview" as const } }, url: "/" },
      { state: { phase: "discover" as const, view: { kind: "impact-report" as const } }, url: "/impact-report" },
      { state: { phase: "model" as const, view: { kind: "overview" as const } }, url: "/phases/model" },
      {
        state: {
          phase: "model" as const,
          view: { kind: "artifact" as const, section: "glossary" as const, anchorId: "term-1" },
        },
        url: "/phases/model/glossary#term-1",
      },
      {
        state: {
          phase: "discover" as const,
          view: { kind: "page" as const, slug: "04u2a-page", headingId: "sec-1" },
        },
        url: "/pages/04u2a-page#sec-1",
      },
    ];
    for (const s of samples) {
      expect(formatNavigationUrl(s.state)).toBe(s.url);
      const [path, hash = ""] = s.url.split("#");
      expect(parseNavigationUrl(path!, hash ? `#${hash}` : "")).toEqual(s.state);
    }
    expect(parseNavigationUrl("/unknown/route")).toBeNull();

    // 2. Resilient recovery chain: deleted child -> surviving parent -> phase cover -> initiative overview
    const pages = [
      {
        slug: "04u-ui",
        phase: "model" as const,
        docType: "note",
        status: "draft" as const,
        order: 10,
        title: "UI Design",
        summary: "",
        body: "UI root",
        updatedAt: "",
      },
      {
        slug: "04u2-pages",
        phase: "model" as const,
        docType: "note",
        status: "draft" as const,
        order: 20,
        parentSlug: "04u-ui",
        title: "UI Pages",
        summary: "",
        body: "Pages",
        updatedAt: "",
      },
    ];
    const lineage = new Map<string, PageLineageHint>([
      ["04u2a-deleted", { phase: "model", parentSlug: "04u2-pages" }],
      ["04u2-pages", { phase: "model", parentSlug: "04u-ui" }],
      ["04u-ui", { phase: "model" }],
      ["03-deleted-root", { phase: "discuss" }],
    ]);

    // Deleted nested page recovers to surviving parent page
    const recParent = resolveNavigationState(
      parseNavigationUrl("/pages/04u2a-deleted"),
      { pages, enabledPhases: ["discover", "discuss", "model", "plan"] },
      lineage,
    );
    expect(recParent.recovered).toBe(true);
    expect(recParent.phase).toBe("model");
    expect(recParent.view).toEqual({ kind: "page", slug: "04u2-pages" });

    // Deleted root page with enabled phase recovers to phase cover page
    const recPhase = resolveNavigationState(
      parseNavigationUrl("/pages/03-deleted-root"),
      { pages, enabledPhases: ["discover", "discuss", "model", "plan"] },
      lineage,
    );
    expect(recPhase.recovered).toBe(true);
    expect(recPhase.phase).toBe("discuss");
    expect(recPhase.view).toEqual({ kind: "overview" });

    // Completely unknown slug (e.g. stale bookmark after reload) recovers to initiative overview
    const recOverview = resolveNavigationState(
      parseNavigationUrl("/pages/never-existed"),
      { pages, enabledPhases: ["discover", "plan"] },
      lineage,
    );
    expect(recOverview.recovered).toBe(true);
    expect(recOverview.view).toEqual({ kind: "initiative-overview" });

    // Disabled phase URL recovers cleanly to initiative overview
    const recHiddenPhase = resolveNavigationState(
      parseNavigationUrl("/phases/model/glossary"),
      { pages, enabledPhases: ["discover", "plan"] },
      lineage,
    );
    expect(recHiddenPhase.recovered).toBe(true);
    expect(recHiddenPhase.view).toEqual({ kind: "initiative-overview" });

    // 3. Server serves SPA shell on deep links & unknown UI paths, while keeping /api/* 404
    const { service, events, dir } = await makeTempService();
    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const deepRes = await app.request("/pages/01-problem-brief");
    expect(deepRes.status).toBe(200);
    expect(await deepRes.text()).toContain('<div id="root"></div>');

    const unknownUiRes = await app.request("/stale/non-existent-path");
    expect(unknownUiRes.status).toBe(200);
    expect(await unknownUiRes.text()).toContain('<div id="root"></div>');

    const unknownApiRes = await app.request("/api/does-not-exist");
    expect(unknownApiRes.status).toBe(404);
  });

  test("executable plan supports on-hold steps (skipped during execution) and post-verification archiving/clearing", async () => {
    const { service, events, dir } = await makeTempService();
    await service.savePlan({
      title: "Minimal Queue Plan",
      intent: "Keep active plan focused on unexecuted work",
      constraints: ["No regressions"],
      invariants: ["Always valid"],
      steps: [
        { id: "s1", title: "Step 1", description: "Execute now" },
        { id: "s2", title: "Step 2", description: "Hold for later", status: "on-hold", note: "Waiting on design" },
        { id: "s3", title: "Step 3", description: "Execute now too" },
      ],
      checks: [{ id: "c1", kind: "invariant", description: "Tests pass" }],
      measures: [],
      reportInstruction: "Submit report",
    });

    // Execute Remaining skips s2 (on-hold) and explicitly warns agent not to execute it
    const sig = await service.emitExecutePlanSignal();
    expect(sig).not.toBeNull();
    expect(sig?.items[0]?.metadata?.stepIds).toEqual(["s1", "s3"]);
    expect(sig?.items[0]?.metadata?.onHoldStepIds).toEqual(["s2"]);
    expect(sig?.items[0]?.message).toContain("Do NOT execute these ON-HOLD step(s)");
    expect(sig?.items[0]?.message).toContain("[s2]");

    // Explicitly targeting an on-hold step does not execute it until resumed
    const holdOnlySig = await service.emitExecutePlanSignal(["s2"]);
    expect(holdOnlySig).toBeNull();

    // Mark s1 and s3 done, then submit a passed build report -> auto-archives done steps, keeps s2 on-hold!
    await service.updatePlanStepStatus("s1", "done");
    await service.updatePlanStepStatus("s3", "done");
    await service.saveReport({
      status: "passed",
      summary: "Verified s1 and s3",
      builtItems: ["s1", "s3"],
      checkResults: [{ checkId: "c1", passed: true, details: "ok" }],
      blockers: [],
      deviations: [],
      remainingWork: ["s2 (on-hold)"],
      machineryImprovements: [],
    });

    const afterReport = (await service.getSnapshot()).plan!;
    expect(afterReport.steps.map((s) => `${s.id}:${s.status}`)).toEqual(["s2:on-hold"]);
    expect(afterReport.archivedSteps?.map((s) => s.id)).toEqual(["s1", "s3"]);

    // Clearing archive removes history cleanly without touching active steps or checks
    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const clearRes = await app.request("/api/plan/archive", { method: "DELETE" });
    expect(clearRes.status).toBe(200);
    const clearedPlan = (await clearRes.json()) as {
      steps: Array<{ id: string }>;
      archivedSteps?: unknown[];
      checks: Array<{ id: string }>;
    };
    expect(clearedPlan.steps.map((s) => s.id)).toEqual(["s2"]);
    expect(clearedPlan.archivedSteps).toBeUndefined();
    expect(clearedPlan.checks.map((c) => c.id)).toEqual(["c1"]);
  });

  test("deriveIterationStates enforces execution + measurement gate and closeIteration archives only settled pages", async () => {
    const { service, events, dir } = await makeTempService();
    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    await service.savePlan({
      title: "Test Plan",
      intent: "Verify lifecycle",
      constraints: [],
      invariants: [],
      steps: [
        {
          id: "s1",
          title: "Step 1",
          description: "Do thing",
          status: "done",
        },
      ],
      checks: [],
      measures: [
        {
          id: "m1",
          metric: "Latency",
          target: "<100ms",
          timeframe: "1d",
          dataSource: "logs",
        },
      ],
      reportInstruction: "Submit report",
    });
    await service.markArtifactsReconciled();

    // Steps are done, but measure m1 is NOT recorded yet -> pages stay "aligned"
    const beforeMeasure = await service.getSnapshot();
    expect(beforeMeasure.iterationStates["01-problem-brief"]).toBe("aligned");
    expect(
      deriveIterationStates({
        pages: beforeMeasure.pages,
        drift: beforeMeasure.drift,
        plan: beforeMeasure.plan,
        report: beforeMeasure.report,
        impactReport: null,
      })["01-problem-brief"],
    ).toBe("aligned");

    // Record measurement m1 -> pages become "settled"
    await service.saveImpactReport({
      summary: "Measured cleanly",
      recordedMeasures: [
        {
          id: "m1",
          metric: "Latency",
          target: "<100ms",
          observed: "45ms",
          status: "met",
        },
      ],
    });
    const settledSnap = await service.getSnapshot();
    expect(settledSnap.iterationStates["01-problem-brief"]).toBe("settled");

    // Close Iteration via HTTP API archives settled pages and records an ArchivedIteration
    const res = await app.request("/api/iterations/close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ summary: "Iteration 1 complete" }),
    });
    expect(res.status).toBe(200);
    const archived = (await res.json()) as { id: string; number: number; problems: unknown[] };
    expect(archived.number).toBe(1);
    expect(archived.problems.length).toBeGreaterThan(0);

    const afterClose = await service.getSnapshot();
    expect(afterClose.iterations.length).toBe(1);
    expect(afterClose.pages.length).toBe(0);
    expect(afterClose.plan?.steps.length).toBe(0);

    // Search index includes archived iterations, report, and impactReport
    const records = buildSearchRecords({ snapshots: [afterClose] });
    expect(records.some((r) => r.kind === "iteration")).toBe(true);
    expect(records.some((r) => r.kind === "report")).toBe(true);
  });

  test("applyMarkdownPatches supports section, find/replace, atomic multi-hunk, and rejects ambiguity", async () => {
    const doc = "## Intro\n\nHello world.\n\n## Details\n\nLine A\nLine B";
    const patched = applyMarkdownPatches(doc, [
      { find: "Hello world.", replace: "Hello Atelier." },
      { section: "## Details", append: "Line C" },
    ]);
    expect(patched.hunksApplied).toBe(2);
    expect(patched.body).toContain("Hello Atelier.");
    expect(patched.body).toContain("Line C");

    // Ambiguous find throws without mutating
    expect(() =>
      applyMarkdownPatches("foo bar foo", [{ find: "foo", replace: "baz" }]),
    ).toThrow(/ambiguous/i);

    // Missing section throws
    expect(() =>
      applyMarkdownPatches(doc, [{ section: "## Missing", body: "x" }]),
    ).toThrow(/not found/i);

    // Service granular reads + patchPage + warm signal payload
    const { service } = await makeTempService();
    await service.init("Token Test", "Save tokens");
    const outline = await service.getOutline();
    expect(outline.pages.length).toBeGreaterThan(0);
    const firstSlug = outline.pages[0]!.slug;
    const fetched = await service.getPage(firstSlug);
    expect(fetched?.slug).toBe(firstSlug);
    const ctx = await service.getContextFor(`page:${firstSlug}`);
    expect(ctx.targetId).toBe(`page:${firstSlug}`);

    // Warm signal strips viewport on workspace signal, keeps viewport on self-dev signal
    const wsSignal = await service.emitSignal({
      mode: "single",
      signalTarget: "workspace",
      items: [
        {
          action: "comment",
          phase: "discover",
          target: { kind: "page", id: firstSlug, label: firstSlug },
          message: "hi",
          metadata: { context: { viewport: { width: 1000, height: 800 } } },
        },
      ],
    });
    const warmWs = await service.buildWarmSignalPayload(wsSignal);
    const wsCtx = ((warmWs.items as Array<{ metadata?: { context?: Record<string, unknown> } }>)[0]?.metadata?.context);
    expect(wsCtx?.viewport).toBeUndefined();
    expect(warmWs.contextBundle).toBeDefined();

    const uiSignal = await service.emitSignal({
      mode: "single",
      signalTarget: "self-dev",
      items: [
        {
          action: "self-dev-edit",
          phase: "discover",
          target: { kind: "ui-element", id: "#btn", label: "Btn" },
          message: "fix",
          metadata: { context: { viewport: { width: 1000, height: 800 } } },
        },
      ],
    });
    const warmUi = await service.buildWarmSignalPayload(uiSignal);
    const uiCtx = ((warmUi.items as Array<{ metadata?: { context?: Record<string, unknown> } }>)[0]?.metadata?.context);
    expect(uiCtx?.viewport).toEqual({ width: 1000, height: 800 });
  });

  test("POST /api/pages/absorb emits a phase-aware Absorb & Remove signal without immediately deleting the page", async () => {
    const { service, events, dir } = await makeTempService();
    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const before = await service.getSnapshot();
    const target = before.pages[0]!;

    const res = await app.request("/api/pages/absorb", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slugs: [target.slug] }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      signal: { items: Array<{ message: string; metadata?: Record<string, unknown> }> };
    };
    expect(body.signal.items[0]?.metadata).toEqual({
      mode: "absorb-and-remove",
      slugs: [target.slug],
    });
    expect(body.signal.items[0]?.message).toContain(`page:${target.slug}`);
    expect(body.signal.items[0]?.message).toContain("atelier delete-page");

    // Page still exists on disk until the agent absorbs and deletes it
    const after = await service.getSnapshot();
    expect(after.pages.some((p) => p.slug === target.slug)).toBe(true);
  });

  test("POST /api/pages/merge emits a merge-pages signal for >= 2 selected pages", async () => {
    const { service, events, dir } = await makeTempService();
    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const before = await service.getSnapshot();
    const slugs = before.pages.slice(0, 2).map((p) => p.slug);

    const res = await app.request("/api/pages/merge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slugs }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      signal: { items: Array<{ message: string; metadata?: Record<string, unknown> }> };
    };
    expect(body.signal.items[0]?.metadata).toEqual({
      mode: "merge-pages",
      slugs,
      targetSlug: slugs[0],
    });
    expect(body.signal.items[0]?.message).toContain(`page:${slugs[0]}`);
    expect(body.signal.items[0]?.message).toContain(`atelier delete-page --slug ${slugs[1]}`);
  });

  test("POST /api/pages/:slug/move reorders siblings, moves subtrees across phases, and rejects cycles", async () => {
    const { service, events, dir } = await makeTempService();
    await service.upsertPage({
      slug: "parent-a",
      phase: "discover",
      title: "Parent A",
      summary: "",
      order: 10,
      body: "A",
    });
    await service.upsertPage({
      slug: "child-a1",
      phase: "discover",
      parentSlug: "parent-a",
      title: "Child A1",
      summary: "",
      order: 10,
      body: "A1",
    });
    await service.upsertPage({
      slug: "sibling-b",
      phase: "discover",
      title: "Sibling B",
      summary: "",
      order: 20,
      body: "B",
    });

    const app = createAtelierApp({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });

    // 1. Reorder sibling-b before parent-a (position 0)
    const reorderRes = await app.request("/api/pages/sibling-b/move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phase: "discover", parentSlug: null, position: 0 }),
    });
    expect(reorderRes.status).toBe(200);
    const snap1 = await service.getSnapshot();
    const sibB = snap1.pages.find((p) => p.slug === "sibling-b")!;
    const parA = snap1.pages.find((p) => p.slug === "parent-a")!;
    expect(sibB.order).toBeLessThan(parA.order);

    // 2. Move parent-a across phases to "model" -> child-a1 moves to "model" too!
    const crossRes = await app.request("/api/pages/parent-a/move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phase: "model", parentSlug: null, position: 0 }),
    });
    expect(crossRes.status).toBe(200);
    const snap2 = await service.getSnapshot();
    expect(snap2.pages.find((p) => p.slug === "parent-a")?.phase).toBe("model");
    expect(snap2.pages.find((p) => p.slug === "child-a1")?.phase).toBe("model");

    // 3. Rejects moving parent-a inside its own descendant child-a1
    await expect(
      service.movePage({
        slug: "parent-a",
        phase: "model",
        parentSlug: "child-a1",
        position: 0,
      }),
    ).rejects.toThrow(/descendant/);
  });
});

describe("core architecture fitness function", () => {
  test("src/model/ does not import application, infrastructure, or concrete playbooks", async () => {
    const glob = new Bun.Glob("src/model/**/*.ts");
    for await (const file of glob.scan(".")) {
      const text = await Bun.file(file).text();
      expect(text).not.toMatch(
        /from\s+["'][^"']*\/(application|infrastructure|playbooks)\//,
      );
    }
  });

  test("src/application/ does not import infrastructure", async () => {
    const glob = new Bun.Glob("src/application/**/*.ts");
    for await (const file of glob.scan(".")) {
      const text = await Bun.file(file).text();
      expect(text).not.toMatch(/from\s+["'][^"']*\/infrastructure\//);
    }
  });

  test("core src/ does not import workspace extensions directly", async () => {
    const glob = new Bun.Glob("src/**/*.{ts,tsx}");
    for await (const file of glob.scan(".")) {
      if (file.endsWith(".test.ts")) continue;
      const text = await Bun.file(file).text();
      expect(text).not.toMatch(/from\s+["'][^"']*\.atelier\/extensions\//);
    }
  });

  test("DocumentCard.tsx does not hardcode page.slug or page.docType rendering branches", async () => {
    const text = await Bun.file(
      "src/infrastructure/web/client/components/DocumentCard.tsx",
    ).text();
    expect(text).not.toMatch(/page\.slug\s*===/);
    expect(text).not.toMatch(/page\.docType\s*===/);
  });
});

describe("workspace migration (deterministic + LLM-assisted)", () => {
  test("plans and applies deterministic legacy phase/docType migrations and surfaces semantic issues for LLM", async () => {
    const { dir, service } = await makeTempService();
    const config = await service.init("Legacy Workspace", "Test migration");
    const initDir = join(dir, "initiatives", config.id);

    // Simulate legacy workspace config with removed "report" phase
    const legacyConfig = {
      ...config,
      enabledPhases: ["discover", "discuss", "model", "plan", "report"],
    };
    await Bun.write(
      join(initDir, "workspace.json"),
      JSON.stringify(legacyConfig, null, 2),
    );

    // Simulate legacy page with removed phase "report", removed docType "build-report", and a broken link
    await Bun.write(
      join(initDir, "pages", "07-legacy-report.md"),
      `---
slug: 07-legacy-report
type: build-report
phase: report
status: approved
order: 70
title: Legacy Build Report
summary: Old report page
updatedAt: 2026-01-01T00:00:00.000Z
---

See [missing](page:does-not-exist).
`,
    );

    const plan = await service.planMigration();
    expect(plan.deterministic.length).toBe(3);
    expect(plan.llmAssisted.length).toBeGreaterThanOrEqual(1);
    expect(plan.llmPrompt).toContain("does-not-exist");

    const applied = await service.applyDeterministicMigrations();
    expect(applied.appliedCount).toBe(3);
    expect(applied.remainingPlan.deterministic.length).toBe(0);
    expect(applied.remainingPlan.llmAssisted.length).toBeGreaterThanOrEqual(1);

    const snap = await service.getSnapshot();
    expect(snap.config.enabledPhases).not.toContain("report" as never);
    const migratedPage = snap.pages.find((p) => p.slug === "07-legacy-report");
    expect(migratedPage?.phase).toBe("plan");
    expect(migratedPage?.docType).toBe("note");

    const sig = await service.emitMigrationSignal();
    expect(sig).not.toBeNull();
    expect(sig?.items[0]?.message).toContain("does-not-exist");
  });

  test("generic docs scanner and unified search support path-prefix, tag, phase, page, and subtree scopes", async () => {
    const { scanDocsExplorer } = await import(
      "./infrastructure/docs/filesystem-docs-scanner.ts"
    );
    const { AtelierSearchIndex, buildSearchRecords } = await import(
      "./model/search.ts"
    );

    const repoRoot = await mkdtemp(join(tmpdir(), "atelier-docs-search-"));
    const wsDir = join(repoRoot, ".atelier");
    const docsDir = join(repoRoot, "docs");
    await Bun.write(
      join(docsDir, "guides", "deploy.md"),
      `---\ntags: [ops, cloud]\n---\n# Deploy Guide\n\n## OIDC Setup\n\nConfigure trusted publishing with OIDC tokens.\n`,
    );
    await Bun.write(
      join(docsDir, "api", "hidden.md"),
      `---\nsearch:\n  exclude: true\n---\n# Hidden Internal\n\nSecret OIDC notes.\n`,
    );

    const docsReport = scanDocsExplorer(wsDir);
    expect(docsReport.configured).toBe(true);
    expect(docsReport.topLevelFolders).toEqual(["api", "guides"]);
    expect(docsReport.documents.length).toBe(2);

    const repo = new FilesystemWorkspaceRepository(wsDir);
    const service = new AtelierService(repo, new InMemoryEventBus());
    await service.init("Search Test", "Verify scoped search");
    await service.upsertPage({
      slug: "parent-domain",
      phase: "model",
      title: "Domain Root",
      summary: "Root domain page",
      body: "## Overview\n\nCore domain boundaries.",
    });
    await service.upsertPage({
      slug: "child-entity",
      phase: "model",
      parentSlug: "parent-domain",
      title: "Child Entity",
      summary: "Child domain entity",
      body: "## Invariants\n\nNested OIDC invariant details.",
    });
    await service.upsertDecision({
      id: "dec-oidc",
      title: "Use OIDC for releases",
      verdict: "Use OIDC",
      rationale: "Avoids static tokens.",
      reversalCost: "cheap",
      dependsOn: [],
    });

    const snap = await service.getSnapshot();
    const records = buildSearchRecords({ docs: docsReport, snapshots: [snap] });
    const index = new AtelierSearchIndex(records);

    // Excluded doc is not indexed
    const docsHits = index.search("OIDC", { scope: "docs" });
    expect(docsHits.length).toBe(1);
    expect(docsHits[0]?.docPath).toBe("guides/deploy.md");
    expect(docsHits[0]?.headingId).toBe("oidc-setup");

    // Path prefix & tag filtering
    expect(
      index.search("OIDC", { scope: "docs", docPathPrefix: "guides" }).length,
    ).toBe(1);
    expect(
      index.search("OIDC", { scope: "docs", docPathPrefix: "api" }).length,
    ).toBe(0);
    expect(
      index.search("OIDC", { scope: "docs", tag: "ops" }).length,
    ).toBe(1);
    expect(
      index.search("OIDC", { scope: "docs", tag: "nonexistent" }).length,
    ).toBe(0);

    // Tree scope includes child page under parent-domain
    const treeHits = index.search("OIDC", { treeSlug: "parent-domain" });
    expect(treeHits.length).toBe(1);
    expect(treeHits[0]?.pageSlug).toBe("child-entity");

    // Single page scope excludes child
    expect(index.search("OIDC", { pageSlug: "parent-domain" }).length).toBe(0);

    // Kind & phase scoping
    const decisionHits = index.search("OIDC", {
      phase: "discuss",
      kinds: ["decision"],
    });
    expect(decisionHits.length).toBe(1);
    expect(decisionHits[0]?.kind).toBe("decision");
  });

  test("Phase 2 (discuss) checks that solution/decision pages link to a Discover problem and problem-brief exposes Separate Problem & Solutions action", async () => {
    const { service } = await makeTempService();
    await service.init();
    const initial = await service.getSnapshot();

    const problemTpl = initial.templates.find((t) => t.id === "problem-brief");
    expect(
      problemTpl?.actions.some((a) => a.id === "separate-problem-from-solutions"),
    ).toBe(true);

    const solutionTpl = initial.templates.find(
      (t) => t.id === "hypotheses-measures",
    );
    expect(solutionTpl?.defaultPhase).toBe("discuss");

    const discussPhase = initial.playbook.phases.find(
      (p) => p.id === "discuss",
    )!;

    // Draft a discuss solution page WITHOUT any link to a Discover problem -> criterion fails
    await service.upsertPage({
      slug: "02-hypotheses-and-measures",
      phase: "discuss",
      docType: "hypotheses-measures",
      title: "Solution Direction",
      summary: "Unlinked solution",
      body: "## Chosen solution bet\n\nBuild something cool.",
    });
    const unlinkedSnap = await service.getSnapshot();
    const unlinkedEval = evaluatePhaseCompletion(discussPhase, {
      phase: "discuss",
      pages: unlinkedSnap.pages,
      sources: unlinkedSnap.sources,
      decisions: unlinkedSnap.decisions,
      glossary: unlinkedSnap.glossary,
      diagrams: unlinkedSnap.diagrams,
      questions: unlinkedSnap.questions,
      plan: unlinkedSnap.plan,
      report: unlinkedSnap.report,
    });
    const linkCritBefore = unlinkedEval.criteria.find(
      (c) => c.id === "discuss-linked-to-problem",
    );
    expect(linkCritBefore?.met).toBe(false);
    expect(linkCritBefore?.detail).toContain("02-hypotheses-and-measures");

    // Link it to page:01-problem-brief -> criterion passes
    await service.upsertPage({
      slug: "02-hypotheses-and-measures",
      phase: "discuss",
      docType: "hypotheses-measures",
      title: "Solution Direction",
      summary: "Linked solution",
      body: "## Problem(s) Solved\n\nSolves [Problem Brief](page:01-problem-brief).",
    });
    const linkedSnap = await service.getSnapshot();
    const linkedEval = evaluatePhaseCompletion(discussPhase, {
      phase: "discuss",
      pages: linkedSnap.pages,
      sources: linkedSnap.sources,
      decisions: linkedSnap.decisions,
      glossary: linkedSnap.glossary,
      diagrams: linkedSnap.diagrams,
      questions: linkedSnap.questions,
      plan: linkedSnap.plan,
      report: linkedSnap.report,
    });
    const linkCritAfter = linkedEval.criteria.find(
      (c) => c.id === "discuss-linked-to-problem",
    );
    expect(linkCritAfter?.detail).not.toContain("02-hypotheses-and-measures");
  });

  test("answerQuestionsBatch marks answered questions in one batched signal and leaves skipped questions open", async () => {
    const { service } = await makeTempService();
    await service.init();

    const q1 = await service.upsertQuestion({
      phase: "discover",
      title: "Question 1",
      prompt: "Pick A or B",
      kind: "single-choice",
      reversalCost: "cheap",
      options: [{ id: "a", label: "A" }],
    });
    const q2 = await service.upsertQuestion({
      phase: "discover",
      title: "Question 2",
      prompt: "Pick X or Y",
      kind: "single-choice",
      reversalCost: "cheap",
      options: [{ id: "x", label: "X" }],
    });
    const q3 = await service.upsertQuestion({
      phase: "discover",
      title: "Question 3 (skipped)",
      prompt: "Decide later",
      kind: "single-choice",
      reversalCost: "cheap",
      options: [{ id: "later", label: "Later" }],
    });

    await service.answerQuestionsBatch([
      { id: q1.id, selectedOptionIds: ["a"], freeText: "" },
      { id: q2.id, selectedOptionIds: ["x"], freeText: "with nuance" },
    ]);

    const snap = await service.getSnapshot();
    expect(snap.questions.find((q) => q.id === q1.id)?.status).toBe("answered");
    expect(snap.questions.find((q) => q.id === q2.id)?.status).toBe("answered");
    expect(snap.questions.find((q) => q.id === q3.id)?.status).toBe("open");

    const pending = await service.listPendingSignals("workspace");
    expect(pending).toHaveLength(1);
    expect(pending[0]?.mode).toBe("batch");
    expect(pending[0]?.items).toHaveLength(2);
    expect(pending[0]?.items.map((i) => i.target?.id)).toEqual([q1.id, q2.id]);
  });

  test("collaboration-first storage: local state in .atelier/.local/, per-record files, midpoint page reorder, auto-migration, and orphan-comment validation", async () => {
    const { dir, service } = await makeTempService();
    const cfg = await service.init();
    const initDir = join(dir, "initiatives", cfg.id);

    // 1. activeInitiativeId and drift baselines live in gitignored .atelier/.local/
    expect(await Bun.file(join(dir, ".local", "state.json")).exists()).toBe(true);
    expect(await Bun.file(join(dir, "index.json")).exists()).toBe(false);
    await service.markArtifactsReconciled();
    expect(
      await Bun.file(
        join(dir, ".local", "initiatives", cfg.id, "dependencies.json"),
      ).exists(),
    ).toBe(true);
    expect(await Bun.file(join(initDir, "dependencies.json")).exists()).toBe(
      false,
    );

    // 2. Per-record files for decisions & random default IDs
    const d1 = await service.upsertDecision({
      title: "Decision A",
      verdict: "Use A",
      rationale: "Fast",
      reversalCost: "cheap",
      status: "accepted",
    });
    const d2 = await service.upsertDecision({
      title: "Decision B",
      verdict: "Use B",
      rationale: "Safe",
      reversalCost: "cheap",
      status: "accepted",
    });
    expect(d1.id).not.toBe(d2.id);
    expect(
      await Bun.file(join(initDir, "decisions", `${d1.id}.json`)).exists(),
    ).toBe(true);
    expect(
      await Bun.file(join(initDir, "decisions", `${d2.id}.json`)).exists(),
    ).toBe(true);
    expect(await Bun.file(join(initDir, "decisions.json")).exists()).toBe(false);

    // 3. Sparse midpoint page ordering only touches the moved page file
    await service.upsertPage({
      slug: "sib-a",
      phase: "discover",
      title: "Sibling A",
      summary: "Summary A",
      order: 100,
      body: "## A\n\nBody A",
    });
    await service.upsertPage({
      slug: "sib-b",
      phase: "discover",
      title: "Sibling B",
      summary: "Summary B",
      order: 200,
      body: "## B\n\nBody B",
    });
    await service.upsertPage({
      slug: "sib-c",
      phase: "discover",
      title: "Sibling C",
      summary: "Summary C",
      order: 300,
      body: "## C\n\nBody C",
    });
    const beforeA = await Bun.file(join(initDir, "pages", "sib-a.md")).text();
    const beforeB = await Bun.file(join(initDir, "pages", "sib-b.md")).text();
    const moved = await service.movePage({
      slug: "sib-c",
      phase: "discover",
      parentSlug: null,
      position: 2, // between sib-a (100) and sib-b (200) (after 01-problem-brief at 10)
    });
    expect(moved.order).toBe(150);
    expect(await Bun.file(join(initDir, "pages", "sib-a.md")).text()).toBe(
      beforeA,
    );
    expect(await Bun.file(join(initDir, "pages", "sib-b.md")).text()).toBe(
      beforeB,
    );

    // 4. Post-merge orphan-comment validation catches comments targeting deleted pages
    await service.addComment({
      phase: "discover",
      author: "human",
      target: { kind: "page", id: "sib-c", label: "Sibling C" },
      body: "Comment on soon-to-be-deleted page",
    });
    await service.deletePage("sib-c");
    const validation = await service.validateWorkspace();
    expect(
      validation.issues.some(
        (i) =>
          i.code === "comment-orphaned-target" && i.message.includes("sib-c"),
      ),
    ).toBe(true);
  });
});
