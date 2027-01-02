import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rename, rm, symlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitChangeTracker } from "../../src/infrastructure/adapters/changes/git-change-tracker.ts";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import type { OriginOverview } from "../../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { cleanUpAgents } from "../support/agent-harness.ts";
import { createTestUseCases, type UseCases } from "../support/atelier.ts";
import { closeServers } from "../support/server.ts";

afterEach(cleanUpAgents);

const dirs: string[] = [];
afterEach(async () => {
  await closeServers();
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function git(cwd: string, ...args: string[]) {
  const run = Bun.spawn(
    ["git", "-c", "user.name=T", "-c", "user.email=t@example.com", ...args],
    { cwd, stdout: "pipe", stderr: "pipe" },
  );
  const out = await new Response(run.stdout).text();
  if ((await run.exited) !== 0) throw new Error(`git ${args.join(" ")}`);
  return out;
}

/** A project with a workspace in it, and a plan where b needs a, and c needs b. */
async function setup({ inGit = true, below = "", linked = false } = {}) {
  let project = await mkdtemp(join(tmpdir(), "atelier-overview-"));
  dirs.push(project);
  if (linked) {
    const link = `${project}-link`;
    await symlink(project, link, "junction");
    dirs.unshift(link);
    project = link;
  }
  const write = (path: string, text: string) =>
    Bun.write(join(project, path), text);
  await write("src/old.ts", "one\n");
  await write(".gitignore", "ignored/\n.atelier/.local/\n");
  if (inGit) {
    await git(project, "init", "-q");
    await git(project, "add", "-A");
    await git(project, "commit", "-q", "-m", "Start");
  }
  const workspace = join(project, below, ".atelier");
  await mkdir(workspace, { recursive: true });
  const repo = new FilesystemRepository(workspace, EMBEDDED_PLAYBOOK_BUNDLES);
  const useCases = createTestUseCases(repo, new InMemoryEventBus(), {
    changes: new GitChangeTracker(workspace, repo),
  });
  return { project, write, ...(await withPlan(useCases)) };
}

async function withPlan(useCases: UseCases) {
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  await useCases.saveRecord.upsertRecord("plan", {
    title: "P",
    steps: [
      { id: "a", title: "First" },
      { id: "b", title: "Second", dependsOn: ["a"] },
      { id: "c", title: "Third", dependsOn: ["b"] },
      { id: "x", title: "Unrelated" },
    ],
  });
  const send = (...ids: readonly string[]) =>
    useCases.sendSignal.send({
      tasks: ids.map((id) => ({
        action: "execute-plan",
        phase: "plan",
        origin: { kind: "plan-step", id },
        message: `Do ${id}`,
      })),
    });
  const claim = async () => {
    const work = await useCases.claimTasks.claimNext();
    if (!work) throw new Error("Nothing to claim");
    const finish = (index: number, summary: string, next?: string) =>
      useCases.finishTasks.finish({
        taskIds: [work.tasks[index]?.id ?? ""],
        claimId: work.signal.tasks[index]?.claimId ?? "",
        result: "done",
        summary,
        ...(next ? { next } : {}),
      });
    return { ...work, finish };
  };
  const step = async (id: string): Promise<OriginOverview> => {
    const found = (await useCases.readSignals.listOriginOverview()).find(
      (s) => s.id === id,
    );
    if (!found) throw new Error(`No step ${id}`);
    return found;
  };
  return { useCases, send, claim, step };
}

describe("the work of others", () => {
  test("a new page is no file of the project, also if the workspace is not at its top and behind a link", async () => {
    const { useCases, write, send, claim, step } = await setup({
      below: "parts/one",
      linked: true,
    });
    await send("a");
    const first = await claim();
    await useCases.savePage.upsertPage({
      ...{ slug: "new", phase: "discuss", title: "New", summary: "" },
    });
    await write("src/new.ts", "new\n");
    await first.finish(0, "Done");
    const text = JSON.stringify((await step("a")).result?.changes);
    expect(text).toContain("src/new.ts");
    expect(text).not.toContain("new.md");
  });

  test("a change in the second in which the task started is found", async () => {
    const { project, write, send, claim, step } = await setup();
    await send("a");
    const changes = join(project, ".atelier/.local/agents/changes");
    const file = join(project, "src/old.ts");
    // Git only knows whole seconds. Everything here happens in this one.
    const second = new Date("2026-01-01T10:00:00Z");
    const inThatSecond = (path: string) => utimes(path, second, second);
    await write("src/old.ts", "two\n");
    await inThatSecond(file);
    const first = await claim();
    await inThatSecond(join(changes, "project.index"));
    // The time of the change of the metadata cannot be set, and would show the change as well.
    await git(join(changes, "git"), "config", "core.trustctime", "false");
    // Same length and same second, so only the content differs.
    await write("src/old.ts", "six\n");
    await inThatSecond(file);
    await first.finish(0, "Done");
    expect((await step("a")).result?.changes?.files).toEqual(["src/old.ts"]);
  });

  test("an initiative that gets another id keeps what the task changed in the project", async () => {
    const { project, useCases, write, send, claim, step } = await setup();
    await useCases.saveRecord.upsertRecord("questions", { title: "Q" }, "q1");
    await send("a");
    const first = await claim();
    await write("src/old.ts", "two\n");
    const folder = join(project, ".atelier", "initiatives");
    await rename(join(folder, "a"), join(folder, "b"));
    await first.finish(0, "Done");
    // Nothing else changed, although all records have other paths now.
    expect((await step("a")).result?.changes).toMatchObject({
      files: ["src/old.ts"],
      artifacts: [],
    });
    expect(
      await useCases.readSignals.readOriginChanges(await step("a")),
    ).toContain("+two");
  });

  test("the next agent gets the result, and one line for other steps", async () => {
    const { project, useCases, write, send, claim, step } = await setup();
    await send("a");
    const first = await claim();
    expect(first.tasks[0]?.context).toBeUndefined();
    await write("src/old.ts", "two\n");
    await write("src/new file.ts", "new\n");
    await write("ignored/big.log", "log\n");
    await useCases.saveRecord.upsertRecord(
      "glossary",
      { term: "T", area: "A", definition: "D" },
      "t1",
    );
    // A commit in between changes nothing about the comparison.
    await git(project, "add", "-A", "src");
    await git(project, "commit", "-q", "-m", "Work");
    await first.finish(0, "Built the first part", "Call it with care");

    expect((await step("a")).result).toMatchObject({
      summary: "Built the first part",
      next: "Call it with care",
      changes: {
        files: ["src/new file.ts", "src/old.ts"],
        fileCount: 2,
        artifacts: ["record:glossary:t1"],
      },
    });

    await send("b");
    const second = await claim();
    const context = second.tasks[0]?.context ?? "";
    expect(context).toContain("Built the first part");
    expect(context).toContain("For the next agent: Call it with care");
    expect(context).toContain("todo c: Third");
    expect(context).not.toContain("Unrelated");
    expect((await step("b")).status).toBe("running");
  });

  test("dotenv files and the repository of the project are left alone", async () => {
    const { project, useCases, write, send, claim, step } = await setup();
    await write("deep/.env.local", "SECRET=before\n");
    await git(project, "add", "-f", "deep/.env.local");
    await git(project, "commit", "-q", "-m", "Tracked by mistake");
    const objects = () => git(project, "count-objects");
    const index = () => git(project, "status", "--porcelain");
    await send("a");
    const work = await claim();
    await write("deep/.env.local", "SECRET=after\n");
    await write(".env", "SECRET=new\n");
    await write("prod.env", "SECRET=new\n");
    await write(".ENV.backup", "SECRET=new\n");
    await write("src/env.ts", "export {};\n");
    const before = [await objects(), await index()];
    await work.finish(0, "Done");
    expect([await objects(), await index()]).toEqual(before);
    const a = await step("a");
    expect(a.result?.changes?.files).toEqual(["src/env.ts"]);
    expect(await useCases.readSignals.readOriginChanges(a)).not.toContain(
      "SECRET",
    );
  });

  test("a project without Git still shows changed pages and records", async () => {
    const { useCases, write, send, claim, step } = await setup({
      inGit: false,
    });
    await send("a");
    const work = await claim();
    await write("src/old.ts", "two\n");
    await useCases.savePage.upsertPage({
      slug: "goals",
      phase: "discover",
      title: "Goals",
      summary: "",
      body: "Text",
    });
    await work.finish(0, "Done");
    expect((await step("a")).result?.changes).toMatchObject({
      files: [],
      artifacts: ["page:goals"],
    });
  });
});
