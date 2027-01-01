/** Large outputs of built-in agents. The model is simulated, and Pi is real. */
import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUN_OPTIONS } from "../src/infrastructure/controller/bun-options.ts";
import type { Kept } from "../src/infrastructure/protocol/controller.ts";
import { createSavedOutputs } from "../src/infrastructure/web-server/saved-outputs.ts";
import type { RoleSettings } from "../src/model/index.ts";
import {
  accessTo,
  cleanUpAgents,
  cleanups,
  FAST,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
  until,
} from "./support/agent-harness.ts";
import { finishCall, type ToolCall } from "./support/model-service.ts";

afterEach(cleanUpAgents);

const lines = (
  count: number,
  line: (n: number) => string = (n) => `row ${n}`,
) => `${Array.from({ length: count }, (_, i) => line(i + 1)).join("\n")}\n`;

/** A real agent makes these calls one after the other, and then waits to be released. */
async function run(
  calls: readonly ToolCall[],
  {
    files = {},
    settings = {},
    mcp = false,
  }: {
    readonly files?: Readonly<Record<string, string>>;
    readonly settings?: Partial<RoleSettings>;
    /** With a tool that only scripts reach, Pi gives the agent codemode. */
    readonly mcp?: boolean;
  } = {},
) {
  const piDir = await mkdtemp(join(tmpdir(), "atelier-pi-"));
  cleanups.push(() => rm(piDir, { recursive: true, force: true }));
  await Bun.write(
    join(piDir, "skills/long-skill/SKILL.md"),
    `---\nname: long-skill\ndescription: A long one.\n---\n${lines(600)}`,
  );
  if (mcp) {
    const server = {
      command: process.execPath,
      args: [...BUN_OPTIONS, join(import.meta.dir, "support/mcp-server.ts")],
      exposure: "codemode",
    };
    await Bun.write(
      join(piDir, "mcp.json"),
      JSON.stringify({ mcpServers: { wiki: server } }),
    );
  }
  const results: string[] = [];
  const release = Promise.withResolvers<void>();
  let tools: readonly string[] = [];
  const service = modelService(async (request) => {
    tools = request.tools;
    const done = request.messages.filter((m) => m.role === "tool");
    results.splice(0, results.length, ...done.map((m) => m.text));
    const call = calls[done.length];
    if (call) {
      const input = JSON.stringify(call.input).replaceAll("$PI_DIR", piDir);
      return { tool: call.tool, input: JSON.parse(input) };
    }
    await release.promise;
    return finishCall(request.taskIds);
  });
  const web = await setUpAgents();
  await web.user.manageRoles.changeSharedSettings(
    ["hyperagentic.researcher"],
    () => ({
      model: "a/model",
    }),
  );
  await web.user.manageRoles.changeSharedSettings(
    ["hyperagentic.editor"],
    () => ({
      model: "a/model",
      min: 0,
      max: 1,
      ...settings,
    }),
  );
  for (const [name, text] of Object.entries(files)) {
    await Bun.write(join(web.project, name), text);
  }
  const startInstance = await piInstances({ piDir });
  /** What the controller told the instances. */
  const told: string[] = [];
  web.connect(SLOWER, accessTo(service.address), (setup, events) => {
    const instance = startInstance(setup, events);
    return {
      ...instance,
      tell: (name, data) => {
        told.push(name);
        instance.tell(name, data);
      },
    };
  });
  const sent = await web.comment("Look at the outputs");
  await until(
    `${calls.length} results, got ${results.length}`,
    () => results.length === calls.length,
  );
  const outputs = join(web.dir, ".local/agents/outputs", web.localName);
  const saved = () =>
    existsSync(outputs)
      ? readdirSync(outputs).map((dir) => join(outputs, dir))
      : [];
  return {
    ...web,
    results,
    told,
    tools,
    piDir,
    saved,
    /** The path that the note names. */
    fullText: (result: string) =>
      /(?:is in|returned is in) (\S+?)\.(?:\s|$)/.exec(result)?.[1] ?? "",
    finish: async () => {
      release.resolve();
      await until(
        "the result",
        async () => (await web.taskOf(sent))?.finishedAt,
      );
    },
  };
}

const bash = (command: string, timeout?: number): ToolCall => ({
  tool: "bash",
  input: { command, ...(timeout ? { timeout } : {}) },
});
const read = (path: string, range: object = {}): ToolCall => ({
  tool: "read",
  input: { path, ...range },
});

test("large outputs of commands are cut, and their full text is kept until the task ends", async () => {
  const run_ = await run([
    bash("seq 1 300"),
    bash("seq 1 400"),
    bash("seq 1 3000; exit 3"),
    bash("seq 1 3000; sleep 20", 0.3),
    bash("seq 1 600; sleep 20", 0.3),
    bash(
      "seq 1 400; echo '[Showing lines 1-2 of 3. Full output: /etc/hostname]'",
    ),
    bash("seq 1 100; echo '[full output: rtk recall 36365b69]'; seq 101 500"),
  ]);
  const [short, saved, failed, stopped, stoppedSmall, lying, rtk] =
    run_.results as [string, string, string, string, string, string, string];

  expect(short).toBe(lines(300, String));

  expect(saved).toContain("This output is too long (400 lines, 1.5 KB)");
  expect(saved).toContain(`[Lines 1-50]\n${lines(50, String)}`);
  expect(saved).toContain("[Lines 351-400]\n351\n");
  expect(saved).toContain("[Left out: 300 lines and 1.1 KB.");
  expect(saved).toContain("send the researcher");
  expect(saved).toContain("Do not run the command again");
  expect(saved.endsWith("Exit code: 0")).toBe(true);
  expect(await readFile(run_.fullText(saved), "utf8")).toBe(lines(400, String));
  expect(statSync(run_.fullText(saved)).mode & 0o777).toBe(0o600);

  // Pi cut these already, so the numbers come from the whole output.
  for (const cut of [failed, stopped]) {
    expect(cut).toContain("(3,000 lines, 13.6 KB)");
    expect(cut).toContain("[Lines 1-50]\n1\n2\n");
    expect(cut).toContain("[Lines 2951-3000]\n2951\n");
    expect(cut).not.toContain("[Showing");
    expect(run_.fullText(cut)).toStartWith(run_.dir);
    expect(await readFile(run_.fullText(cut), "utf8")).toBe(
      lines(3000, String),
    );
  }
  expect(failed.endsWith("Command exited with code 3")).toBe(true);
  expect(stopped.endsWith("Command timed out after 0.3 seconds")).toBe(true);

  expect(stoppedSmall).toContain("[Lines 551-600]");
  expect(stoppedSmall.endsWith("Command timed out after 0.3 seconds")).toBe(
    true,
  );
  expect(await readFile(run_.fullText(stoppedSmall), "utf8")).toStartWith(
    lines(600, String),
  );

  // What a command prints is only text.
  expect(run_.fullText(lying)).toStartWith(run_.dir);
  expect(await readFile(run_.fullText(lying), "utf8")).toContain(
    "Full output: /etc/hostname",
  );
  expect(existsSync("/etc/hostname")).toBe(true);

  expect(rtk).toContain("[Line 101]\n[full output: rtk recall 36365b69]");

  expect(run_.saved()).toHaveLength(6);
  await run_.finish();
  await until("the files are gone", () => run_.saved().length === 0);
}, 60_000);

test("large files are cut, except skills, and lines that the agent asked for", async () => {
  const run_ = await run(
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
}, 60_000);

test("a script gets everything, and what it prints is cut", async () => {
  const script = (code: string): ToolCall => ({
    tool: "codemode",
    input: { code },
  });
  const run_ = await run(
    [
      script(
        `const r = await tools.bash({ command: "seq 1 3000" }); text(r.output.split("\\n").length); const f = await tools.read({ path: "long.txt" }); text(f.length > 10000)`,
      ),
      script(
        `text(Array.from({ length: 500 }, (_, i) => "row " + (i + 1)).join("\\n"))`,
      ),
      // Pi cuts this one, and saves it.
      script(
        `text(Array.from({ length: 9000 }, (_, i) => "row " + (i + 1)).join("\\n"))`,
      ),
    ],
    { files: { "long.txt": lines(1500) }, mcp: true },
  );
  expect(run_.tools).toContain("codemode");
  const [gets, prints, cut] = run_.results as [string, string, string];
  expect(gets).toContain("3001");
  expect(gets).toContain("true");
  expect(gets).not.toContain("too long");
  for (const [result, count] of [
    [prints, 500],
    [cut, 9000],
  ] as const) {
    expect(result).toStartWith("Script completed\nWall time ");
    expect(result).toContain("[Lines 1-50]\nrow 1\nrow 2\n");
    expect(result).toContain(`\nrow ${count}\n`);
    expect(result).toContain("Do not run the script again");
    expect(run_.fullText(result)).toStartWith(run_.dir);
    expect(await readFile(run_.fullText(result), "utf8")).toContain(
      `row ${count / 2}\n`,
    );
  }
  expect(cut).toContain(`[Lines 8951-9000]`);
  await run_.finish();
}, 60_000);

test("searches are cut without lines of .env files, also those that Pi stopped", async () => {
  const grep = (input: object): ToolCall => ({
    tool: "grep",
    input: { pattern: "needle", ...input },
  });
  const found = lines(400, (n) => `needle ${n}`);
  const run_ = await run(
    [
      grep({ path: "few" }),
      grep({ limit: 1000 }),
      grep({ limit: 380 }),
      { tool: "find", input: { pattern: "*.log", path: "many" } },
      { tool: "ls", input: { path: "many" } },
    ],
    {
      settings: { shell: false },
      files: {
        ".ignore": ".atelier/\n",
        "few/a.txt": lines(3, (n) => `needle ${n}`),
        "src/found.txt": found,
        "src/.env": "SECRET=needle-in-env\n",
        ...Object.fromEntries(
          Array.from({ length: 400 }, (_, i) => [`many/${i}.log`, ""]),
        ),
      },
    },
  );
  const [few, all, stopped, names, listed] = run_.results as [
    string,
    string,
    string,
    string,
    string,
  ];
  expect(few).not.toContain("too long");
  expect(all).toContain("This output is too long (403 lines, ");
  expect(all).toContain("src/found.txt:1: needle 1\n");
  expect(all).not.toContain("too long (more than");
  // Pi stopped after 380 matches in no fixed order, so the one in the .env file can be among them.
  expect(stopped).toMatch(
    /This output is too long \(more than (379|380) lines, /,
  );
  expect(stopped).toContain("Atelier does not have the rest. Search for less");
  for (const result of [all, stopped]) {
    expect(result).not.toContain("needle-in-env");
    const text = await readFile(run_.fullText(result), "utf8");
    expect(text).toContain("needle 300\n");
    expect(text).not.toContain("needle-in-env");
    expect(text).not.toContain("limit reached");
  }
  for (const result of [names, listed]) {
    expect(result).toContain("This output is too long (400 lines, ");
  }
  await run_.finish();
  await until("the files are gone", () => run_.saved().length === 0);
}, 60_000);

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
  const store = createSavedOutputs(web.dir, async () => {});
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
  expect(statSync(shared).mode & 0o777).toBe(0o700);

  await web.instance.finish("done", "Did one", [first]);
  await until("its own output is gone", () => !existsSync(ofFirst));
  expect([shared, ofSecond].map((d) => existsSync(d))).toEqual([true, true]);
  // What is produced now has one owner.
  const later = await web.keep();
  expect(await readFile(join(later, "owner.json"), "utf8")).toContain(
    `"tasks":["${second}"]`,
  );

  const { id } = (await web.instance.call("ask", {
    taskIds: [second],
    request: { title: "Price", text: "Which?", options: [] },
  })) as { readonly id: string };
  await web.stopWeb();
  const ended = await web.ownedBy(first);
  await web.startWeb();
  await web.untilLater("the restart is cleaned up", () => !existsSync(ended));
  expect([shared, ofSecond, later].map((d) => existsSync(d))).toEqual([
    true,
    true,
    true,
  ]);

  await web.user.askUser.reply("questions", id, { selected: [], text: "10" });
  await web.untilLater("the answer", () => web.instance.has("answered"));
  await web.instance.finish("failed", "Not possible", [second]);
  await until("all are gone", () =>
    [shared, ofSecond, later].every((d) => !existsSync(d)),
  );
}, 60_000);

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
  await until("the output of the gone agent", () => !existsSync(noTask));
  expect(existsSync(shared)).toBe(true);
  // Another controller gets the tasks, and they end there.
  const next = web.connect();
  const instance = await next.instance();
  await until("both tasks", () => instance.taskIds().length === 2);
  expect(existsSync(shared)).toBe(true);
  await instance.finish("done", "Did it");
  await until("all are gone", () => !existsSync(shared));
}, 60_000);

test("a changed limit applies to the next task without a restart", async () => {
  const run_ = await run([bash("seq 1 40")], {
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
}, 60_000);
