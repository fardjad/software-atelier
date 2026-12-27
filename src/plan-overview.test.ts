import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import {
  overviewText,
  relatedSources,
  resultText,
} from "./application/source-overview.ts";
import { GitChangeTracker } from "./infrastructure/changes/git-change-tracker.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import type { SourceOverview } from "./model/index.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

const dirs: string[] = [];
afterEach(async () => {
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
async function setup({ inGit = true } = {}) {
  const project = await mkdtemp(join(tmpdir(), "atelier-overview-"));
  dirs.push(project);
  const write = (path: string, text: string) =>
    Bun.write(join(project, path), text);
  await write("src/old.ts", "one\n");
  await write(".gitignore", "ignored/\n.atelier/.local/\n");
  if (inGit) {
    await git(project, "init", "-q");
    await git(project, "add", "-A");
    await git(project, "commit", "-q", "-m", "Start");
  }
  const workspace = join(project, ".atelier");
  await mkdir(workspace);
  const service = new AtelierService(
    new FilesystemWorkspaceRepository(workspace, BUILTIN_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    {
      playbooks: BUILTIN_PLAYBOOK_BUNDLES,
      changes: new GitChangeTracker(workspace),
    },
  );
  await service.ensureInitialized("A");
  await service.upsertRecord("plan", {
    title: "P",
    steps: [
      { id: "a", title: "First" },
      { id: "b", title: "Second", dependsOn: ["a"] },
      { id: "c", title: "Third", dependsOn: ["b"] },
      { id: "x", title: "Unrelated" },
    ],
  });
  const send = (...ids: readonly string[]) =>
    service.emitSignal({
      mode: "batch",
      items: ids.map((id) => ({
        action: "execute-plan",
        phase: "plan",
        source: { kind: "plan-step", id },
        message: `Do ${id}`,
      })),
    });
  const claim = async () => {
    const work = await service.claimNextPendingSignal();
    if (!work) throw new Error("Nothing to claim");
    const finish = (index: number, summary: string, next?: string) =>
      service.finishTasks({
        taskIds: [work.items[index]?.taskId ?? ""],
        claimId: work.signal.tasks?.[index]?.claimId ?? "",
        result: "done",
        summary,
        ...(next ? { next } : {}),
      });
    return { ...work, finish };
  };
  const step = async (id: string): Promise<SourceOverview> => {
    const found = (await service.listSourceOverview()).find((s) => s.id === id);
    if (!found) throw new Error(`No step ${id}`);
    return found;
  };
  return { project, service, write, send, claim, step };
}

describe("the work of others", () => {
  test("a change in the second in which the task started is found", async () => {
    const { write, send, claim, step } = await setup();
    await send("a");
    await Bun.sleep(1000 - (Date.now() % 1000));
    // Same length and same second, so only the content differs.
    await write("src/old.ts", "two\n");
    const first = await claim();
    await write("src/old.ts", "six\n");
    await Bun.sleep(1000 - (Date.now() % 1000));
    await first.finish(0, "Done");
    expect((await step("a")).result?.changes?.files).toEqual(["src/old.ts"]);
  });

  test("the next agent gets the result, and one line for other steps", async () => {
    const { project, service, write, send, claim, step } = await setup();
    await send("a");
    const first = await claim();
    expect(first.items[0]?.context).toBeUndefined();
    await write("src/old.ts", "two\n");
    await write("src/new file.ts", "new\n");
    await write("ignored/big.log", "log\n");
    await service.upsertRecord(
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
    const context = second.items[0]?.context ?? "";
    expect(context).toContain("Built the first part");
    expect(context).toContain("For the next agent: Call it with care");
    expect(context).toContain("todo c: Third");
    expect(context).not.toContain("Unrelated");
    expect((await step("b")).status).toBe("running");
  });

  test("changes can be opened for a step or for one file", async () => {
    const { service, write, send, claim, step } = await setup();
    await send("a", "b");
    const work = await claim();
    await write("src/old.ts", "two\n");
    await work.finish(0, "First");
    await write("src/other.ts", "three\n");
    await work.finish(1, "Second");

    const a = await step("a");
    const all = await service.readSourceChanges(a);
    expect(all).toContain("+two");
    expect(all?.length).toBe(a.result?.changes?.size ?? -1);
    // Each result covers only what changed after the one before it.
    const b = await step("b");
    expect(b.result?.changes?.files).toEqual(["src/other.ts"]);
    expect(await service.readSourceChanges(b, "src/other.ts")).toContain(
      "+three",
    );
    expect(await service.readSourceChanges(b, "src/old.ts")).toBe("");
    expect(await service.readSourceChanges(await step("x"))).toBeNull();
  });

  test("dotenv files and the repository of the project are left alone", async () => {
    const { project, service, write, send, claim, step } = await setup();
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
    expect(await service.readSourceChanges(a)).not.toContain("SECRET");
  });

  test("a project without Git still shows changed pages and records", async () => {
    const { service, write, send, claim, step } = await setup({ inGit: false });
    await send("a");
    const work = await claim();
    await write("src/old.ts", "two\n");
    await service.upsertPage({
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

  test("what the next agent gets is limited", async () => {
    const { send, claim, step } = await setup();
    await send("a");
    const work = await claim();
    await expect(work.finish(0, "Done", "x".repeat(1001))).rejects.toThrow(
      "at most 1000 characters",
    );
    expect((await step("a")).status).toBe("running");
  });

  test("the overview of twenty finished steps stays under 4 KB", () => {
    const sources = Array.from({ length: 20 }, (_, i): SourceOverview => {
      const files = Array.from(
        { length: 12 },
        (_, n) => `src/infrastructure/some/long/folder/file-${i}-${n}.ts`,
      );
      return {
        id: `step-with-a-long-name-${i}`,
        title: `Step ${i} with a title that takes a whole line in the browser`,
        status: "done",
        dependsOn: i > 0 ? [`step-with-a-long-name-${i - 1}`] : [],
        result: {
          summary: "s".repeat(700),
          next: "n".repeat(500),
          changes: { files, fileCount: 12, artifacts: [], size: 54_321 },
        },
      };
    });
    const text = overviewText(sources);
    expect(text.split("\n")).toHaveLength(20);
    expect(text.length).toBeLessThan(4000);
    expect(text).toContain("result 1.2 KB | changes 54 KB");
    const last = sources.at(-1) as SourceOverview;
    expect(relatedSources(last, sources)).toHaveLength(19);
    expect(resultText(last)).toContain("n".repeat(500));
  });
});
