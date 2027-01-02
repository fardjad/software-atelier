/**
 * Runs all tests, and prints what `atelier hyperagentic import-tests --json` takes: each test with
 * its time, and which code the tests of each layer run. The layers are those that somebody saved
 * with `describe-tests`. Use: bun scripts/measure-tests.ts <initiative> > tests.json
 */
import { mkdtemp, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  heightOf,
  TEST_LAYERS,
  type TestLayerId,
  type Tests,
  testsSchema,
} from "../src/playbooks/hyperagentic/model/tests/index.ts";

const ROOT = join(import.meta.dir, "..");
const SMOKE = "scripts/check-agents-binary.ts";
const RUNS = [
  { name: "All tests in memory", command: "bun run test", args: [] },
  {
    name: "Those with the real outside",
    command: "bun run test:real",
    args: [`--config=${devNull}`],
  },
] as const;

/** The parts of the code, with the longer folder first. */
const PIECES: readonly (readonly [folder: string, name: string])[] = [
  ["src/playbooks/", "Hyperagentic Playbook"],
  ["src/model/", "Rules of Core"],
  ["src/application/", "Use cases of Core"],
  ["src/infrastructure/web-ui/", "UI"],
  ["src/infrastructure/web-server/", "Server"],
  ["src/infrastructure/controller/", "Built-in agents"],
  ["src/infrastructure/adapters/extensions/", "Extensions"],
  ["src/infrastructure/adapters/", "Files, Git, and the system"],
  ["src/infrastructure/", "Commands and listener"],
];
const pieceOf = (path: string) =>
  PIECES.find(([folder]) => path.startsWith(folder))?.[1];

type Lines = Map<string, { all: Set<number>; run: Set<number> }>;

const folder = await mkdtemp(join(tmpdir(), "atelier-measure-tests-"));

async function bun(args: readonly string[]): Promise<number> {
  const start = performance.now();
  const child = Bun.spawn([process.execPath, ...args], {
    cwd: ROOT,
    env: { ...process.env, TMPDIR: folder, TEMP: folder, TMP: folder },
    stdout: "ignore",
    stderr: "ignore",
  });
  if ((await child.exited) !== 0) {
    console.error(`Some tests failed: bun ${args.join(" ")}`);
  }
  return Math.round(performance.now() - start);
}

/** The tests in a JUnit report, by file. */
async function testsIn(report: string) {
  const files = new Map<string, Tests["groups"][number]["tests"]>();
  const names: string[] = [];
  const decode = (text: string) =>
    text.replace(
      /&(?:lt|gt|quot|apos|amp|#(\d+));/g,
      (entity, code) =>
        ({
          "&lt;": "<",
          "&gt;": ">",
          "&quot;": '"',
          "&apos;": "'",
          "&amp;": "&",
        })[entity as string] ?? String.fromCodePoint(Number(code)),
    );
  const tags =
    /<(testsuite|testcase)\b([^>]*?)(\/?)>|<\/(testsuite|testcase)>|<(failure|error|skipped)\b/g;
  let last: Tests["groups"][number]["tests"][number] | undefined;
  for (const [, tag, attributes = "", closed, ended, problem] of (
    await Bun.file(report).text()
  ).matchAll(tags)) {
    if (ended === "testsuite") names.pop();
    if (problem && last)
      last.status = problem === "skipped" ? "skipped" : "failed";
    if (!tag) continue;
    const of = (name: string) =>
      decode(new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1] ?? "");
    // The suite of a file has no line, and its name says nothing more.
    if (tag === "testsuite") {
      if (!closed) names.push(of("line") ? of("name") : "");
      continue;
    }
    last = {
      name: [...names.filter(Boolean), of("name")].join(" > "),
      line: Number(of("line")) || undefined,
      ms: Math.round(Number(of("time")) * 1e6) / 1000,
      status: "passed",
    };
    const tests = files.get(of("file")) ?? [];
    files.set(of("file"), [...tests, last]);
  }
  return files;
}

/** Each line that it prints is a check of the built program, and ends when the line comes. */
async function smokeTests(): Promise<Tests["groups"][number]["tests"]> {
  const child = Bun.spawn([process.execPath, SMOKE], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "ignore",
  });
  const tests: Tests["groups"][number]["tests"] = [];
  let last = performance.now();
  for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
    const now = performance.now();
    for (const [, name = ""] of chunk.matchAll(/^Passed: (.+)$/gm)) {
      tests.push({ name, ms: Math.round(now - last), status: "passed" });
      last = now;
    }
  }
  if ((await child.exited) !== 0) {
    tests.push({ name: "What comes next", ms: 0, status: "failed" });
  }
  return tests;
}

async function addLines(report: string, lines: Lines): Promise<void> {
  const file = Bun.file(report);
  if (!(await file.exists())) return;
  let path = "";
  for (const line of (await file.text()).split("\n")) {
    if (line.startsWith("SF:"))
      path = relative(ROOT, join(ROOT, line.slice(3)));
    const [, at, times] = /^DA:(\d+),(\d+)/.exec(line) ?? [];
    if (!at || !pieceOf(path) || /\.test\.tsx?$/.test(path)) continue;
    const own = lines.get(path) ?? { all: new Set(), run: new Set() };
    lines.set(path, own);
    own.all.add(Number(at));
    if (Number(times) > 0) own.run.add(Number(at));
  }
}

const sizeOf = (lines: Lines, kind: "all" | "run", piece?: string): number =>
  [...lines]
    .filter(([path]) => piece === undefined || pieceOf(path) === piece)
    .reduce((sum, [, own]) => sum + own[kind].size, 0);

const merge = (into: Lines, from: Lines): void => {
  for (const [path, { all, run }] of from) {
    const own = into.get(path);
    into.set(path, {
      all: all.union(own?.all ?? new Set()),
      run: run.union(own?.run ?? new Set()),
    });
  }
};

try {
  const [initiative] = process.argv.slice(2);
  if (!initiative) throw new Error("Name the initiative.");
  const saved = Bun.file(
    join(
      ROOT,
      ".atelier/initiatives",
      initiative,
      "records/tests/default.json",
    ),
  );
  const described = testsSchema.parse(
    (await saved.exists()) ? (await saved.json()).data : {},
  );
  const layerOf = (file: string) =>
    described.groups.find((g) => g.file === file)?.layer;

  const real = (
    await Array.fromAsync(new Bun.Glob("test/real/*.real.ts").scan(ROOT))
  ).sort();
  const groups: { file: string; tests: unknown[]; isReal: boolean }[] = [];
  const runs: { name: string; command: string; ms: number }[] = [];
  for (const { name, command, args } of RUNS) {
    const isReal = args.length > 0;
    console.error(command);
    const report = join(folder, `${isReal}.xml`);
    await bun([
      ...args,
      "test",
      "--no-isolate",
      "--timeout",
      "90000",
      "--reporter=junit",
      `--reporter-outfile=${report}`,
      ...(isReal ? real.map((f) => `./${f}`) : []),
    ]);
    for (const [file, tests] of await testsIn(report)) {
      groups.push({ file, tests, isReal });
    }
    runs.push({
      name,
      command,
      ms: await bun(["run", command.split(" ")[2] ?? ""]),
    });
  }

  console.error("bun run check:binary");
  const start = performance.now();
  const smoke = await smokeTests();
  groups.push({ file: SMOKE, tests: smoke, isReal: true });
  runs.push({
    name: "The built program",
    command: "bun run check:binary",
    ms: Math.round(performance.now() - start),
  });

  const byLayer = new Map<TestLayerId, Lines>();
  for (const layer of TEST_LAYERS) {
    const own: Lines = new Map();
    for (const isReal of [false, true]) {
      const files = groups.filter(
        (g) =>
          g.isReal === isReal && g.file !== SMOKE && layerOf(g.file) === layer,
      );
      if (files.length === 0) continue;
      console.error(`coverage of ${layer}`);
      const dir = join(folder, `${layer}-${isReal}`);
      await bun([
        ...(isReal ? [`--config=${devNull}`] : []),
        "test",
        "--no-isolate",
        "--timeout",
        "90000",
        "--coverage",
        "--coverage-reporter=lcov",
        `--coverage-dir=${dir}`,
        ...files.map((g) => `./${g.file}`),
      ]);
      await addLines(join(dir, "lcov.info"), own);
    }
    if (own.size > 0) byLayer.set(layer, own);
  }
  const together = (wanted: (layer: TestLayerId) => boolean): Lines => {
    const lines: Lines = new Map();
    for (const [layer, own] of byLayer) if (wanted(layer)) merge(lines, own);
    return lines;
  };
  const layers = [...byLayer].map(([layer, own]) => {
    const others = together(
      (l) => l !== layer && heightOf(l) <= heightOf(layer),
    );
    const onlyHere = [...own].map(
      ([path, { run }]) =>
        run.difference(others.get(path)?.run ?? new Set()).size,
    );
    return {
      layer,
      covered: sizeOf(own, "run"),
      onlyHere: onlyHere.reduce((a, b) => a + b, 0),
    };
  });
  const everywhere = together(() => true);
  const lowest = together((layer) => heightOf(layer) === 0);
  // Code that no test loads has no lines in any report.
  for await (const path of new Bun.Glob("src/**/*.{ts,tsx}").scan(ROOT)) {
    if (everywhere.has(path) || /\.(test|d)\.tsx?$/.test(path)) continue;
    const text = await Bun.file(join(ROOT, path)).text();
    const js = new Bun.Transpiler({
      loader: path.endsWith("x") ? "tsx" : "ts",
    }).transformSync(text);
    const all = new Set(
      js.split("\n").flatMap((l, i) => (/[\w(]/.test(l) ? [i] : [])),
    );
    // Only types, or only names from other files.
    if (!/function|=>|class /.test(js)) continue;
    everywhere.set(path, { all, run: new Set() });
  }

  const git = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
    cwd: ROOT,
  });
  console.log(
    JSON.stringify({
      measuredAt: new Date().toISOString(),
      version: git.stdout.toString().trim(),
      runs,
      ...(layers.length > 0
        ? {
            lines: {
              total: sizeOf(everywhere, "all"),
              covered: sizeOf(everywhere, "run"),
            },
            layers,
            pieces: PIECES.map(([, name]) => ({
              name,
              total: sizeOf(everywhere, "all", name),
              covered: sizeOf(everywhere, "run", name),
              lowest: sizeOf(lowest, "run", name),
            })),
          }
        : {}),
      groups: groups.map(({ file, tests }) => ({ file, tests })),
    }),
  );
} finally {
  await rm(folder, { recursive: true, force: true });
}
