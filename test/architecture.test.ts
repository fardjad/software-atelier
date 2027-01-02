import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { posix } from "node:path";
import { z } from "zod";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { PlaybookServerContext } from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import {
  applyMarkdownPatches,
  type PlaybookBundle,
  selectRelevantCollectionRecords,
} from "../src/model/index.ts";
import {
  EMBEDDED_PLAYBOOK_BUNDLES,
  HYPERAGENTIC_PLAYBOOK_BUNDLE,
} from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { withSlashes } from "./support/paths.ts";
import { appOfSam } from "./support/server.ts";
import { newWorkspace, repositoryOf } from "./support/workspace.ts";

// All paths here are from the folder of the repository, and with `/` on every system.
const { dirname, join, relative } = posix;

async function makeTempWorkspace(
  bundles: readonly PlaybookBundle[] = EMBEDDED_PLAYBOOK_BUNDLES,
) {
  const dir = newWorkspace();
  const repo = repositoryOf(dir, bundles);
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(repo, events, { playbooks: bundles });
  await useCases.manageInitiatives.createInitiative({
    title: "Test Initiative",
    goal: "Verify Core v2",
  });
  return { dir, repo, events, useCases };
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

const transpilers = {
  ts: new Bun.Transpiler({ loader: "ts" }),
  tsx: new Bun.Transpiler({ loader: "tsx" }),
};

/** Several rules look at the same files, so each text is scanned once. */
const scanned = new Map<string, readonly Bun.Import[]>();

/** What a file loads, so without the imports of types. */
function scan(filePath: string, text: string): readonly Bun.Import[] {
  const known = scanned.get(text);
  if (known) return known;
  const loader = filePath.endsWith(".tsx") ? "tsx" : "ts";
  const { imports } = transpilers[loader].scan(text);
  scanned.set(text, imports);
  return imports;
}

/** Every module that a file names, also for types only. */
const importsOf = (filePath: string, text: string): string[] => {
  const typeImports = [
    ...text.matchAll(
      /\b(?:import|export)\b\s*(?:type\s+[^"']*?|\{[^}]*\})\s*from\s*["']([^"']+)["']/g,
    ),
  ].map((m) => m[1] ?? "");
  const loaded = scan(filePath, text).map((i) => i.path);
  return [...new Set([...loaded, ...typeImports])];
};

describe("Architectural fitness functions (Core vs. Embedded Playbook & Extensions)", () => {
  test("finds dependencies in inline type-only imports and re-exports", () => {
    expect(
      importsOf(
        "module.ts",
        `import { type Input } from "./inputs.ts";
         export { type Output as Result } from "./outputs.ts";`,
      ).sort(),
    ).toEqual(["./inputs.ts", "./outputs.ts"]);
  });

  test("Core source uses vocabulary and module references independent of Hyperagentic", async () => {
    // Match collection and action literals, labels, and identifiers that name the concepts.
    // Everyday uses like "run checks" and "read the source" are Core vocabulary too.
    const glossaryTerms = {
      "Embedded Playbook":
        /\bhyperagentic\b|\bHYPERAGENTIC_\w+\b|["'`]embedded[- ]playbook["'`]/i,
      Chain:
        /["'`](?:chains?|close-gap)(?=[:'`"])|\b(?:problem chains?|chain gaps?|\w*[Cc]hain(?:Gap|Record|State|Task|List|View)\w*)\b/,
      Problem:
        /["'`]problems:|\bproblem[- ]briefs?\b|\b\w*Problem(?:Brief|Chain|Source)\w*\b/i,
      Source:
        /["'`](?:sources|fetch-source)(?=[:'`"])|\b(?:discovery\s+sources?|(?:Discovery|Problem)Source\w*|source records?)\b/i,
      Approval:
        /["'`]approvals?(?=[:'`"])|\b(?:decision approvals?|\w*DecisionApproval\w*)\b/i,
      Decision:
        /["'`](?:decisions?|decision-log|apply-decision|incorporate-decision)(?=[:'`"])|\b(?:accepted decisions?|proposed decisions?|plans?, decisions?|\w*Decision(?:s|Log|Origin|Task|Record|Verdict|View)?|\w*_decision)\b/,
      "One-way door":
        /\bone[- ]way(?:[- ]doors?|[- ]decisions?)\b|["'`]one-way["'`]|\b\w*OneWayDoor\w*\b/i,
      Question:
        /["'`](?:questions?|answer-question|record-choice)(?=[:'`"])|\b(?:open questions?|phase-questions|\w*(?:AskedQuestion|QuestionSupport|AnswerQuestion|Question(?:Record|Schema|View))\w*)\b/i,
      "Test layer": /\btest[- ]layers?\b|\bTestLayer\w*\b/i,
      "Test pyramid": /\btest[- ]pyramids?\b|\bTestPyramid\w*\b/i,
      Topic:
        /["'`]topics?(?=[:'`"])|\b(?:decision topics?|\w*DecisionTopic\w*)\b/i,
      "Build report": /\bbuild[- ]reports?\b|\b\w*BuildReport\w*\b/i,
      Check:
        /(?:collection|kind|view):\s*["'`]checks?["'`]|>\s*Checks?\s*<|\b(?:plan[- ]checks?|acceptance checks?|\w*(?:CheckResult|PlanCheck)\w*)\b/i,
      Execution:
        /["'`]executions?(?=[:'`"])|\b(?:plan executions?|\w*(?:afterExecution|Execution(?:Record|Result))\w*)\b/i,
      Measure:
        /["'`](?:measures?|assessment|measures-recorded|check-measures|solution-measures)(?=[:'`"])|\b(?:impact save|checking measures|\w*(?:RecordedMeasure|EvaluatedMeasure|Measure(?:Status|List|Editor|Score|Hint)|StoredImpact|CheckMeasures)\w*|saveImpact)\b/i,
      "Impact page": /\bimpact\b|\b(?:\w+Impact|[iI]mpact[A-Z]\w*)\b/i,
      Goal: /\b(?:goals? of (?:a|the|its|each) measures?|measure goals?|\w*MeasureGoal\w*|goalSchema)\b/i,
      "Measure result":
        /["'`]record-result["'`]|\b(?:measure results?|results? of (?:a|the|its|each) measures?|\w*MeasureResult\w*)\b/i,
      Update: /["'`]update-impact["'`]|\bupdateImpact\w*\b/i,
      Ready: /\bready chains?\b|\bchains? (?:is|are) ready\b/i,
      "Earlier plan": /\bearlier[- ]plans?\b|\b\w*EarlierPlan\w*\b/i,
      Plan: /["'`](?:plans?|execute-plan)(?=[:'`"])|>\s*Plan\s*<|\b(?:plan records?|(?:Executable|Active|Archive|execute)[Pp]lan\w*|the steps of (?:a|the) plan)\b/i,
      "Plan step":
        /\bplan[- ]steps?\b|\bsteps? of (?:a|the) plan\b|\b\w*PlanStep\w*\b/i,
      Review:
        /["'`](?:reviews?|reviewer)(?=[:'`"])|\b(?:review rounds?|review steps?|\w*PlanReview\w*)\b/i,
      "Fresh check": /\bfresh[- ]checks?\b|\b\w*FreshCheck\w*\b/i,
      Grilling:
        /\bgrill(?:ing|ings|s)?\b|\b\w*(?:GrillSignal|GrillPage|GrillPhase|Grilling)\w*\b/i,
      "Grilling round": /\bgrilling[- ]rounds?\b|\b\w*GrillingRound\w*\b/i,
    };
    const glossary = await Bun.file("docs/user/reference/glossary.md").text();
    const embedded = glossary.split(/^## Embedded Playbook$/m)[1] ?? "";
    expect(
      Array.from(embedded.matchAll(/^#### (.+)$/gm), ([, term]) => term).sort(),
    ).toEqual(Object.keys(glossaryTerms).sort());

    const additionalTerms = {
      // Measuring the size of an element is not meant.
      "Something to measure":
        /\b(?:an?|the|each|every|no|of|its) measures?\b|\bmeasures\b(?! (?:the|how|its|an?)\b)/i,
      "Playbook module": /(?:\.{1,2}\/|src\/)playbooks\//,
      "Hyperagentic phase": /["'`](?:discover|discuss)["'`]|\bALL_PHASES\b/,
      "Hyperagentic role":
        /\bresearcher\b|["'`](?:architect|editor|engineer|implementer)["'`]/i,
      "Hyperagentic artifact":
        /\b(?:GlossaryTerm|fetchCodebaseExplorer)\b|["'`](?:glossary-term|diagram-node|diagram-edge|diagram-region)["'`]/,
    };
    const forbidden = Object.entries({ ...glossaryTerms, ...additionalTerms });
    const allowed = new Map<string, readonly string[]>([
      // The executable and browser select their bundled Playbook at these assembly points.
      ["src/bin.ts", ["Playbook module"]],
      [
        "src/infrastructure/adapters/build-client.ts",
        ["Embedded Playbook", "Playbook module"],
      ],
      // The package also offers the bundle directly to library callers.
      ["src/index.ts", ["Playbook module"]],
    ]);
    // Historical instructions must still name the data and APIs of the releases they upgrade.
    const historicalInstructions =
      "src/application/workspace/check-versions/core-upgrades.ts";
    const violations: string[] = [];
    for await (const found of new Bun.Glob("**/*.{ts,tsx,css}").scan("src")) {
      const source = withSlashes(found);
      if (source.startsWith("playbooks/") || /\.test\.tsx?$/.test(source)) {
        continue;
      }
      const filePath = `src/${source}`;
      const original = await Bun.file(filePath).text();
      // Mask only the instructions, preserving source and line numbers for diagnostics.
      const content =
        filePath === historicalInstructions
          ? original.replace(
              /^ {4}(?:git|local|localInitiative|extensions): `(?:[^\\`]|\\[\s\S])*`,/gm,
              (prose) => prose.replace(/[^\n]/g, " "),
            )
          : original;
      for (const [term, pattern] of forbidden) {
        if (allowed.get(filePath)?.includes(term)) continue;
        const match = pattern.exec(content);
        if (!match) continue;
        const line = content.slice(0, match.index).split("\n").length;
        violations.push(`${filePath}:${line}: ${term} (${match[0]})`);
      }
    }

    expect(violations.sort()).toEqual([]);
  });

  test("only controller/instance/ loads the agent SDK", async () => {
    const instance = "src/infrastructure/controller/instance/";
    const wrong: string[] = [];
    for (const path of await listTsFilesRecursive("src")) {
      if (path.startsWith(instance) || /\.test\.tsx?$/.test(path)) continue;
      // Without the imports of types, which load nothing.
      const imports = scan(path, await Bun.file(path).text());
      for (const { path: imp } of imports) {
        if (/^@earendil-works\/pi-(coding-agent|tui)(\/|$)/.test(imp)) {
          wrong.push(`${path}: loads ${imp}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  test("only two files call the system directly", async () => {
    const calling: string[] = [];
    for (const path of await listTsFilesRecursive("src")) {
      if (/\.test\.tsx?$/.test(path)) continue;
      const imports = scan(path, await Bun.file(path).text());
      if (imports.some((i) => i.path === "bun:ffi")) calling.push(path);
    }
    expect(calling.sort()).toEqual([
      "src/infrastructure/adapters/libc.ts",
      "src/infrastructure/shared/windows.ts",
    ]);
  });

  test("only the files that ask first import code of a user", async () => {
    const root = "src";
    const importing: string[] = [];
    for (const path of await listTsFilesRecursive(root)) {
      if (/\.test\.tsx?$/.test(path)) continue;
      const code = await Bun.file(path).text();
      // The path of every other import is written out, so it is code of Atelier.
      if (/(?<![\w.#])(?:import|require)\(\s*(?!["'\s])/.test(code)) {
        importing.push(relative(root, path));
      }
    }
    expect(importing.sort()).toEqual([
      "infrastructure/adapters/extensions/run-allowed-code.ts",
      // A newer version of the code of Atelier itself, from the same server.
      "infrastructure/web-ui/client-updates.ts",
      // The bundle that the server made from allowed code.
      "infrastructure/web-ui/extending/load-extensions.ts",
    ]);
  });

  test("only composition/ imports a program", async () => {
    const root = "src/infrastructure/";
    // The longer folder first, because instances are not part of the controller.
    const programs = [
      "controller/instance/",
      "controller/",
      "web-server/",
      "web-ui/",
      "listener/",
      "commands/",
    ];
    const programOf = (path: string) =>
      programs.find((folder) => path.startsWith(root + folder));
    const wrong: string[] = [];
    for (const path of await listTsFilesRecursive("src/infrastructure")) {
      if (/\.test\.tsx?$/.test(path)) continue;
      // `adapters/`, `protocol/`, and `shared/` are no programs, so they import none.
      const own = programOf(path);
      const text = await Bun.file(path).text();
      const composes = path.startsWith(`${root}composition/`);
      // `composition/` imports a program only when it starts it.
      const imports = composes
        ? scan(path, text)
            .filter((i) => i.kind === "import-statement")
            .map((i) => i.path)
        : importsOf(path, text);
      for (const imp of imports) {
        if (!imp.startsWith(".")) continue;
        const target = join(dirname(path), imp);
        const other = programOf(target);
        if (other && other !== own) wrong.push(`${path} -> ${target}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  test("a command that goes through the server does not read or write workspace files", async () => {
    const infrastructure = "src/infrastructure/";
    const runtimeImports = async (path: string) => {
      return scan(path, await Bun.file(path).text());
    };
    /** Everything that a module loads when it runs, with the modules of Node that each names. */
    async function loadedBy(entry: string) {
      const loaded = new Map<string, readonly string[]>();
      const queue = [entry];
      for (let path = queue.pop(); path; path = queue.pop()) {
        if (loaded.has(path) || !path.endsWith(".ts")) continue;
        const imports = (await runtimeImports(path)).map((i) => i.path);
        loaded.set(path, imports.filter(isBuiltin));
        for (const imp of imports) {
          if (imp.startsWith(".")) queue.push(join(dirname(path), imp));
        }
      }
      return loaded;
    }

    const sending = await loadedBy(`${infrastructure}commands/remote.ts`);
    expect(
      [...sending.keys()].filter((path) =>
        /adapters\/(persistence|docs|changes|handoff|extensions)\//.test(path),
      ),
    ).toEqual([]);
    // Besides the file that `--json` names, only this reads files: the code of Atelier.
    expect(
      [...sending]
        .filter(([, builtins]) => builtins.some((b) => /\bfs\b/.test(b)))
        .map(([path]) => path.slice(infrastructure.length))
        .sort(),
    ).toEqual(["shared/code-version.ts"]);

    // The listener and `export` ask the server, and load nothing that opens the workspace. They
    // only use the disk itself, for the website, and the code of Atelier.
    const disk = ["disk.ts", "workspace-lock.ts"].map(
      (name) => `adapters/persistence/${name}`,
    );
    for (const entry of ["listener/listen.ts", "commands/export.ts"]) {
      const loaded = await loadedBy(`${infrastructure}${entry}`);
      expect(
        [...loaded.keys()].filter(
          (path) =>
            /adapters\/(persistence|docs|changes|handoff|extensions)\/|^src\/application\/|web-server\//.test(
              path,
            ) && !disk.some((file) => path.endsWith(file)),
        ),
      ).toEqual([]);
      expect(
        [...loaded]
          .filter(([, builtins]) => builtins.some((b) => /\bfs\b/.test(b)))
          .map(([path]) => path.slice(infrastructure.length))
          .filter(
            (path) => ![...disk, "shared/code-version.ts"].includes(path),
          ),
      ).toEqual([]);
      const own = await Bun.file(`${infrastructure}${entry}`).text();
      expect(own).not.toMatch(/Bun\.file\(|read(File|dir)|repository/i);
    }

    // Of the commands, only the version check without a server, and what runs without one,
    // open the workspace.
    const opening: string[] = [];
    for (const path of await listTsFilesRecursive(
      `${infrastructure}commands`,
    )) {
      for (const { path: imp } of await runtimeImports(path)) {
        if (/\/persistence\/(?!disk\.ts)/.test(imp)) opening.push(path);
      }
    }
    expect(opening).toEqual([`${infrastructure}commands/without-server.ts`]);
    const check = await Bun.file(opening[0] ?? "").text();
    expect(check.match(/\.read\w+\(/g)).toEqual([".readVersionState("]);
    expect(check).not.toMatch(/\.(write|save|create|upsert|delete|patch)\w*\(/);

    const local = await Bun.file(`${infrastructure}commands/local.ts`).text();
    expect([...local.matchAll(/case "([^"]+)":/g)].map(([, c]) => c)).toEqual([
      "init",
      "recovery activate",
    ]);
    const composition = await Bun.file(
      `${infrastructure}composition/cli.ts`,
    ).text();
    const onTheFiles = /ON_THE_FILES[^[]*\[([^\]]*)\]/.exec(composition)?.[1];
    expect(
      [...(onTheFiles ?? "").matchAll(/"([^"]+)"/g)].map(([, c]) => c),
    ).toEqual(["serve", "recovery activate"]);
  });

  test("Hyperagentic keeps its rules in inward layers and areas and uses only public Core entry points", async () => {
    const root = "src/playbooks/hyperagentic";
    const areas = [
      "decisions",
      "plans",
      "impact",
      "grilling",
      "chains",
      "tests",
      "playbook",
    ];
    const model = "src/model/index.ts";
    const application = "src/application/index.ts";
    const coreExports: Readonly<Record<string, string>> = {
      "software-atelier": "src/index.ts",
      "software-atelier/model": model,
      "software-atelier/application": application,
      "software-atelier/client": "src/client.ts",
    };
    const violations: string[] = [];
    for (const layer of ["model", "application"]) {
      expect((await readdir(`${root}/${layer}`)).sort()).toEqual(
        [...areas].sort(),
      );
    }

    for (const path of await listTsFilesRecursive(root)) {
      if (/\.test\.tsx?$/.test(path)) continue;
      const [layer, area = "", useCase, ...rest] = relative(root, path).split(
        "/",
      );
      const inner = layer === "model" || layer === "application";
      const rank = areas.indexOf(area);
      const text = await Bun.file(path).text();
      if (!inner && layer !== "infrastructure" && layer !== "index.ts") {
        violations.push(`${path}: not in a Playbook layer or entry point`);
      }
      if (layer === "infrastructure") {
        const entry =
          rest.length === 0 &&
          (area === "web-ui"
            ? useCase === "client.tsx"
            : useCase === "server.ts" || useCase === "playbook.ts");
        const inArea =
          rest.length > 0 &&
          (useCase === "shared" || areas.includes(useCase ?? ""));
        if (
          (area !== "web-ui" && area !== "web-server") ||
          !(entry || inArea)
        ) {
          violations.push(`${path}: not in a Playbook program entry or area`);
        }
      }
      if (inner && text.trimEnd().split("\n").length >= 800) {
        violations.push(`${path}: must have fewer than 800 lines`);
      }
      if (/\bBun\.(?:file|write)\b/.test(text)) {
        violations.push(`${path}: calls the filesystem directly`);
      }
      if (
        layer === "model" &&
        /\b(?:fetch|Bun\.(?:spawn|spawnSync|serve|listen))\s*\(/.test(text)
      ) {
        violations.push(`${path}: model calls I/O`);
      }

      for (const imp of importsOf(path, text)) {
        if (
          /^(?:node:)?fs(?:\/|$)/.test(imp) ||
          (inner && /^(?:react(?:-dom)?|hono)(?:\/|$)/.test(imp)) ||
          (layer === "model" &&
            /^(?:node:)?(?:https?|net|dgram|child_process)(?:\/|$)/.test(imp))
        ) {
          violations.push(`${path}: imports ${imp}`);
          continue;
        }
        const target = imp.startsWith(".")
          ? join(dirname(path), imp)
          : Object.hasOwn(coreExports, imp)
            ? coreExports[imp]
            : undefined;
        if (!target) {
          if (imp.startsWith("software-atelier/"))
            violations.push(`${path}: imports ${imp}`);
          continue;
        }
        if (!target.startsWith(`${root}/`)) {
          const allowed = inner
            ? [model, application]
            : Object.values(coreExports);
          if (
            !allowed.includes(target) ||
            (layer === "model" && target === application)
          ) {
            violations.push(
              `${path}: non-public or outward Core import -> ${target}`,
            );
          }
          continue;
        }

        const [otherLayer, otherArea = "", ...rest] = relative(
          root,
          target,
        ).split("/");
        const otherRank = areas.indexOf(otherArea);
        const sameArea = layer === otherLayer && area === otherArea;
        if (
          (inner &&
            otherLayer !== "model" &&
            (layer !== "application" || otherLayer !== "application")) ||
          (inner && otherRank > rank) ||
          (layer === "infrastructure" &&
            otherLayer === "infrastructure" &&
            !sameArea) ||
          (otherRank >= 0 && !sameArea && rest.join("/") !== "index.ts") ||
          (rest.includes("ports") && (!sameArea || rest[0] !== useCase))
        ) {
          violations.push(`${path} -> ${target}`);
        }
      }
    }

    expect(violations.sort()).toEqual([]);
  });

  test("browser code does not reach Node built-ins through local modules", async () => {
    const playbookScreens = (
      await listTsFilesRecursive(
        "src/playbooks/hyperagentic/infrastructure/web-ui",
      )
    ).filter((path) => !/\.test\.tsx?$/.test(path));
    const pending = new Set([
      "src/client.ts",
      "src/infrastructure/web-ui/main.tsx",
      ...playbookScreens,
    ]);
    const violations: string[] = [];
    // A Set visits paths appended during iteration and scans each file only once.
    for (const path of pending) {
      const imports = scan(path, await Bun.file(path).text());
      for (const { path: specifier } of imports) {
        if (isBuiltin(specifier)) {
          violations.push(`${path} -> ${specifier}`);
        } else if (specifier.startsWith(".") && /\.tsx?$/.test(specifier)) {
          pending.add(join(dirname(path), specifier));
        }
      }
    }
    expect(violations.sort()).toEqual([]);
  });

  test("the public application entry point is types-only and does not import infrastructure", async () => {
    const path = "src/application/index.ts";
    const text = await Bun.file(path).text();
    expect(transpilers.ts.transformSync(text).trim()).toBe("");
    expect(
      importsOf(path, text).filter((imp) => imp.includes("infrastructure/")),
    ).toEqual([]);
  });

  test("layers only point inward, and model/ does no I/O", async () => {
    const ioModules = new Set([
      "fs",
      "fs/promises",
      "node:fs",
      "node:fs/promises",
      "http",
      "https",
      "node:http",
      "node:https",
      "net",
      "node:net",
      "dgram",
      "node:dgram",
      "child_process",
      "node:child_process",
    ]);
    const violations: string[] = [];

    for (const layer of ["model", "application", "infrastructure"] as const) {
      for (const filePath of await listTsFilesRecursive(`src/${layer}`)) {
        if (/\.test\.tsx?$/.test(filePath)) continue;
        const text = await Bun.file(filePath).text();
        for (const imp of importsOf(filePath, text)) {
          if (imp.startsWith(".")) {
            const target = join(dirname(filePath), imp);
            if (layer === "model" && !target.startsWith("src/model/")) {
              violations.push(
                `${filePath}: model imports outward -> ${target}`,
              );
            } else if (
              layer === "application" &&
              !target.startsWith("src/application/") &&
              !target.startsWith("src/model/")
            ) {
              violations.push(
                `${filePath}: application imports outward -> ${target}`,
              );
            } else if (
              layer === "infrastructure" &&
              target.startsWith("src/playbooks/")
            ) {
              violations.push(
                `${filePath}: infrastructure imports playbook -> ${target}`,
              );
            }
          } else if (layer === "model" && ioModules.has(imp)) {
            violations.push(`${filePath}: model imports I/O module "${imp}"`);
          }
        }
        if (
          layer === "model" &&
          /\b(Bun\.(file|write|spawn|spawnSync|serve|listen)|fetch)\s*\(/.test(
            text,
          )
        ) {
          violations.push(`${filePath}: model calls I/O API`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test("area indexes export only named members", async () => {
    const indexes = new Bun.Glob("**/index.ts");
    const area =
      /^(?:playbooks\/[^/]+\/)?(?:model|application)\/[^/]+\/index\.ts$/;
    const wrong: string[] = [];
    for await (const found of indexes.scan("src")) {
      const path = withSlashes(found);
      if (!area.test(path)) continue;
      const text = await Bun.file(`src/${path}`).text();
      if (/\bexport\b\s*(?:type\s+)?\*/.test(text)) wrong.push(`src/${path}`);
    }
    expect(wrong.sort()).toEqual([]);
  });

  test("the areas of model/ follow the arrows, and import each other through index.ts", async () => {
    const root = "src/model";
    // An area may import the ones before it.
    const areas = ["access", "workspace", "signals", "agents", "extending"];
    const entries = await readdir(root);
    expect(entries.sort()).toEqual([...areas, "index.ts"].sort());
    const wrong: string[] = [];
    for (const [rank, area] of areas.entries()) {
      for (const path of await listTsFilesRecursive(`${root}/${area}`)) {
        if (/\.test\.tsx?$/.test(path)) continue;
        for (const imp of importsOf(path, await Bun.file(path).text())) {
          if (!imp.startsWith(".")) continue;
          const target = relative(root, join(dirname(path), imp));
          const [other = ""] = target.split("/");
          if (other === area) continue;
          const allowed = areas.indexOf(other);
          if (allowed < 0 || allowed > rank || target !== `${other}/index.ts`) {
            wrong.push(`${path} -> ${root}/${target}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  test("the areas of application/ follow the arrows through index.ts, and a use case keeps its ports to itself", async () => {
    const root = "src/application";
    // An area may import the ones before it.
    const areas = ["access", "workspace", "signals", "agents", "extending"];
    expect((await readdir(root)).sort()).toEqual([...areas, "index.ts"].sort());
    const wrong: string[] = [];
    for (const path of await listTsFilesRecursive("src")) {
      if (/\.test\.tsx?$/.test(path)) continue;
      const [own = "", useCase] = relative(root, path).split("/");
      const rank = areas.indexOf(own);
      for (const imp of importsOf(path, await Bun.file(path).text())) {
        if (!imp.startsWith(".")) continue;
        const target = join(dirname(path), imp);
        const [other = "", ...rest] = relative(root, target).split("/");
        const area = areas.indexOf(other);
        if (area < 0) {
          // Inside an area, only the model is outside of it.
          if (rank >= 0 && !target.startsWith("src/model/")) {
            wrong.push(`${path} -> ${target}`);
          }
          continue;
        }
        if (rest.includes("ports") && !(other === own && rest[0] === useCase)) {
          wrong.push(`${path}: port of another use case -> ${target}`);
        }
        if (other === own) continue;
        if (rest.join("/") !== "index.ts" || (rank >= 0 && area > rank)) {
          wrong.push(`${path} -> ${target}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  test("a Playbook with its own phases, records, route, and rules works without a change of Core", async () => {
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
            cover: {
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
            cover: {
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
          },
        ],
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
            id: ctx.id,
            basePath: ctx.basePath,
          }),
        );
      },
    };

    const { dir, useCases, events } = await makeTempWorkspace([
      rfcPlaybookBundle,
    ]);
    // Upsert custom RFC record + page referencing it
    const rec = await useCases.saveRecord.upsertRecord(
      "rfcs",
      { id: "RFC-42", title: "Adopt Event Sourcing", status: "draft" },
      "RFC-42",
    );
    expect(rec.collection).toBe("rfcs");

    await useCases.savePage.upsertPage({
      slug: "rfc-001",
      phase: "draft",
      pageType: "rfc-proposal",
      title: "RFC-001: Event Sourcing",
      summary: "Covers RFC-42",
      body: "See `RFC-42` for ledger status.",
    });
    await useCases.reconcile.markArtifactsReconciled();

    // Still aligned (not settled) while RFC-42 status === "draft"
    const before = await useCases.readSnapshot.getSnapshot();
    expect(before.pageStates["rfc-001"]).toBe("aligned");

    // Ratify RFC-42 -> settles automatically via declarative AlignmentPolicy!
    await useCases.saveRecord.upsertRecord(
      "rfcs",
      { id: "RFC-42", title: "Adopt Event Sourcing", status: "ratified" },
      "RFC-42",
    );
    await useCases.reconcile.markArtifactsReconciled();
    const settled = await useCases.readSnapshot.getSnapshot();
    expect(settled.pageStates["rfc-001"]).toBe("settled");

    // Search indexes the custom collection
    const searchRes = await useCases.search.search("Event Sourcing");
    expect(searchRes.hits.some((h) => h.collection === "rfcs")).toBe(true);

    // Archive iteration snapshots pagesByPhase["draft"] + collections.rfcs
    const archived = await useCases.archive.archive({
      summary: "RFC #42 archived",
    });
    expect(archived.pagesByPhase.draft?.length).toBe(1);
    expect(archived.collections?.rfcs).toEqual(["RFC-42"]);

    // Its own route is below the initiative.
    const { id } = await useCases.manageInitiatives.getInitiative();
    const { app } = await appOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const page = `/initiatives/${id}/phases/draft`;
    const phasePage = await app.request(page);
    expect(phasePage.status).toBe(200);
    const policy = phasePage.headers.get("Content-Security-Policy");
    const nonce = policy?.match(/'nonce-([^']+)'/)?.[1];
    expect(nonce).toBeTruthy();
    expect(await phasePage.text()).toContain(`nonce="${nonce}"`);
    expect(
      (await app.request(page)).headers.get("Content-Security-Policy"),
    ).not.toBe(policy);
    expect(
      (await app.request("/robots.txt")).headers.get("Content-Type"),
    ).toStartWith("text/plain");
    expect((await app.request("/llms.txt")).status).toBe(404);
    expect((await app.request("/.well-known/ard.json")).status).toBe(404);

    const pingRes = await app.request(
      `/api/initiatives/${id}/playbooks/rfc-workflow/ping`,
    );
    expect(pingRes.status).toBe(200);
    const pingJson = (await pingRes.json()) as {
      ok: boolean;
      id: string;
      basePath: string;
    };
    expect(pingJson).toEqual({
      ok: true,
      id: "rfc-workflow",
      basePath: "/api/initiatives/:initiative/playbooks/rfc-workflow",
    });
  });

  test("every collection of Hyperagentic is saved, found, and listed the same way, in an outline under 3 KB", async () => {
    const { useCases } = await makeTempWorkspace([
      HYPERAGENTIC_PLAYBOOK_BUNDLE,
    ]);
    await useCases.saveRecord.upsertRecord("decisions", {
      id: "dec-1",
      title: "Use Hexagonal Architecture",
      verdict: "Inward-only dependencies",
      rationale: "Keep domain pure",
      reversalCost: "one-way",
      status: "accepted",
      approval: { kind: "quote", quote: "Yes, do that" },
    });
    await useCases.saveRecord.upsertRecord("questions", {
      id: "q-1",
      phase: "discuss",
      title: "Which adapter?",
      prompt: "Pick persistence adapter",
      kind: "single-choice",
      reversalCost: "cheap",
      options: [{ id: "fs", label: "Filesystem" }],
      status: "open",
    });
    await useCases.saveRecord.upsertRecord("glossary", {
      id: "term-1",
      area: "Core",
      term: "Record Collection",
      definition: "Storage-agnostic typed records",
    });
    await useCases.saveRecord.upsertRecord("diagrams", {
      id: "diag-1",
      phase: "model",
      title: "Context Diagram",
      description: "System context",
      kind: "mermaid",
      mermaidSource: "flowchart LR\n  A --> B",
    });
    await useCases.saveRecord.upsertRecord("sources", {
      id: "src-1",
      title: "Audit Notes",
      kind: "note",
      content: "Observed baseline reality",
    });
    await useCases.saveRecord.upsertRecord("plan", {
      title: "Plan v2",
      intent: "Ship clean Core",
      steps: [
        { id: "s1", title: "Step 1", description: "Build", status: "done" },
      ],
      checks: [
        { id: "c1", label: "Tests", command: "bun test", kind: "acceptance" },
      ],
      reportInstruction: "Submit report",
    });
    await useCases.saveRecord.upsertRecord("report", {
      status: "passed",
      summary: "All checks green",
    });

    const outline = await useCases.readContent.getOutline();
    expect(Object.keys(outline.collections).sort()).toEqual([
      "chains",
      "decisions",
      "diagrams",
      "glossary",
      "grillings",
      "measures",
      "plan",
      "questions",
      "report",
      "sources",
      "tests",
    ]);
    expect(Buffer.byteLength(JSON.stringify(outline), "utf8")).toBeLessThan(
      3072,
    );

    const searchHit = await useCases.search.search("Hexagonal Architecture");
    expect(searchHit.hits.some((h) => h.collection === "decisions")).toBe(true);

    const validation = await useCases.validate.validateInitiative();
    expect(validation.valid).toBe(true);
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
