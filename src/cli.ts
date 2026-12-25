#!/usr/bin/env bun
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { AtelierService } from "./application/atelier-service.ts";
import { scanCodebaseExplorer } from "./infrastructure/codebase/filesystem-codebase-scanner.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { MermaidDiagramValidator } from "./infrastructure/validation/mermaid-diagram-validator.ts";
import { startAtelierServer } from "./infrastructure/web/server.ts";
import type {
  BuildReport,
  Diagram,
  DiscoverySource,
  DocumentTemplate,
  ExecutablePlan,
  PageDocument,
  PhaseId,
  Question,
  SignalTarget,
} from "./model/index.ts";

function resolveWorkspaceDir(flag?: string): string {
  return resolve(flag ?? process.env.ATELIER_WORKSPACE ?? ".atelier");
}

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

async function printEmbeddedSkill(): Promise<void> {
  const skillFile = Bun.file(join(PACKAGE_ROOT, "SKILL.md"));
  if (!(await skillFile.exists())) {
    throw new Error("Embedded SKILL.md not found in Atelier installation.");
  }
  const content = await skillFile.text();
  process.stdout.write(content.endsWith("\n") ? content : `${content}\n`);
}

async function printVersion(): Promise<void> {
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

async function main(): Promise<void> {
  const [command, ...rest] = Bun.argv.slice(2);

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
    },
  });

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
            if (once) {
              const rearmCommand = buildRearmListenerCommand(
                values.workspace,
                target,
              );
              const reminder = `This --once listener has now EXITED. After processing signal ${claimed.id} and running \`ack\`, IMMEDIATELY re-arm the background listener before ending your turn: ${rearmCommand}`;
              console.log(
                JSON.stringify({
                  ...claimed,
                  nextStep: {
                    listenerArmed: false,
                    rearmCommand,
                    reminder,
                  },
                }),
              );
              console.error(
                `\n[ATELIER LISTENER EXITED (--once)] Signal ${claimed.id} claimed.\n` +
                  `MANDATORY NEXT STEPS before ending your turn:\n` +
                  `  1. Handle the signal and run: atelier ack ${claimed.id} --summary "..."\n` +
                  `  2. IMMEDIATELY re-arm the background listener (timeout: 0):\n` +
                  `     ${rearmCommand}\n`,
              );
              return;
            }
            console.log(JSON.stringify(claimed));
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
      const reminder = `Signal ${completed.id} is complete. If an Atelier session is still active, re-arm the background listener NOW before ending your turn: ${rearmCommand}`;
      console.log(
        JSON.stringify(
          {
            ...completed,
            nextStep: {
              rearmCommand,
              reminder,
            },
          },
          null,
          2,
        ),
      );
      console.error(
        `\n[ATELIER RE-ARM REMINDER] Signal ${completed.id} acknowledged.\n` +
          `Re-arm the background listener NOW (timeout: 0) before ending your turn:\n` +
          `  ${rearmCommand}\n`,
      );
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

    case "export-static": {
      if (!values.out) throw new Error("Required: --out <dir>");
      const { copyFile, mkdir } = await import("node:fs/promises");
      const { dirname, join, resolve } = await import("node:path");
      const { fileURLToPath } = await import("node:url");
      const { buildClient } = await import("../scripts/build-client.ts");

      const outDir = resolve(values.out);
      const assetsDir = join(outDir, "assets");
      const snapshotsDir = join(outDir, "snapshots");
      await mkdir(assetsDir, { recursive: true });
      await mkdir(snapshotsDir, { recursive: true });

      await buildClient({ workspaceDir });
      const skillRoot = dirname(dirname(fileURLToPath(import.meta.url)));
      await copyFile(join(skillRoot, ".tmp/client.js"), join(assetsDir, "client.js"));
      await copyFile(join(skillRoot, ".tmp/styles.css"), join(assetsDir, "styles.css"));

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
        await Bun.write(
          join(snapshotsDir, `${item.id}.json`),
          JSON.stringify({ ...snap, selfDev: false }),
        );
        await Bun.write(
          join(snapshotsDir, `${item.id}.validation.json`),
          JSON.stringify(validation),
        );
      }
      if (initiatives.length > 0) {
        await service.switchInitiative(originalActiveId);
      }

      const staticHtml = `<!doctype html>
<html lang="en" data-readonly="true">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>Atelier (Read-Only)</title>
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
    <link rel="stylesheet" href="./assets/styles.css" />
  </head>
  <body class="at-page antialiased" data-self-dev="false" data-readonly="true">
    <div id="root"></div>
    <script type="module" src="./assets/client.js"></script>
  </body>
</html>`;
      await Bun.write(join(outDir, "index.html"), staticHtml);
      await Bun.write(join(outDir, "404.html"), staticHtml);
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
        ...(values.status ? { status: values.status as PageDocument["status"] } : {}),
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

    case "save-plan": {
      if (!values.json) throw new Error("Required: --json <path-or-json>");
      const data = (await readJsonArg(values.json)) as Omit<ExecutablePlan, "updatedAt">;
      const plan = await service.savePlan(data);
      console.log(JSON.stringify(plan, null, 2));
      break;
    }

    case "get-plan": {
      const snap = await service.getSnapshot();
      console.log(JSON.stringify(snap.plan, null, 2));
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
      console.log(JSON.stringify(plan, null, 2));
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
      console.log(JSON.stringify(report, null, 2));
      break;
    }

    case "drift": {
      const drift = await service.getDriftReport();
      console.log(JSON.stringify(drift, null, 2));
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
      console.log(JSON.stringify(drift, null, 2));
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
      console.log(JSON.stringify(report, null, 2));
      break;
    }

    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
