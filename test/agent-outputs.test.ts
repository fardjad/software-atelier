/**
 * Large outputs of built-in agents. The model, the shell, and the disk are simulated, and Pi is real.
 * `test/real/agent-outputs.real.ts` has what Pi itself cuts and saves.
 */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import type { Kept } from "../src/infrastructure/protocol/controller.ts";
import { createSavedOutputs } from "../src/infrastructure/web-server/saved-outputs.ts";
import { cleanUpAgents, FAST, setUpAgents } from "./support/agent-harness.ts";
import { bash, lines, read, runCalls } from "./support/agent-outputs.ts";
import { testDisk } from "./support/memory-disk.ts";
import type { ToolCall } from "./support/model-service.ts";
import { until } from "./support/turns.ts";

afterEach(cleanUpAgents);

test("large outputs of commands are cut, and their full text is kept until the task ends", async () => {
  const run_ = await runCalls([
    bash("numbers 300"),
    bash("numbers 400"),
    bash("fails 600"),
    bash("waits 600", 0.1),
    bash("lies 400"),
    bash("hints"),
  ]);
  const [short, saved, failed, stopped, lying, rtk] = run_.results as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];

  expect(short).toBe(lines(300, String));

  expect(saved).toContain("This output is too long (400 lines, 1.5 KB)");
  expect(saved).toContain(`[Lines 1-50]\n${lines(50, String)}`);
  expect(saved).toContain("[Lines 351-400]\n351\n");
  expect(saved).toContain("[Left out: 300 lines and 1.1 KB.");
  expect(saved).toContain("send the researcher");
  expect(saved).toContain("Do not run the command again");
  expect(saved.endsWith("Exit code: 0")).toBe(true);
  expect(await testDisk.read(run_.fullText(saved))).toBe(lines(400, String));

  for (const cut of [failed, stopped]) {
    expect(cut).toContain("[Lines 551-600]");
    expect(await testDisk.read(run_.fullText(cut))).toStartWith(
      lines(600, String),
    );
  }
  expect(failed.endsWith("Command exited with code 3")).toBe(true);
  expect(stopped.endsWith("Command timed out after 0.1 seconds")).toBe(true);

  // What a command prints is only text.
  expect(run_.fullText(lying)).toStartWith(run_.dir);
  expect(await testDisk.read(run_.fullText(lying))).toContain(
    "Full output: /etc/hostname",
  );

  expect(rtk).toContain("[Line 101]\n[full output: rtk recall 36365b69]");

  expect(run_.saved()).toHaveLength(5);
  await run_.finish();
  await until("the files are gone", () => run_.saved().length === 0);
});

test("large files are cut, except skills, and lines that the agent asked for", async () => {
  const run_ = await runCalls(
    [
      read("short.txt"),
      read("medium.txt"),
      read("long.txt"),
      read("long.txt", { offset: 1000, limit: 400 }),
      read("wide.txt"),
      read("wider.txt"),
      read("one-line.txt"),
      read("huge-line.txt"),
      read("$PI_DIR/skills/long-skill/SKILL.md"),
    ],
    {
      files: {
        "short.txt": lines(350, () => "x"),
        "medium.txt": lines(351, () => "x"),
        "long.txt": lines(5000),
        // 98 lines and 11 KB
        "wide.txt": lines(98, (n) => `${n} ${"w".repeat(112)}`),
        "wider.txt": lines(120, (n) => `${n} ${"w".repeat(396)}`),
        "one-line.txt": `start ${"o".repeat(11_000)} end`,
        "huge-line.txt": `start ${"h".repeat(60_000)} end`,
      },
    },
  );
  const [short, medium, long, asked, wide, wider, one, huge, skill] =
    run_.results as string[] as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];

  expect(short).toBe(lines(350, () => "x"));
  expect(medium).toContain("This output is too long (351 lines, 0.7 KB)");
  expect(medium).toContain("[Lines 302-351]");
  expect(run_.fullText(medium)).toBe(join(run_.project, "medium.txt"));
  expect(medium).not.toContain("Do not run");

  expect(long).toContain("(5,000 lines, ");
  expect(long).toContain("[Lines 4951-5000]\nrow 4951\n");
  expect(long).not.toContain("Use offset=");
  expect(asked).toStartWith("row 1000\n");
  expect(asked).toContain("\nrow 1399\n\n[3602 more lines");

  expect(wide).toContain("This output is too long (98 lines, 11.1 KB)");
  expect(wide).toContain("[Lines 1-22]");
  expect(wide).toContain("[Lines 77-98]");
  expect(wider).toContain("(120 lines, ");
  expect(wider).toContain("[Lines 1-6]");
  expect(wider).toContain("[Lines 115-120]");
  for (const cut of [one, huge]) {
    expect(cut).toContain("[Line 1, its start]\nstart ");
    expect(cut).toContain("[Line 1, its end]\n");
    expect(cut).toContain(" end\n\n[Left out: ");
    expect(cut.length).toBeLessThan(7000);
  }

  expect(skill).toContain(lines(600).trim());
  // A file is its own full text.
  expect(run_.saved()).toEqual([]);
  await run_.finish();
});

test("a script gets everything, and what it prints is cut", async () => {
  const script = (code: string): ToolCall => ({
    tool: "codemode",
    input: { code },
  });
  const run_ = await runCalls(
    [
      script(
        `const r = await tools.bash({ command: "numbers 1500" }); text(r.output.split("\\n").length); const f = await tools.read({ path: "long.txt" }); text(f.length > 10000)`,
      ),
      script(
        `text(Array.from({ length: 500 }, (_, i) => "row " + (i + 1)).join("\\n"))`,
      ),
    ],
    { files: { "long.txt": lines(1500) }, mcp: true },
  );
  expect(run_.tools).toContain("codemode");
  const [gets, prints] = run_.results as [string, string];
  expect(gets).toContain("1501");
  expect(gets).toContain("true");
  expect(gets).not.toContain("too long");
  expect(prints).toStartWith("Script completed\nWall time ");
  expect(prints).toContain("[Lines 1-50]\nrow 1\nrow 2\n");
  expect(prints).toContain("\nrow 500\n");
  expect(prints).toContain("Do not run the script again");
  expect(await testDisk.read(run_.fullText(prints))).toContain("row 250\n");
  await run_.finish();
});

const isThere = (path: string) => testDisk.kind(path) !== null;

/** An agent that the test plays, with tasks and the files of their outputs. */
async function playOutputs() {
  const web = await setUpAgents();
  const running = web.connect();
  for (const body of ["One", "Two"]) {
    await web.user.comments.addComment({
      phase: "discover",
      target: { kind: "page", id: "goals" },
      body,
      author: "human",
      agent: "hyperagentic.editor",
    });
  }
  const signal = await web.user.comments.sendQueuedComments();
  if (!signal) throw new Error("Nothing was sent");
  const instance = await running.instance();
  await until("both tasks", () => instance.taskIds().length === 2);
  const store = createSavedOutputs(web.dir, testDisk, async () => {});
  return {
    ...web,
    ...running,
    signal,
    instance,
    tasks: instance.taskIds() as [string, string],
    /** A folder for an output that the instance produces now. */
    keep: async () => {
      const { dir } = (await instance.call("keep", { save: true })) as Kept;
      if (!dir) throw new Error("No folder");
      return dir;
    },
    /** A folder for an output that only these tasks share. */
    ownedBy: (...tasks: string[]) =>
      store.add(web.localName, {
        controller: "c",
        instance: "editor-1",
        tasks,
      }),
  };
}

test("an output is deleted when the last of its tasks ends, also after a restart", async () => {
  const web = await playOutputs();
  const [first, second] = web.tasks;
  const shared = await web.keep();
  const ofFirst = await web.ownedBy(first);
  const ofSecond = await web.ownedBy(second);

  await web.instance.finish("done", "Did one", [first]);
  await until("its own output is gone", () => !isThere(ofFirst));
  expect([shared, ofSecond].map((d) => isThere(d))).toEqual([true, true]);
  // What is produced now has one owner.
  const later = await web.keep();
  expect(await testDisk.read(join(later, "owner.json"))).toContain(
    `"tasks":["${second}"]`,
  );

  const { id } = (await web.instance.call("ask", {
    taskIds: [second],
    request: { title: "Price", text: "Which?", options: [] },
  })) as { readonly id: string };
  await web.stopWeb();
  const ended = await web.ownedBy(first);
  await web.startWeb();
  await web.untilLater("the restart is cleaned up", () => !isThere(ended));
  expect([shared, ofSecond, later].map((d) => isThere(d))).toEqual([
    true,
    true,
    true,
  ]);

  await web.user.askUser.reply("questions", id, { selected: [], text: "10" });
  await web.untilLater("the answer", () => web.instance.has("answered"));
  await web.instance.finish("failed", "Not possible", [second]);
  await until("all are gone", () =>
    [shared, ofSecond, later].every((d) => !isThere(d)),
  );
});

test("outputs of a controller that was killed follow their tasks", async () => {
  const web = await playOutputs();
  const shared = await web.keep();
  const noTask = await web.ownedBy();
  const tab = await web.watch();
  web.crash();
  await until("the web app notices it", () => !tab.state().connected);
  // Without a task, it belongs to the agent, which counts as running for a short time.
  await web.moveOn(FAST.activeMs ?? 0);
  await web.user.comments.addComment({
    phase: "discover",
    target: { kind: "page", id: "goals" },
    body: "Something changes in the workspace",
    author: "human",
  });
  await until("the output of the gone agent", () => !isThere(noTask));
  expect(isThere(shared)).toBe(true);
  // Another controller gets the tasks, and they end there.
  const next = web.connect();
  const instance = await next.instance();
  await until("both tasks", () => instance.taskIds().length === 2);
  expect(isThere(shared)).toBe(true);
  await instance.finish("done", "Did it");
  await until("all are gone", () => !isThere(shared));
});

test("a changed limit applies to the next task without a restart", async () => {
  const run_ = await runCalls([bash("numbers 40")], {
    settings: { outputLines: 20, outputShownLines: 5 },
  });
  expect(run_.results[0]).toContain("[Lines 36-40]");
  await run_.finish();

  // Empty fields are the defaults again.
  await run_.user.manageRoles.changeSharedSettings(
    ["hyperagentic.editor"],
    () => ({
      outputLines: null,
      outputShownLines: null,
    }),
  );
  await until("the instance has them", () => run_.told.includes("reload"));
  const sent = await run_.comment("Look again");
  await until(
    "the second result",
    async () => (await run_.taskOf(sent))?.finishedAt,
  );
  expect(run_.results[0]).toStartWith(lines(40, String));
});
