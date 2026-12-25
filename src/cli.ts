#!/usr/bin/env bun
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { AtelierService } from "./application/atelier-service.ts";
import { getEmbeddedAssets } from "./embedded-assets.ts";
import { scanCodebaseExplorer } from "./infrastructure/codebase/filesystem-codebase-scanner.ts";
import { scanDocsExplorer } from "./infrastructure/docs/filesystem-docs-scanner.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { buildStandaloneExtensions } from "./infrastructure/extensions/standalone-extension-builder.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { MermaidDiagramValidator } from "./infrastructure/validation/mermaid-diagram-validator.ts";
import { startAtelierServer } from "./infrastructure/web/server.ts";
import {
  AtelierSearchIndex,
  type BuildReport,
  buildSearchRecords,
  type Diagram,
  type DiscoverySource,
  type DocumentTemplate,
  type ExecutablePlan,
  type PageDocument,
  type PhaseId,
  type Question,
  type SearchRecordKind,
  type SearchScopeFilter,
  type SignalTarget,
} from "./model/index.ts";

function resolveWorkspaceDir(flag?: string): string {
  return resolve(flag ?? process.env.ATELIER_WORKSPACE ?? ".atelier");
}

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

async function printEmbeddedSkill(): Promise<void> {
  const embedded = getEmbeddedAssets();
  if (embedded) {
    const content = embedded.skillMd;
    process.stdout.write(content.endsWith("\n") ? content : `${content}\n`);
    return;
  }
  const skillFile = Bun.file(join(PACKAGE_ROOT, "SKILL.md"));
  if (!(await skillFile.exists())) {
    throw new Error("Embedded SKILL.md not found in Atelier installation.");
  }
  const content = await skillFile.text();
  process.stdout.write(content.endsWith("\n") ? content : `${content}\n`);
}

async function printVersion(): Promise<void> {
  const embedded = getEmbeddedAssets();
  if (embedded) {
    console.log(`${embedded.name} ${embedded.version}`);
    return;
  }
  const pkg = (await Bun.file(join(PACKAGE_ROOT, "package.json")).json()) as {
    name?: string;
    version?: string;
  };
  console.log(`${pkg.name ?? "software-atelier"} ${pkg.version ?? "0.0.0"}`);
}

function buildRearmListenerCommand(
  workspaceFlag: string | undefined,
  target?: SignalTarget,
): string {
  const wsArg = workspaceFlag ?? process.env.ATELIER_WORKSPACE ?? ".atelier";
  const targetPart = target ? ` --target ${target}` : "";
  return `atelier listen --workspace ${wsArg}${targetPart} --once &`;
}

async function readJsonArg(value: string): Promise<unknown> {
  const trimmed = value.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const file = Bun.file(value);
  if (await file.exists()) {
    return file.json();
  }
  return JSON.parse(value);
}

export async function runCli(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;

  if (command === "--skill") {
    await printEmbeddedSkill();
    return;
  }

  if (command === "--version" || command === "-V") {
    await printVersion();
    return;
  }

  if (!command || command === "--help" || command === "-h") {
    console.log(`atelier — interactive human-agent software workspace & signaling CLI

Usage: atelier <command> [options]

Commands:
  serve [--workspace <dir>] [--port <n>] [--self-dev]
  listen [--workspace <dir>] [--target workspace|self-dev] [--once]
  ack <signal-id> --summary <text> [--workspace <dir>]
  init [--title <t>] [--goal <g>] [--playbook <id>] [--workspace <dir>]
  update-config [--title <t>] [--goal <g>] [--phases discover,discuss,model,plan] [--workspace <dir>]
  list-playbooks [--workspace <dir>]
  list-initiatives [--workspace <dir>]
  new-initiative --title <t> [--goal <g>] [--playbook <id>] [--workspace <dir>]
  use-initiative --id <initiative-id> [--workspace <dir>]
  snapshot [--workspace <dir>]
  add-source --title <t> [--kind note|link|upload|agent-fetch|hypothesis] [--url <u>] --body <b> [--workspace <dir>]
  upsert-page --slug <s> --phase <p> --title <t> [--type <docType>] [--status seed|draft|review|approved|stale] [--order <n>] [--parent <slug>] [--depends-on a,b] --summary <s> --body <b>
  delete-page --slug <s> [--workspace <dir>]
  list-templates [--workspace <dir>]
  upsert-template --json <path-or-json> [--workspace <dir>]
  delete-template --id <template-id> [--workspace <dir>]
  scaffold-docs [--phase <p>] [--workspace <dir>]
  upsert-decision --title <t> --verdict <v> --rationale <r> --reversal-cost cheap|hard [--id <id>] [--depends-on a,b]
  upsert-glossary [--id <id>] --area <a> --term <t> --definition <d>
  delete-glossary --id <id> [--workspace <dir>]
  upsert-diagram --json <path-or-json>
  upsert-question --json <path-or-json>
  answer-question <id> [--option <id>] [--summary <text>]
  save-plan --json <path-or-json>
  get-plan [--workspace <dir>]
  complete-step <step-id> [--status pending|in-progress|on-hold|done|blocked] [--summary <note>] [--workspace <dir>]
  archive-done-steps [--workspace <dir>]
  clear-plan-archive [--workspace <dir>]
  submit-report --json <path-or-json> [--keep-done]
  drift [--workspace <dir>]
  reconcile [--id id1,id2] [--workspace <dir>]
  validate [--strict] [--format json] [--workspace <dir>]
  migrate [--apply] [--emit-signal] [--format json] [--workspace <dir>]
  check-layout [--workspace <dir>]
  search <query> [--workspace <dir>] [--scope all|docs|workspace] [--path <prefix>] [--doc <path>] [--tag <tag>] [--initiative <id>] [--all-initiatives] [--phase <phase>] [--page <slug>] [--tree <slug>] [--kind <csv>] [--limit <n>] [--format json|text]
  export-static [--workspace <dir>] --out <dir>

Options:
  --skill             Print the embedded agent skill instructions and exit
  --version, -V       Print version and exit
  --help, -h          Show this help

Env:
  ATELIER_WORKSPACE   Overrides default workspace directory (.atelier)

Are you an AI? Use this ONLY IF your task asks you to work with Software Atelier:
  SKIP if Atelier's skill instructions are already in your context.
  Otherwise run: atelier --skill
`);
    return;
  }

  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      workspace: { type: "string", short: "w" },
      port: { type: "string", short: "p" },
      "self-dev": { type: "boolean", default: false },
      strict: { type: "boolean", default: false },
      "keep-done": { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
      "emit-signal": { type: "boolean", default: false },
      option: { type: "string" },
      format: { type: "string" },
      target: { type: "string" },
      once: { type: "boolean", default: false },
      summary: { type: "string" },
      title: { type: "string" },
      goal: { type: "string" },
      playbook: { type: "string" },
      phases: { type: "string" },
      kind: { type: "string" },
      url: { type: "string" },
      slug: { type: "string" },
      phase: { type: "string" },
      type: { type: "string" },
      status: { type: "string" },
      order: { type: "string" },
      parent: { type: "string" },
      body: { type: "string" },
      id: { type: "string" },
      verdict: { type: "string" },
      rationale: { type: "string" },
      "reversal-cost": { type: "string" },
      "depends-on": { type: "string" },
      area: { type: "string" },
      term: { type: "string" },
      definition: { type: "string" },
      json: { type: "string" },
      out: { type: "string" },
      scope: { type: "string" },
      path: { type: "string" },
      doc: { type: "string" },
      tag: { type: "string" },
      initiative: { type: "string" },
      "all-initiatives": { type: "boolean", default: false },
      page: { type: "string" },
      tree: { type: "string" },
      limit: { type: "string" },
      verbose: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      for: { type: "string" },
      section: { type: "string" },
      find: { type: "string" },
      replace: { type: "string" },
      append: { type: "string" },
      "no-guidance": { type: "boolean", default: false },
      "headings-only": { type: "boolean", default: false },
      "summary-only": { type: "boolean", default: false },
      cost: { type: "string" },
    },
  });
  const verbose = Boolean(values.verbose);

  const workspaceDir = resolveWorkspaceDir(values.workspace);
  const repo = new FilesystemWorkspaceRepository(workspaceDir);
  const events = new InMemoryEventBus();
  const diagramValidator = new MermaidDiagramValidator();
  const service = new AtelierService(repo, events, diagramValidator);

  switch (command) {
    case "serve": {
      const port = Number(values.port ?? 4173);
      const selfDev = Boolean(values["self-dev"]);
      const { server } = await startAtelierServer({
        service,
        events,
        workspaceDir,
        port,
        selfDev,
      });
      console.log(
        `Atelier running at http://localhost:${server.port} (workspace: ${workspaceDir}${selfDev ? ", self-dev HMR enabled" : ""})`,
      );
      break;
    }

    case "listen": {
      const target = values.target as SignalTarget | undefined;
      const once = Boolean(values.once);
      const seen = new Set<string>();

      for (;;) {
        const pending = await service.listPendingSignals(target);
        for (const sig of pending) {
          if (!seen.has(sig.id)) {
            seen.add(sig.id);
            // Claim the signal as acknowledged ("agent working") immediately on pickup
            // so the UI transitions from Waiting for Agent -> Agent Working and duplicate
            // listeners never re-claim the same signal.
            const claimed = await service.acknowledgeSignal(sig.id);
            const warmPayload = await service.buildWarmSignalPayload(claimed);
            if (once) {
              const rearmCommand = buildRearmListenerCommand(
                values.workspace,
                target,
              );
              console.log(
                JSON.stringify({
                  ...warmPayload,
                  nextStep: {
                    ack: `atelier ack ${claimed.id} --summary "..."`,
                    rearm: rearmCommand,
                  },
                }),
              );
              return;
            }
            console.log(JSON.stringify(warmPayload));
          }
        }
        await Bun.sleep(500);
      }
    }

    case "ack": {
      const id = positionals[0];
      if (!id || !values.summary) {
        throw new Error("Usage: atelier ack <signal-id> --summary <text>");
      }
      const completed = await service.completeSignal(id, values.summary);
      const rearmCommand = buildRearmListenerCommand(values.workspace);
      if (verbose) {
        console.log(JSON.stringify({ ...completed, nextStep: { rearm: rearmCommand } }, null, 2));
      } else {
        console.log(
          JSON.stringify({
            ok: true,
            id: completed.id,
            status: completed.status,
            rearm: rearmCommand,
          }),
        );
      }
      break;
    }

    case "init": {
      const config = await service.init(values.title, values.goal, values.playbook);
      console.log(JSON.stringify(config, null, 2));
      break;
    }

    case "update-config": {
      const config = await service.updateConfig({
        ...(values.title ? { title: values.title } : {}),
        ...(values.goal ? { goal: values.goal } : {}),
        ...(values.phases
          ? {
              enabledPhases: values.phases
                .split(",")
                .map((p) => p.trim())
                .filter(Boolean) as PhaseId[],
            }
          : {}),
      });
      console.log(JSON.stringify(config, null, 2));
      break;
    }

    case "add-source": {
      if (!values.title) throw new Error("Required: --title <title>");
      const src = await service.addSource({
        title: values.title,
        kind: (values.kind as DiscoverySource["kind"] | undefined) ?? "note",
        content: values.body ?? "",
        ...(values.url ? { url: values.url } : {}),
      });
      console.log(JSON.stringify(src, null, 2));
      break;
    }

    case "list-playbooks": {
      const playbooks = await service.listPlaybooks();
      console.log(JSON.stringify({ playbooks }, null, 2));
      break;
    }

    case "list-initiatives": {
      const initiatives = await service.listInitiatives();
      console.log(JSON.stringify({ initiatives }, null, 2));
      break;
    }

    case "new-initiative": {
      if (!values.title) throw new Error("Required: --title <title>");
      const created = await service.createInitiative({
        title: values.title,
        ...(values.goal ? { goal: values.goal } : {}),
        ...(values.playbook ? { playbookId: values.playbook } : {}),
      });
      console.log(JSON.stringify(created, null, 2));
      break;
    }

    case "use-initiative": {
      if (!values.id) throw new Error("Required: --id <initiative-id>");
      const switched = await service.switchInitiative(values.id);
      console.log(JSON.stringify(switched, null, 2));
      break;
    }

    case "snapshot": {
      const snap = await service.getSnapshot();
      console.log(JSON.stringify(snap, null, 2));
      break;
    }

    case "search": {
      const query = positionals.join(" ").trim();
      if (!query) throw new Error("Required: atelier search <query>");

      const scope = (values.scope ?? "all") as "all" | "docs" | "workspace";
      const docsReport =
        scope === "workspace" ? null : scanDocsExplorer(workspaceDir);

      const snapshots = [];
      if (scope !== "docs") {
        if (values["all-initiatives"]) {
          const initialSnap = await service.getSnapshot();
          const originalActiveId = initialSnap.activeInitiativeId;
          const initiatives = await service.listInitiatives();
          for (const item of initiatives) {
            await service.switchInitiative(item.id);
            const itemService = new AtelierService(
              new FilesystemWorkspaceRepository(workspaceDir),
              events,
              diagramValidator,
            );
            snapshots.push(await itemService.getSnapshot());
          }
          if (initiatives.length > 0) {
            await service.switchInitiative(originalActiveId);
          }
        } else {
          snapshots.push(await service.getSnapshot());
        }
      }

      const records = buildSearchRecords({ docs: docsReport, snapshots });
      const index = new AtelierSearchIndex(records);
      const kinds = values.kind
        ? (values.kind
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean) as SearchRecordKind[])
        : undefined;
      const filter: SearchScopeFilter = {
        scope,
        ...(values.path ? { docPathPrefix: values.path } : {}),
        ...(values.doc ? { docPath: values.doc } : {}),
        ...(values.tag ? { tag: values.tag } : {}),
        ...(values.initiative ? { initiativeId: values.initiative } : {}),
        ...(values.phase ? { phase: values.phase as PhaseId } : {}),
        ...(values.page ? { pageSlug: values.page } : {}),
        ...(values.tree ? { treeSlug: values.tree } : {}),
        ...(kinds && kinds.length > 0 ? { kinds } : {}),
      };
      const limit = values.limit ? Math.max(1, Number(values.limit)) : 20;
      const hits = index.search(query, filter, limit);

      if (values.format === "text") {
        if (hits.length === 0) {
          console.log(`No matches for "${query}".`);
        } else {
          for (const hit of hits) {
            const loc = hit.headingId
              ? `${hit.path}#${hit.headingId}`
              : hit.path;
            const sec = hit.sectionTitle ? ` > ${hit.sectionTitle}` : "";
            console.log(`[${hit.kind}] ${hit.title}${sec} (${loc})`);
            if (hit.snippet) console.log(`  ${hit.snippet}`);
          }
        }
      } else {
        console.log(
          JSON.stringify(
            { query, count: hits.length, filter, hits },
            null,
            2,
          ),
        );
      }
      break;
    }

    case "export-static": {
      if (!values.out) throw new Error("Required: --out <dir>");
      const { copyFile, mkdir, mkdtemp, rm } = await import("node:fs/promises");
      const { tmpdir } = await import("node:os");
      const { join, resolve } = await import("node:path");
      const { buildClient } = await import("../scripts/build-client.ts");

      const outDir = resolve(values.out);
      const assetsDir = join(outDir, "assets");
      const snapshotsDir = join(outDir, "snapshots");
      await mkdir(assetsDir, { recursive: true });
      await mkdir(snapshotsDir, { recursive: true });

      const embedded = getEmbeddedAssets();
      let hasStandaloneExtensions = false;
      if (embedded) {
        await Bun.write(join(assetsDir, "client.js"), embedded.clientJs);
        await Bun.write(join(assetsDir, "styles.css"), embedded.stylesCss);
        const extBundle = await buildStandaloneExtensions({
          workspaceDir,
          tailwindThemeCss: embedded.tailwindThemeCss,
          tailwindUtilitiesCss: embedded.tailwindUtilitiesCss,
          production: true,
        });
        if (extBundle) {
          hasStandaloneExtensions = true;
          await Bun.write(join(assetsDir, "extensions.js"), extBundle.js);
          await Bun.write(join(assetsDir, "extensions.css"), extBundle.css);
        }
      } else {
        const buildTmpDir = await mkdtemp(join(tmpdir(), "atelier-static-"));
        try {
          await buildClient({
            workspaceDir,
            outDir: buildTmpDir,
            production: true,
          });
          await copyFile(
            join(buildTmpDir, "client.js"),
            join(assetsDir, "client.js"),
          );
          await copyFile(
            join(buildTmpDir, "styles.css"),
            join(assetsDir, "styles.css"),
          );
        } finally {
          await rm(buildTmpDir, { recursive: true, force: true });
        }
      }

      const initialSnap = await service.getSnapshot();
      const originalActiveId = initialSnap.activeInitiativeId;
      const initiatives = await service.listInitiatives();
      for (const item of initiatives) {
        await service.switchInitiative(item.id);
        const itemService = new AtelierService(
          new FilesystemWorkspaceRepository(workspaceDir),
          events,
          diagramValidator,
        );
        const snap = await itemService.getSnapshot();
        const validation = await itemService.validateWorkspace();
        const codebaseReport = scanCodebaseExplorer(workspaceDir, {
          activeInitiativeId: item.id,
        });
        await Bun.write(
          join(snapshotsDir, `${item.id}.json`),
          JSON.stringify({ ...snap, selfDev: false }),
        );
        await Bun.write(
          join(snapshotsDir, `${item.id}.validation.json`),
          JSON.stringify(validation),
        );
        await Bun.write(
          join(snapshotsDir, `${item.id}.codebase-explorer.json`),
          JSON.stringify(codebaseReport),
        );
      }
      if (initiatives.length > 0) {
        await service.switchInitiative(originalActiveId);
      }

      const docsReport = scanDocsExplorer(workspaceDir);
      await Bun.write(
        join(snapshotsDir, "docs-explorer.json"),
        JSON.stringify(docsReport),
      );

      const pageTitle = initialSnap.config.title
        ? `${initialSnap.config.title} — Software Atelier`
        : "Software Atelier (Read-Only)";
      const staticHtml = `<!doctype html>
<html lang="en" data-readonly="true">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>${pageTitle.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</title>
    <script>
      window.__ATELIER_STATIC__ = ${JSON.stringify({ defaultInitiativeId: originalActiveId })};
      (() => {
        try {
          const stored = window.localStorage.getItem("atelier-theme");
          const scheme = stored === "light" || stored === "dark" ? stored : null;
          const meta = document.querySelector('meta[name="color-scheme"]');
          if (meta) meta.setAttribute("content", scheme ?? "light dark");
          if (scheme) document.documentElement.dataset.theme = scheme;
          else delete document.documentElement.dataset.theme;
        } catch {}
      })();
    </script>
    <link rel="stylesheet" href="./assets/styles.css" />${hasStandaloneExtensions ? '\n    <link rel="stylesheet" href="./assets/extensions.css" />' : ""}
  </head>
  <body class="at-page antialiased" data-self-dev="false" data-readonly="true"${hasStandaloneExtensions ? ' data-extensions-url="./assets/extensions.js"' : ""}>
    <div id="root"></div>
    <script type="module" src="./assets/client.js"></script>
  </body>
</html>`;
      await Bun.write(join(outDir, "index.html"), staticHtml);
      await Bun.write(join(outDir, "404.html"), staticHtml);
      await Bun.write(join(outDir, ".nojekyll"), "");
      if (embedded) {
        await Bun.write(
          join(outDir, "THIRD_PARTY_LICENSES.md"),
          embedded.thirdPartyLicensesMd,
        );
      } else {
        const noticeFile = Bun.file(
          join(PACKAGE_ROOT, "THIRD_PARTY_LICENSES.md"),
        );
        if (await noticeFile.exists()) {
          await copyFile(
            join(PACKAGE_ROOT, "THIRD_PARTY_LICENSES.md"),
            join(outDir, "THIRD_PARTY_LICENSES.md"),
          );
        }
      }
      console.log(
        `Exported read-only Atelier (${initiatives.length} initiative(s)) to ${outDir}`,
      );
      break;
    }

    case "upsert-page": {
      if (!values.slug || !values.phase || !values.title) {
        throw new Error("Required: --slug, --phase, --title");
      }
      const page = await service.upsertPage({
        slug: values.slug,
        phase: values.phase as PhaseId,
        ...(values.type ? { docType: values.type as PageDocument["docType"] } : {}),
        ...(values.order !== undefined ? { order: Number(values.order) } : {}),
        ...(values.parent !== undefined ? { parentSlug: values.parent || null } : {}),
        ...(values["depends-on"]
          ? {
              dependsOn: values["depends-on"]
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : {}),
        title: values.title,
        summary: values.summary ?? "",
        body: values.body ?? "",
      });
      console.log(JSON.stringify(page, null, 2));
      break;
    }

    case "delete-page": {
      if (!values.slug) throw new Error("Required: --slug <slug>");
      await service.deletePage(values.slug);
      console.log(JSON.stringify({ ok: true, slug: values.slug }));
      break;
    }

    case "list-templates": {
      const templates = await service.listTemplates();
      console.log(JSON.stringify({ templates }, null, 2));
      break;
    }

    case "upsert-template": {
      if (!values.json) throw new Error("Required: --json <path-or-json>");
      const tpl = (await readJsonArg(values.json)) as Omit<DocumentTemplate, "source">;
      const saved = await service.upsertTemplate(tpl);
      console.log(JSON.stringify(saved, null, 2));
      break;
    }

    case "delete-template": {
      if (!values.id) throw new Error("Required: --id <template-id>");
      await service.deleteTemplate(values.id);
      console.log(JSON.stringify({ ok: true, id: values.id }));
      break;
    }

    case "scaffold-docs": {
      const created = await service.scaffoldMissingTemplates(
        values.phase as PhaseId | undefined,
      );
      console.log(JSON.stringify({ created }, null, 2));
      break;
    }

    case "upsert-decision": {
      if (!values.title || !values.verdict) {
        throw new Error("Required: --title, --verdict");
      }
      const decision = await service.upsertDecision({
        ...(values.id ? { id: values.id } : {}),
        title: values.title,
        verdict: values.verdict,
        rationale: values.rationale ?? "",
        reversalCost: (values["reversal-cost"] as "cheap" | "hard" | undefined) ?? "cheap",
        dependsOn: values["depends-on"]
          ? values["depends-on"].split(",").map((s) => s.trim()).filter(Boolean)
          : [],
      });
      console.log(JSON.stringify(decision, null, 2));
      break;
    }

    case "upsert-glossary": {
      if (!values.term || !values.definition) {
        throw new Error("Required: --term, --definition");
      }
      const term = await service.upsertGlossaryTerm({
        ...(values.id ? { id: values.id } : {}),
        area: values.area ?? "core",
        term: values.term,
        definition: values.definition,
      });
      console.log(JSON.stringify(term, null, 2));
      break;
    }

    case "delete-glossary": {
      if (!values.id) {
        throw new Error("Required: --id <term-id>");
      }
      const result = await service.deleteGlossaryTerm(values.id);
      console.log(JSON.stringify(result, null, 2));
      break;
    }

    case "upsert-diagram": {
      if (!values.json) throw new Error("Required: --json <path-or-json>");
      const data = (await readJsonArg(values.json)) as Omit<Diagram, "updatedAt">;
      const diagram = await service.upsertDiagram(data);
      console.log(JSON.stringify(diagram, null, 2));
      break;
    }

    case "upsert-question": {
      if (!values.json) throw new Error("Required: --json <path-or-json>");
      const data = (await readJsonArg(values.json)) as Omit<Question, "status" | "createdAt">;
      const question = await service.upsertQuestion(data);
      console.log(JSON.stringify(question, null, 2));
      break;
    }

    case "answer-question": {
      const id = rest[0];
      if (!id) throw new Error("Usage: atelier answer-question <id> [--option <id>] [--summary <text>]");
      const selectedIds = values.option
        ? values.option.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
      const updated = await service.answerQuestion(
        id,
        selectedIds,
        values.summary ?? "",
        false,
      );
      console.log(JSON.stringify(updated, null, 2));
      break;
    }

    case "save-plan": {
      if (!values.json) throw new Error("Required: --json <path-or-json>");
      const data = (await readJsonArg(values.json)) as Omit<ExecutablePlan, "updatedAt">;
      const plan = await service.savePlan(data);
      if (verbose) {
        console.log(JSON.stringify(plan, null, 2));
      } else {
        console.log(
          JSON.stringify({
            ok: true,
            title: plan.title,
            steps: plan.steps.length,
            updatedAt: plan.updatedAt,
          }),
        );
      }
      break;
    }

    case "outline": {
      const outline = await service.getOutline();
      console.log(JSON.stringify(outline));
      break;
    }

    case "get-page": {
      const slug = positionals[0] ?? values.slug;
      if (!slug) throw new Error("Usage: atelier get-page <slug> [--no-guidance] [--headings-only]");
      const page = await service.getPage(slug);
      if (!page) throw new Error(`Page not found: ${slug}`);
      if (values["headings-only"]) {
        const { extractPageHeadings } = await import("./model/index.ts");
        console.log(
          JSON.stringify({
            slug: page.slug,
            phase: page.phase,
            title: page.title,
            summary: page.summary,
            headings: extractPageHeadings(page.body),
          }),
        );
      } else if (values["no-guidance"]) {
        const { guidance: _g, ...restPage } = page;
        console.log(JSON.stringify(restPage));
      } else {
        console.log(JSON.stringify(page));
      }
      break;
    }

    case "list-pages": {
      const pages = await service.listPages(values.phase as PhaseId | undefined);
      console.log(
        JSON.stringify(
          pages.map((p) => ({
            slug: p.slug,
            phase: p.phase,
            docType: p.docType,
            title: p.title,
            summary: p.summary,
            dependsOn: p.dependsOn ?? [],
          })),
        ),
      );
      break;
    }

    case "list-decisions": {
      const decisions = await service.listDecisions({
        ...(values.cost === "cheap" || values.cost === "hard"
          ? { cost: values.cost }
          : {}),
        ...(values.status === "proposed" || values.status === "accepted"
          ? { status: values.status }
          : {}),
      });
      console.log(
        JSON.stringify(
          decisions.map((d) => ({
            id: d.id,
            title: d.title,
            verdict: d.verdict,
            reversalCost: d.reversalCost,
            status: d.status,
            linkedPhases: d.linkedPhases,
          })),
        ),
      );
      break;
    }

    case "list-questions": {
      const questions = await service.listQuestions({
        ...(values.phase ? { phase: values.phase as PhaseId } : {}),
        ...(values.status === "open" || values.status === "answered"
          ? { status: values.status }
          : {}),
      });
      console.log(
        JSON.stringify(
          questions.map((q) => ({
            id: q.id,
            phase: q.phase,
            title: q.title,
            status: q.status,
            reversalCost: q.reversalCost,
          })),
        ),
      );
      break;
    }

    case "list-iterations": {
      const iterations = await service.listIterations();
      console.log(
        JSON.stringify(
          iterations.map((it) => ({
            id: it.id,
            number: it.number,
            closedAt: it.closedAt,
            summary: it.summary,
            reportStatus: it.reportStatus,
            pageCount:
              it.problems.length +
              it.decisionsAndBets.length +
              it.modelAndDesign.length +
              it.executedPlan.length,
          })),
        ),
      );
      break;
    }

    case "get-iteration": {
      const id = positionals[0] ?? values.id;
      if (!id) throw new Error("Usage: atelier get-iteration <id> [--summary-only]");
      const iter = await service.getIteration(id);
      if (!iter) throw new Error(`Iteration not found: ${id}`);
      if (values["summary-only"]) {
        console.log(
          JSON.stringify({
            id: iter.id,
            number: iter.number,
            closedAt: iter.closedAt,
            summary: iter.summary,
            decisionIds: iter.decisionIds,
            executedStepTitles: iter.executedStepTitles,
            reportStatus: iter.reportStatus,
            reportSummary: iter.reportSummary,
            impactSummary: iter.impactSummary,
          }),
        );
      } else {
        console.log(JSON.stringify(iter));
      }
      break;
    }

    case "context": {
      const target = values.for ?? positionals[0];
      if (!target) throw new Error("Usage: atelier context --for <artifact-id|page-slug>");
      const ctx = await service.getContextFor(target);
      console.log(JSON.stringify(ctx));
      break;
    }

    case "patch-page": {
      const slug = positionals[0] ?? values.slug;
      if (!slug) {
        throw new Error(
          "Usage: atelier patch-page <slug> (--find <old> --replace <new> | --section <heading> [--body <text> | --append <text>] | --json <hunks-array>)",
        );
      }
      let hunks: import("./model/index.ts").MarkdownPatchHunk[];
      if (values.json) {
        const parsed = await readJsonArg(values.json);
        if (!Array.isArray(parsed)) {
          throw new Error("--json for patch-page must be an array of patch hunks.");
        }
        hunks = parsed as import("./model/index.ts").MarkdownPatchHunk[];
      } else if (values.find !== undefined && values.replace !== undefined) {
        hunks = [{ find: values.find, replace: values.replace }];
      } else if (values.section) {
        hunks = [
          {
            section: values.section,
            ...(values.body !== undefined ? { body: values.body } : {}),
            ...(values.append !== undefined ? { append: values.append } : {}),
          },
        ];
      } else {
        throw new Error(
          "Provide --find/--replace, --section with --body/--append, or --json <hunks-array>.",
        );
      }
      const result = await service.patchPage(slug, hunks, {
        ...(values.title ? { title: values.title } : {}),
        ...(values.summary ? { summary: values.summary } : {}),
      });
      if (verbose) {
        console.log(JSON.stringify(result.page, null, 2));
      } else {
        console.log(
          JSON.stringify({
            ok: true,
            slug: result.page.slug,
            hunksApplied: result.hunksApplied,
            updatedAt: result.page.updatedAt,
          }),
        );
      }
      break;
    }

    case "get-plan": {
      const plan = await service.getPlanDirect();
      console.log(JSON.stringify(plan, null, 2));
      break;
    }

    case "complete-step": {
      const stepId = positionals[0] ?? values.id;
      if (!stepId) {
        throw new Error(
          "Usage: atelier complete-step <step-id> [--status pending|in-progress|on-hold|done|blocked] [--summary <note>]",
        );
      }
      const status = (values.status ?? "done") as
        | "pending"
        | "in-progress"
        | "on-hold"
        | "done"
        | "blocked";
      const plan = await service.updatePlanStepStatus(
        stepId,
        status,
        values.summary,
      );
      if (verbose) {
        console.log(JSON.stringify(plan, null, 2));
      } else {
        const remaining = plan.steps.filter((s) => s.status !== "done").length;
        console.log(
          JSON.stringify({
            ok: true,
            stepId,
            status,
            remaining,
            updatedAt: plan.updatedAt,
          }),
        );
      }
      break;
    }

      case "close-iteration": {
        const iteration = await service.closeIteration(values.summary);
        console.log(JSON.stringify(iteration, null, 2));
        break;
      }

      case "archive-done-steps": {
      const result = await service.archiveCompletedPlanSteps();
      console.log(JSON.stringify(result, null, 2));
      break;
    }

    case "clear-plan-archive": {
      const plan = await service.clearArchivedPlanSteps();
      console.log(JSON.stringify(plan, null, 2));
      break;
    }

    case "submit-report": {
      if (!values.json) throw new Error("Required: --json <path-or-json>");
      const data = (await readJsonArg(values.json)) as Omit<BuildReport, "updatedAt">;
      const report = await service.saveReport(data, {
        keepDoneSteps: Boolean(values["keep-done"]),
      });
      if (verbose) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(
          JSON.stringify({
            ok: true,
            status: report.status,
            checks: report.checkResults.length,
            updatedAt: report.updatedAt,
          }),
        );
      }
      break;
    }

    case "drift": {
      const drift = await service.getDriftReport();
      if (values.all || verbose) {
        console.log(JSON.stringify(drift, null, 2));
      } else {
        console.log(
          JSON.stringify({
            driftedCount: drift.driftedCount,
            freshCount: drift.freshCount,
            drifted: drift.nodes
              .filter((n) => n.drifted)
              .map((n) => ({
                id: n.id,
                phase: n.phase,
                label: n.label,
                reasons: n.staleReasons.map((r) => r.upstreamId),
              })),
          }),
        );
      }
      break;
    }

    case "validate": {
      const report = await service.validateWorkspace();
      const strict = Boolean(values.strict);
      const failed =
        report.summary.errorCount > 0 || (strict && report.summary.warningCount > 0);
      if (values.format === "json" || failed) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(
          `Workspace valid: ${report.summary.pageCount} pages, ${report.summary.diagramCount} standalone diagrams, ${report.summary.inlineMermaidCount} inline Mermaid blocks (${report.summary.errorCount} errors, ${report.summary.warningCount} warnings).`,
        );
      }
      if (failed) {
        process.exit(1);
      }
      break;
    }

    case "migrate": {
      const apply = Boolean(values.apply);
      const emitSignal = Boolean(values["emit-signal"]);

      if (apply) {
        const result = await service.applyDeterministicMigrations();
        const signal =
          emitSignal && result.remainingPlan.llmAssisted.length > 0
            ? await service.emitMigrationSignal()
            : null;
        if (values.format === "json") {
          console.log(JSON.stringify({ ...result, emittedSignal: signal }, null, 2));
        } else {
          console.log(
            `Applied ${result.appliedCount} deterministic migration(s). Remaining: ${result.remainingPlan.deterministic.length} deterministic, ${result.remainingPlan.llmAssisted.length} LLM-assisted.`,
          );
          if (result.remainingPlan.llmPrompt) {
            console.log(`\nLLM-assisted migration prompt:\n${result.remainingPlan.llmPrompt}`);
          }
          if (signal) {
            console.log(`\nEmitted workspace migration signal: ${signal.id}`);
          }
        }
        break;
      }

      const plan = await service.planMigration();
      const signal =
        emitSignal && plan.llmAssisted.length > 0
          ? await service.emitMigrationSignal()
          : null;
      if (values.format === "json") {
        console.log(JSON.stringify({ ...plan, emittedSignal: signal }, null, 2));
      } else if (plan.totalCount === 0) {
        console.log("Workspace is up to date (0 migrations needed).");
      } else {
        console.log(
          `Migration plan: ${plan.deterministic.length} deterministic, ${plan.llmAssisted.length} LLM-assisted.`,
        );
        for (const item of plan.deterministic) {
          console.log(`  [auto] ${item.artifactId}: ${item.summary}`);
        }
        for (const item of plan.llmAssisted) {
          console.log(`  [llm]  ${item.artifactId}: ${item.summary}`);
        }
        if (plan.deterministic.length > 0) {
          console.log(`\nRun \`atelier migrate --apply --workspace ${values.workspace ?? ".atelier"}\` to apply deterministic fixes.`);
        }
        if (plan.llmPrompt) {
          console.log(`\nLLM-assisted migration prompt:\n${plan.llmPrompt}`);
        }
        if (signal) {
          console.log(`\nEmitted workspace migration signal: ${signal.id}`);
        }
      }
      break;
    }

    case "check-layout": {
      const snap = await service.getSnapshot().catch(() => null);
      const report = scanCodebaseExplorer(workspaceDir, {
        ...(snap?.activeInitiativeId ? { activeInitiativeId: snap.activeInitiativeId } : {}),
      });
      if (!report.configured) {
        console.error(
          `No codebase-layout.yaml found in ${workspaceDir} (or active initiative folder).`,
        );
        process.exit(1);
      }
      const unaligned = report.layers.filter((l) => !l.aligned);
      if (unaligned.length > 0) {
        console.error(
          JSON.stringify(
            {
              aligned: false,
              root: report.root,
              layers: unaligned.map((l) => ({
                id: l.id,
                gapCount: l.gaps.length,
                gaps: l.gaps,
              })),
            },
            null,
            2,
          ),
        );
        process.exit(1);
      }
      console.log(
        `All ${report.layers.length} layers aligned (0 gaps) in ${report.root}`,
      );
      break;
    }

    case "reconcile": {
      const ids = values.id
        ? values.id
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : positionals.length > 0
          ? positionals
          : undefined;
      const drift = await service.markArtifactsReconciled(ids);
      if (verbose) {
        console.log(JSON.stringify(drift, null, 2));
      } else {
        console.log(
          JSON.stringify({
            ok: true,
            reconciled: ids ?? "all",
            driftedCount: drift.driftedCount,
            freshCount: drift.freshCount,
          }),
        );
      }
      break;
    }

    case "impact-report": {
      const report = await service.getImpactReport();
      console.log(JSON.stringify(report, null, 2));
      break;
    }

    case "save-impact-report": {
      if (!values.json) throw new Error("Required: --json <path-or-json>");
      const data = (await readJsonArg(values.json)) as Parameters<
        typeof service.saveImpactReport
      >[0];
      const report = await service.saveImpactReport(data);
      if (verbose) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(
          JSON.stringify({
            ok: true,
            verdict: report.verdict,
            metCount: report.metCount,
            evaluatedCount: report.evaluatedCount,
            updatedAt: report.updatedAt,
          }),
        );
      }
      break;
    }

    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

if (import.meta.main) {
  runCli(Bun.argv.slice(2)).catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
