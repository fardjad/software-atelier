/** The handoff to recovery happens only once no program from before it can write. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { commandNameOf } from "../src/model/index.ts";
import type { ExecutablePlan } from "../src/playbooks/hyperagentic/model/plans/index.ts";
import { machineFolder } from "./support/allowed-extensions.ts";
import { runHere } from "./support/program.ts";
import { openAsSam } from "./support/signed-in.ts";
import { appOfSam } from "./support/web-app.ts";

const ROOT = join(import.meta.dir, "..");
const dirs: string[] = [];
const processes: Bun.Subprocess[] = [];
afterEach(async () => {
  for (const child of processes.splice(0)) child.kill("SIGKILL");
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/**
 * A copy of the program that a test can change, so that a watching web app loads it again. As
 * `controller`, it stands for a controller whose agent runs the handoff.
 */
const program = `
import { startCli } from ${JSON.stringify(join(ROOT, "src", "cli.ts"))};
import { trialMachine } from ${JSON.stringify(join(ROOT, "scripts", "trial-machine.ts"))};
import { EMBEDDED_PLAYBOOK_BUNDLES } from ${JSON.stringify(join(ROOT, "src", "playbooks", "index.ts"))};
import { runHere } from "./support/program.ts";

if (process.argv[2] === "controller") {
  const child = Bun.spawnSync([process.execPath, import.meta.path, "recovery", "activate"]);
  console.log(child.exitCode + " " + child.stderr.toString());
  process.exit(0);
}
await startCli(Bun.argv.slice(2), {
  playbooks: EMBEDDED_PLAYBOOK_BUNDLES,
  machine: trialMachine(${JSON.stringify(machineFolder)}),
});
`;

/** A project whose workspace an earlier version used, and a plan with two steps. */
async function setup() {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "atelier-cutover-")),
  );
  dirs.push(base);
  const bin = join(base, "program", "src", "bin.ts");
  await mkdir(join(base, "program", "src"), { recursive: true });
  await Bun.write(
    join(base, "program", "package.json"),
    '{"name":"software-atelier","type":"module"}',
  );
  await Bun.write(bin, program);
  const project = join(base, "project");
  const dir = join(project, ".atelier");

  const events = new InMemoryEventBus();
  const useCases = openAsSam(dir, events, { origin: "browser" });
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const marker = join(dir, ".local", "recovery.json");
  // A new workspace has recovery from the start, and one from before has not.
  expect(existsSync(marker)).toBe(true);
  await rm(marker);
  const { app } = await appOfSam({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  await useCases.saveRecord.upsertRecord("plan", {
    title: "P",
    steps: [
      { id: "first", title: "First" },
      { id: "next", title: "Next", dependsOn: ["first"] },
    ],
  });
  const executed = await app.request(
    "/api/initiatives/a/playbooks/hyperagentic/plan/execute",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    },
  );
  expect(executed.status).toBe(201);
  expect(existsSync(marker)).toBe(false);

  /** Runs the program and waits for it. */
  const atelier = async (...args: readonly string[]) => {
    const child = Bun.spawn([process.execPath, bin, ...args], {
      cwd: project,
      stdout: "pipe",
      stderr: "pipe",
    });
    processes.push(child);
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { out, err, code };
  };

  /** Starts a process that keeps running, and collects what it prints. */
  const start = (args: readonly string[], options: readonly string[] = []) => {
    const child = Bun.spawn([process.execPath, ...options, bin, ...args], {
      cwd: project,
      stdout: "pipe",
      stderr: "pipe",
    });
    processes.push(child);
    let output = "";
    const collect = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) output += decoder.decode(chunk);
    };
    void collect(child.stdout);
    void collect(child.stderr);
    return { child, output: () => output };
  };

  const claim = async (agent: string) => {
    const { out, err, code } = await runHere(
      ["listen", "--agent", agent, "--initiative", "a", "--once"],
      { cwd: project },
    );
    expect([code, err]).toEqual([0, ""]);
    return JSON.parse(out) as {
      readonly claimId: string;
      readonly tasks: ReadonlyArray<{ readonly id: string }>;
    };
  };

  /** An agent of your own gets all steps at once, and finishes them one by one. */
  const finish = (claimed: Awaited<ReturnType<typeof claim>>, at = 0) =>
    runHere(
      [
        ...["finish", claimed.tasks[at]?.id ?? "", "--claim", claimed.claimId],
        ...["--as", "done", "--summary", "Done"],
      ],
      { cwd: project },
    );

  const statusOf = async (id: string) => {
    const plan = await useCases.readContent.getRecord("plan", "default");
    const data = plan?.data as unknown as ExecutablePlan;
    return data.steps.find((s) => s.id === id)?.status;
  };

  return {
    dir,
    bin,
    marker,
    useCases,
    atelier,
    start,
    claim,
    finish,
    statusOf,
  };
}

async function until(done: () => boolean | Promise<boolean>) {
  const end = Date.now() + 20_000;
  while (!(await done())) {
    if (Date.now() > end) throw new Error("It did not happen in time.");
    await Bun.sleep(5);
  }
}

async function freePort() {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = server.port ?? 0;
  await server.stop(true);
  return port;
}

const answers = (port: number) =>
  fetch(`http://localhost:${port}/api/web-app`).then(
    (r) => r.ok,
    () => false,
  );

const count = (text: string, part: string) => text.split(part).length - 1;

describe.skipIf(process.platform === "win32")("the handoff", () => {
  test("comes after a reload, loses no claim, and the next step runs with recovery", async () => {
    const t = await setup();
    const port = await freePort();
    const serve = ["serve", "--port", String(port)];
    const web = t.start(serve, ["--watch"]);
    await until(() => answers(port));
    // The implementing task with the step after it, and a task of a built-in agent.
    const implementing = await t.claim("claude-code");
    expect(implementing.tasks).toHaveLength(2);
    const listener = t.start([
      ...["listen", "--agent", "waiting", "--initiative", "a"],
      ...["--role", "hyperagentic.researcher"],
    ]);
    await until(async () =>
      (await t.useCases.manageExternalAgents.listExternalAgents()).some(
        (a) => commandNameOf(a.id) === "waiting",
      ),
    );
    const message = await t.useCases.claimTasks.startMessage("Look", 60_000, {
      agent: "hyperagentic.implementer",
      instance: "instance-1",
    });

    // The reload alone keeps the way of saving.
    await Bun.write(t.bin, `${program}\n// Changed.\n`);
    await until(() => count(web.output(), "Atelier running") === 2);
    await until(() => answers(port));
    expect(existsSync(t.marker)).toBe(false);

    const finished = await t.finish(implementing);
    expect([finished.code, finished.err]).toEqual([0, ""]);
    expect(await t.statusOf("first")).toBe("done");

    const handoff = t.start(["recovery", "activate", "--stop"]);
    await until(() => handoff.output().includes("Waiting for the built-in"));
    // No new work, and nothing is stopped while a built-in agent works.
    expect(await t.useCases.claimTasks.claimNext()).toBeNull();
    expect(existsSync(t.marker)).toBe(false);
    expect(await answers(port)).toBe(true);

    await t.useCases.finishTasks.finish({
      taskIds: message.tasks.map((task) => task.id),
      claimId: message.claimId,
      result: "done",
      summary: "Done",
    });
    expect(await handoff.child.exited).toBe(0);
    expect(handoff.output()).toContain("Recovery is active.");
    expect(handoff.output()).toContain("atelier serve");
    expect(handoff.output()).toContain("atelier listen");
    expect(existsSync(t.marker)).toBe(true);
    await web.child.exited;
    await listener.child.exited;
    expect(await answers(port)).toBe(false);

    t.start(serve);
    await until(() => answers(port));
    // The claim of the steps survived the restart, and the next step runs with recovery.
    expect((await t.finish(implementing, 1)).code).toBe(0);
    expect(await t.statusOf("next")).toBe("done");
    // Recovery saved it: the number of finished changes exists now.
    expect(existsSync(join(t.dir, ".local", "generation"))).toBe(true);
    // The first step was finished once, and takes no second result.
    expect((await t.finish(implementing)).code).not.toBe(0);
    // And new work can be claimed again.
    await t.useCases.sendSignal.send({
      tasks: [{ action: "x", message: "More" }],
    });
    expect((await t.finish(await t.claim("claude-code"))).code).toBe(0);
  }, 90_000);

  test("accounts for every process of the workspace before recovery starts", async () => {
    const t = await setup();
    const port = await freePort();
    const web = t.start(["serve", "--port", String(port)], ["--watch"]);
    const listener = t.start([
      ...["listen", "--agent", "waiting", "--initiative", "a"],
      ...["--role", "hyperagentic.researcher"],
    ]);
    // Of another workspace, so it does not matter.
    const elsewhere = t.start([
      ...["listen", "--agent", "other", "--initiative", "a"],
      ...["--workspace", "../elsewhere"],
    ]);
    await until(() => answers(port));
    await until(async () =>
      (await t.useCases.manageExternalAgents.listExternalAgents()).some(
        (a) => commandNameOf(a.id) === "waiting",
      ),
    );

    const refused = await t.atelier("recovery", "activate");
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`${web.child.pid}  atelier serve`);
    expect(refused.err).toContain(`${listener.child.pid}  atelier listen`);
    expect(refused.err).not.toContain(`${elsewhere.child.pid}`);

    const inside = await t.atelier("controller");
    expect(inside.out).toStartWith("1 A controller started this command");
    expect(existsSync(t.marker)).toBe(false);

    // A web app that starts while another process runs does not turn it on. A workspace has only
    // one web app, so the first one stops before.
    // A watching process does not end on SIGTERM.
    web.child.kill("SIGKILL");
    await web.child.exited;
    const second = String(await freePort());
    const early = t.start(["serve", "--port", second]);
    await until(() => answers(Number(second)));
    expect(early.output()).toContain("recovery activate");
    expect(existsSync(t.marker)).toBe(false);

    for (const each of [listener, early]) {
      each.child.kill();
      await each.child.exited;
    }
    t.start(["serve", "--port", second]);
    await until(() => answers(Number(second)));
    expect(existsSync(t.marker)).toBe(true);
  }, 60_000);

  test("needs no web app, and stops an earlier one only with --stop", async () => {
    const t = await setup();
    // A web app from a version before: it has nothing that a command could ask.
    const earlier = join(dirname(t.bin), "cli.ts");
    await Bun.write(
      earlier,
      'Bun.serve({ port: 0, fetch: () => new Response("", { status: 404 }) });\nconsole.log("running");',
    );
    const web = Bun.spawn([process.execPath, earlier, "serve"], {
      cwd: dirname(t.dir),
      stdout: "pipe",
    });
    processes.push(web);
    await web.stdout.getReader().read();

    const refused = await t.atelier("recovery", "activate");
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`${web.pid}  atelier serve`);
    expect(web.exitCode).toBe(null);
    expect(existsSync(t.marker)).toBe(false);

    const done = await t.atelier("recovery", "activate", "--stop");
    expect(done.code).toBe(0);
    expect(done.out).toContain("Recovery is active.");
    await web.exited;
    expect(existsSync(t.marker)).toBe(true);
  }, 60_000);
});
