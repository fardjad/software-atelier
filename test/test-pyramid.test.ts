/** The tests of a project, from an import to the code of one test. */
import { afterAll, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { testDisk } from "./support/memory-disk.ts";
import { appOfSam, closeWebApps } from "./support/web-app.ts";
import { newWorkspace, repositoryOf } from "./support/workspace.ts";

afterAll(closeWebApps);

async function setUp() {
  const dir = newWorkspace();
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(repositoryOf(dir), events);
  await useCases.manageInitiatives.createInitiative({ title: "First" });
  await useCases.manageInitiatives.openInitiative("first");
  const { app } = await appOfSam({
    useCases,
    events,
    workspaceDir: dir,
    selfDev: false,
    assetsDir: dir,
  });
  const ask = async (path: string, body?: object) => {
    const answer = await app.request(
      `/api/initiatives/first/playbooks/hyperagentic/${path}`,
      body && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    return { status: answer.status, body: await answer.json() };
  };
  const write = async (path: string, text: string) => {
    const file = join(dirname(dir), path);
    await testDisk.makeFolder(dirname(file));
    await testDisk.write(file, text);
  };
  return {
    ask,
    write,
    run: (name: string, input: object) => ask(`operations/${name}`, input),
  };
}

const measuredAt = "2026-06-01T12:00:00.000Z";
const tests = [{ name: "adds", line: 1, ms: 2 }];

test("another run keeps what was written about a file, and forgets one that is gone", async () => {
  const { run } = await setUp();
  const groups = [
    { file: "a.test.ts", tests },
    { file: "b.test.ts", tests },
  ];
  expect((await run("import-tests", { measuredAt, groups })).body.data).toEqual(
    { tests: 2, added: ["a.test.ts", "b.test.ts"], gone: [], findings: 2 },
  );
  await run("describe-tests", {
    groups: [{ file: "a.test.ts", layer: "component" }],
  });
  const again = await run("import-tests", {
    measuredAt,
    groups: [{ file: "a.test.ts", tests }],
  });
  expect(again.body.data).toMatchObject({ added: [], gone: ["b.test.ts"] });
  const shown = await run("show-tests", { layer: "component" });
  expect(shown.body.data.files).toHaveLength(1);
  expect(shown.body.data.findings).toMatchObject([
    { kind: "no-reason", file: "a.test.ts" },
  ]);
  const unknown = await run("describe-tests", {
    groups: [{ file: "b.test.ts" }],
  });
  expect(unknown.status).toBe(409);
});

test("shows the code of a test, and no other file, whatever the import says", async () => {
  const { ask, run, write } = await setUp();
  const files = [
    "src/a.test.ts",
    "config/keys.json",
    "test/.env",
    "test/.hidden/a.ts",
    "test/../../outside.test.ts",
  ];
  const code = 'test("adds", () => {\n  add();\n});';
  for (const file of files) await write(file, `${code}\n`);
  await run("import-tests", {
    measuredAt,
    groups: files.map((file) => ({ file, tests })),
  });
  const codeOf = async (file: string) => {
    const query = new URLSearchParams({ file, name: "adds" });
    return ask(`tests/code?${query}`);
  };
  expect((await codeOf("src/a.test.ts")).body).toEqual({ line: 1, code });
  const others = [...files.slice(1), "src/b.test.ts"];
  expect(
    (await Promise.all(others.map(codeOf))).map(({ status }) => status),
  ).toEqual(others.map(() => 404));
});
