import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import {
  mountNamespacedExtensionRoutes,
  type PlaybookServerContext,
} from "./infrastructure/extensions/workspace-extensions.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { createAtelierAppWithExtensions } from "./infrastructure/web/server.ts";
import {
  applyMarkdownPatches,
  type PlaybookBundle,
  selectRelevantCollectionRecords,
} from "./model/index.ts";
import {
  BUILTIN_PLAYBOOK_BUNDLES,
  HYPERAGENTIC_PLAYBOOK_BUNDLE,
} from "./playbooks/index.ts";

async function makeTempService(
  bundles: readonly PlaybookBundle[] = BUILTIN_PLAYBOOK_BUNDLES,
) {
  const dir = await mkdtemp(join(tmpdir(), "atelier-v2-test-"));
  const repo = new FilesystemWorkspaceRepository(dir, bundles);
  const events = new InMemoryEventBus();
  const service = new AtelierService(repo, events, { playbooks: bundles });
  await service.ensureInitialized("Test Initiative", "Verify Core v2");
  return { dir, repo, events, service };
}

async function listTsFilesRecursive(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listTsFilesRecursive(full)));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

describe("Architectural fitness functions (Core vs. Embedded Playbook & Extensions)", () => {
  test("m-core-zero-hyperagentic-refs: Core has 0 imports from src/playbooks/ and 0 Hyperagentic literals, entities, or methodology actions", async () => {
    const coreFiles = [
      ...(await listTsFilesRecursive("src/model")),
      ...(await listTsFilesRecursive("src/application")),
      ...(await listTsFilesRecursive("src/infrastructure/web")),
      ...(await listTsFilesRecursive("src/infrastructure/extensions")),
      "src/cli.ts",
      "src/client.ts",
    ];

    const forbiddenPatterns: readonly {
      readonly name: string;
      readonly re: RegExp;
    }[] = [
      { name: "src/playbooks import", re: /from\s+["'][^"']*playbooks\// },
      { name: "problem-brief literal", re: /["']problem-brief["']/ },
      {
        name: "hypotheses-measures literal",
        re: /["']hypotheses-measures["']/,
      },
      { name: "decision-log literal", re: /["']decision-log["']/ },
      { name: "grilling-tree literal", re: /["']grilling-tree["']/ },
      { name: "GlossaryTerm type", re: /\bGlossaryTerm\b/ },
      { name: "ExecutablePlan type", re: /\bExecutablePlan\b/ },
      { name: "ALL_PHASES constant", re: /\bALL_PHASES\b/ },
      { name: "buildGrillSignal helper", re: /\bbuildGrillSignal\b/ },
      { name: "onGrillPage/onGrillPhase prop", re: /\bonGrill(Page|Phase)\b/ },
      { name: "grill action literal", re: /["']grill["']/ },
      {
        name: "fetchCodebaseExplorer legacy shim",
        re: /\bfetchCodebaseExplorer\b/,
      },
      {
        name: "hardcoded Hyperagentic target kind",
        re: /["'](glossary-term|diagram-node|diagram-edge|diagram-region)["']/,
      },
    ];

    const violations: string[] = [];
    for (const filePath of coreFiles) {
      const content = await Bun.file(filePath).text();
      for (const pat of forbiddenPatterns) {
        if (pat.re.test(content)) {
          violations.push(`${filePath}: matched forbidden ${pat.name}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test("only one folder uses Pi, and nothing else loads it", async () => {
    const folder = "src/infrastructure/agents/pi/";
    const wrong: string[] = [];
    for (const path of await listTsFilesRecursive("src")) {
      if (path.startsWith(folder) || path.endsWith(".test.ts")) continue;
      let text = await Bun.file(path).text();
      // The controller checks MCP servers and holds their logins.
      if (path === "src/infrastructure/agents/controller-command.ts") {
        text = text.replace('await import("./pi/mcp-connections.ts")', "");
      }
      if (
        /(from|import)\s*\(?\s*["'](@earendil-works\/|[^"']*\/pi\/)/.test(text)
      ) {
        wrong.push(path);
      }
    }
    expect(wrong).toEqual([]);
    // What the controller loads from there only needs the types of the agent SDK.
    for (const name of ["mcp-connections", "mcp", "config-value"]) {
      const text = await Bun.file(`${folder}${name}.ts`).text();
      const { imports } = new Bun.Transpiler({ loader: "ts" }).scan(text);
      expect(imports.map((i) => i.path)).not.toContain(
        "@earendil-works/pi-coding-agent",
      );
    }
  });

  test("m-playbook-zero-privilege-parity: Playbooks import only public Core entrypoints and never touch filesystem APIs", async () => {
    const playbookFiles = await listTsFilesRecursive("src/playbooks");
    const forbiddenPatterns: readonly {
      readonly name: string;
      readonly re: RegExp;
    }[] = [
      {
        name: "internal application/infrastructure import",
        re: /from\s+["'][^"']*(?:application|infrastructure)\//,
      },
      {
        name: "direct filesystem import",
        re: /from\s+["'](?:node:)?fs(?:\/promises)?["']/,
      },
      {
        name: "direct Bun filesystem call",
        re: /\bBun\.(?:file|write)\b/,
      },
    ];

    const violations: string[] = [];
    for (const filePath of playbookFiles) {
      const content = await Bun.file(filePath).text();
      for (const pat of forbiddenPatterns) {
        if (pat.re.test(content)) {
          violations.push(`${filePath}: matched forbidden ${pat.name}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test("m-second-playbook-proof: custom 2-phase RFC Playbook works end-to-end with scoped /api/ext/rfc/* route, custom alignment, archive policy, and duplicate-namespace rejection", async () => {
    const rfcSchema = z.object({
      id: z.string().min(1),
      title: z.string().min(1),
      status: z.enum(["draft", "ratified"]),
      updatedAt: z.string().optional(),
    });

    const rfcPlaybookBundle: PlaybookBundle = {
      manifest: {
        id: "rfc-workflow",
        name: "Lightweight RFC Playbook",
        description:
          "2-phase RFC workflow proving open phases and zero Core edits.",
        version: "1.0.0",
        requiredPhases: ["draft", "ratified"],
        phases: [
          {
            id: "draft",
            label: "1. Draft",
            shortLabel: "Draft",
            order: 10,
            defaultEnabled: true,
            frontPage: {
              goal: "Draft the RFC proposal.",
              instructions: "Create an rfc-proposal page.",
              outcomes: ["RFC drafted"],
            },
            completionCriteria: [],
          },
          {
            id: "ratified",
            label: "2. Ratified",
            shortLabel: "Ratified",
            order: 20,
            defaultEnabled: true,
            frontPage: {
              goal: "Ratify and archive the RFC.",
              instructions: "Mark rfc record ratified.",
              outcomes: ["RFC ratified"],
            },
            completionCriteria: [],
          },
        ],
        templates: [
          {
            id: "rfc-proposal",
            label: "RFC Proposal",
            description: "Proposal template",
            defaultPhase: "draft",
            defaultSlug: "rfc-001",
            defaultOrder: 10,
            defaultTitle: "RFC-001",
            defaultSummary: "Initial RFC",
            guidance: "Write clearly.",
            initialBody: "## Proposal\n\nInitial text.",
            autoScaffold: true,
            archivePolicy: "archive-on-close",
            blocks: ["guidance-banner", "markdown-sections"],
            actions: [],
            capabilities: { editableMarkdown: true, sectionComments: true },
            source: "custom",
          },
        ],
        source: "custom",
      },
      collections: [
        {
          id: "rfcs",
          label: "RFC Ledger",
          cardinality: "list",
          phase: "draft",
          archiveRelevance: "referenced-by-pages",
          validate: (d) => rfcSchema.parse(d),
          summarize: (raw) => ({
            title: String(raw.title ?? raw.id),
            searchText: `${String(raw.title ?? "")} ${String(raw.status ?? "")}`,
            phase: "draft",
          }),
        },
      ],
      alignment: {
        phaseFlow: [
          { from: "draft", to: "ratified", reason: "Draft feeds ratification" },
        ],
        settleRules: [
          {
            kind: "collection-field-equals",
            collection: "rfcs",
            field: "status",
            value: "ratified",
          },
        ],
      },
      archive: {
        stageConnectors: { ratified: "ratified by reviewers" },
        snapshotCollections: ["rfcs"],
      },
      registerServerRoutes: (rawCtx) => {
        const ctx = rawCtx as PlaybookServerContext;
        // Verify storage-agnostic context (no workspaceDir)
        expect("workspaceDir" in ctx).toBe(false);
        ctx.router.get("/ping", (c) =>
          c.json({
            ok: true,
            namespace: ctx.namespace,
            basePath: ctx.basePath,
          }),
        );
      },
    };

    const { dir, service, events } = await makeTempService([rfcPlaybookBundle]);
    try {
      // Upsert custom RFC record + page referencing it
      const rec = await service.upsertRecord(
        "rfcs",
        { id: "RFC-42", title: "Adopt Event Sourcing", status: "draft" },
        "RFC-42",
      );
      expect(rec.collection).toBe("rfcs");

      await service.upsertPage({
        slug: "rfc-001",
        phase: "draft",
        docType: "rfc-proposal",
        title: "RFC-001: Event Sourcing",
        summary: "Covers RFC-42",
        body: "See `RFC-42` for ledger status.",
      });
      await service.markArtifactsReconciled();

      // Still aligned (not settled) while RFC-42 status === "draft"
      const before = await service.getSnapshot();
      expect(before.iterationStates["rfc-001"]).toBe("aligned");

      // Ratify RFC-42 -> settles automatically via declarative AlignmentPolicy!
      await service.upsertRecord(
        "rfcs",
        { id: "RFC-42", title: "Adopt Event Sourcing", status: "ratified" },
        "RFC-42",
      );
      await service.markArtifactsReconciled();
      const settled = await service.getSnapshot();
      expect(settled.iterationStates["rfc-001"]).toBe("settled");

      // Search indexes the custom collection
      const searchRes = await service.search("Event Sourcing");
      expect(searchRes.hits.some((h) => h.collection === "rfcs")).toBe(true);

      // Archive iteration snapshots pagesByPhase["draft"] + collections.rfcs
      const archived = await service.closeIteration("RFC #42 archived");
      expect(archived.pagesByPhase.draft?.length).toBe(1);
      expect(archived.collections?.rfcs).toEqual(["RFC-42"]);

      // Namespaced backend route mounted strictly at /api/ext/rfc-workflow/ping
      const { app } = await createAtelierAppWithExtensions({
        service,
        events,
        workspaceDir: dir,
        port: 0,
        selfDev: false,
      });
      const phasePage = await app.request("/phases/draft");
      expect(phasePage.status).toBe(200);
      const policy = phasePage.headers.get("Content-Security-Policy");
      const nonce = policy?.match(/'nonce-([^']+)'/)?.[1];
      expect(nonce).toBeTruthy();
      expect(await phasePage.text()).toContain(`nonce="${nonce}"`);
      expect(
        (await app.request("/phases/draft")).headers.get(
          "Content-Security-Policy",
        ),
      ).not.toBe(policy);
      expect(
        (await app.request("/robots.txt")).headers.get("Content-Type"),
      ).toStartWith("text/plain");
      expect((await app.request("/llms.txt")).status).toBe(404);
      expect((await app.request("/.well-known/ard.json")).status).toBe(404);

      const pingRes = await app.request("/api/ext/rfc-workflow/ping");
      expect(pingRes.status).toBe(200);
      const pingJson = (await pingRes.json()) as {
        ok: boolean;
        namespace: string;
        basePath: string;
      };
      expect(pingJson).toEqual({
        ok: true,
        namespace: "rfc-workflow",
        basePath: "/api/ext/rfc-workflow",
      });

      // Duplicate namespace registration is rejected at boot
      const dupApp = new Hono();
      const used = new Set<string>();
      await mountNamespacedExtensionRoutes({
        app: dupApp,
        namespace: "rfc-workflow",
        registeredNamespaces: used,
        service,
        events,
        register: () => {},
      });
      await expect(
        mountNamespacedExtensionRoutes({
          app: dupApp,
          namespace: "rfc-workflow",
          registeredNamespaces: used,
          service,
          events,
          register: () => {},
        }),
      ).rejects.toThrow(/Duplicate extension\/playbook route namespace/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("m-uniform-record-cli-parity: all Hyperagentic collections work through uniform record primitives, search, drift, and <3 KB outline", async () => {
    const { dir, service } = await makeTempService([
      HYPERAGENTIC_PLAYBOOK_BUNDLE,
    ]);
    try {
      await service.upsertRecord("decisions", {
        id: "dec-1",
        title: "Use Hexagonal Architecture",
        verdict: "Inward-only dependencies",
        rationale: "Keep domain pure",
        reversalCost: "hard",
        status: "accepted",
        approval: { kind: "quote", quote: "Yes, do that" },
      });
      await service.upsertRecord("questions", {
        id: "q-1",
        phase: "discuss",
        title: "Which adapter?",
        prompt: "Pick persistence adapter",
        kind: "single-choice",
        reversalCost: "cheap",
        options: [{ id: "fs", label: "Filesystem" }],
        status: "open",
      });
      await service.upsertRecord("glossary", {
        id: "term-1",
        area: "Core",
        term: "Record Collection",
        definition: "Storage-agnostic typed records",
      });
      await service.upsertRecord("diagrams", {
        id: "diag-1",
        phase: "model",
        title: "Context Diagram",
        description: "System context",
        kind: "mermaid",
        mermaidSource: "flowchart LR\n  A --> B",
      });
      await service.upsertRecord("sources", {
        id: "src-1",
        title: "Audit Notes",
        kind: "note",
        content: "Observed baseline reality",
      });
      await service.upsertRecord("plan", {
        title: "Plan v2",
        intent: "Ship clean Core",
        steps: [
          { id: "s1", title: "Step 1", description: "Build", status: "done" },
        ],
        checks: [
          { id: "c1", label: "Tests", command: "bun test", kind: "acceptance" },
        ],
        measures: [],
        reportInstruction: "Submit report",
      });
      await service.upsertRecord("report", {
        status: "passed",
        summary: "All checks green",
      });

      const outline = await service.getOutline();
      expect(Object.keys(outline.collections).sort()).toEqual([
        "decisions",
        "diagrams",
        "glossary",
        "grillings",
        "plan",
        "questions",
        "report",
        "sources",
      ]);
      expect(Buffer.byteLength(JSON.stringify(outline), "utf8")).toBeLessThan(
        3072,
      );

      const searchHit = await service.search("Hexagonal Architecture");
      expect(searchHit.hits.some((h) => h.collection === "decisions")).toBe(
        true,
      );

      const validation = await service.validateWorkspace();
      expect(validation.valid).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("m-seamless-auto-migration: opening a legacy v1 .atelier workspace auto-upgrades storage and logical 4-bucket iterations with zero data loss", async () => {
    const dir = await mkdtemp(join(tmpdir(), "atelier-v1-fixture-"));
    try {
      const initId = "ws-legacy01";
      const initDir = join(dir, "initiatives", initId);
      await mkdir(join(initDir, "pages"), { recursive: true });
      await mkdir(join(initDir, "decisions"), { recursive: true });
      await mkdir(join(initDir, "iterations"), { recursive: true });
      await mkdir(join(dir, "templates"), { recursive: true });

      await Bun.write(
        join(dir, "index.json"),
        JSON.stringify({ activeInitiativeId: initId }),
      );
      await Bun.write(
        join(initDir, "workspace.json"),
        JSON.stringify({
          id: initId,
          title: "Legacy v1 Project",
          goal: "Test auto migration",
          playbookId: "hyperagentic-software",
          enabledPhases: ["discover", "discuss", "model", "plan", "report"],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
      );
      await Bun.write(
        join(initDir, "pages", "01-brief.md"),
        `---\nslug: 01-brief\ntype: problem-brief\nphase: discover\norder: 10\ntitle: Legacy Brief\nsummary: Legacy summary\nupdatedAt: 2026-01-01T00:00:00.000Z\n---\n\nMentions DEC-LEGACY-1.\n`,
      );
      await Bun.write(
        join(initDir, "decisions", "DEC-LEGACY-1.json"),
        JSON.stringify({
          id: "DEC-LEGACY-1",
          title: "Legacy Decision",
          verdict: "Keep lossless data",
          rationale: "Migration safety",
          reversalCost: "hard",
          status: "accepted",
          dependsOn: [],
          linkedPhases: ["discuss"],
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
      );
      await Bun.write(
        join(initDir, "decisions", "DEC-UNRELATED.json"),
        JSON.stringify({
          id: "DEC-UNRELATED",
          title: "Unrelated Decision",
          verdict: "Other thing",
          rationale: "Unrelated",
          reversalCost: "cheap",
          status: "accepted",
          dependsOn: [],
          linkedPhases: ["discuss"],
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
      );
      await Bun.write(
        join(initDir, "iterations", "iter-v1.json"),
        JSON.stringify({
          id: "iter-v1",
          number: 1,
          closedAt: "2026-01-02T00:00:00.000Z",
          summary: "Legacy Iteration #1",
          problems: [
            {
              slug: "01-old-problem",
              phase: "discover",
              title: "Old Problem",
              summary: "Mentions DEC-LEGACY-1",
              body: "Grounded in DEC-LEGACY-1.",
            },
          ],
          decisionsAndBets: [],
          modelAndDesign: [],
          executedPlan: [],
          decisionIds: ["DEC-LEGACY-1", "DEC-UNRELATED"],
          executedStepTitles: ["Step A"],
        }),
      );
      await Bun.write(
        join(dir, "templates", "custom-spike.yaml"),
        `id: custom-spike\nlabel: Spike\ndescription: Custom spike\ndefaultPhase: discover\ndefaultSlug: spike\ndefaultOrder: 90\ndefaultTitle: Spike\ndefaultSummary: Spike\nguidance: ""\ninitialBody: "## Spike"\nautoScaffold: false\nblocks: [markdown-sections]\nactions: []\ncapabilities:\n  editableMarkdown: true\n  sectionComments: true\n`,
      );

      // Opening the workspace triggers adapter physical upgrade + Playbook logical migration automatically!
      const repo = new FilesystemWorkspaceRepository(dir, [
        HYPERAGENTIC_PLAYBOOK_BUNDLE,
      ]);
      const events = new InMemoryEventBus();
      const service = new AtelierService(repo, events, {
        playbooks: [HYPERAGENTIC_PLAYBOOK_BUNDLE],
      });
      const snap = await service.getSnapshot();

      expect(snap.config.playbookVersion).toBe("2.0.0");
      expect(snap.config.enabledPhases).not.toContain("report");
      expect(snap.records.decisions?.length).toBe(2);
      expect(snap.templates.some((t) => t.id === "custom-spike")).toBe(true);

      // Legacy 4-bucket iteration upgraded to generic pagesByPhase + relevant decisions only
      expect(snap.iterations.length).toBe(1);
      const migratedIter = snap.iterations[0];
      expect(migratedIter?.pagesByPhase.discover?.length).toBe(1);
      expect(migratedIter?.collections?.decisions).toEqual(["DEC-LEGACY-1"]);

      const validation = await service.validateWorkspace();
      expect(validation.valid).toBe(true);
      // The unrelated decision was never part of a page or a closed iteration.
      expect(validation.issues.map((i) => i.artifactId)).toEqual([
        "record:decisions:DEC-UNRELATED",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("Core primitives: markdown patching and collection relevance", () => {
  test("patchMarkdown applies exact find/replace and heading section replacements atomically", () => {
    const src = "## Alpha\n\nOld text\n\n## Beta\n\nKeep me\n";
    const res = applyMarkdownPatches(src, [
      { find: "Old text", replace: "New text" },
      { section: "Beta", append: "Added line" },
    ]);
    expect(res.hunksApplied).toBe(2);
    expect(res.body).toContain("New text");
    expect(res.body).toContain("Keep me");
    expect(res.body).toContain("Added line");
  });

  test("selectRelevantCollectionRecords filters strictly by token boundary or dependsOn", () => {
    const records = [
      {
        id: "DEC-1",
        collection: "decisions",
        data: { id: "DEC-1", title: "One" },
        updatedAt: "",
      },
      {
        id: "DEC-10",
        collection: "decisions",
        data: { id: "DEC-10", title: "Ten" },
        updatedAt: "",
      },
    ];
    const matched = selectRelevantCollectionRecords(records, [
      {
        slug: "p1",
        title: "Problem",
        summary: "Mentions DEC-10 only",
        body: "See DEC-10.",
      },
    ]);
    expect(matched.map((r) => r.id)).toEqual(["DEC-10"]);
  });
});
