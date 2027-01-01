import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { WorkspaceLock } from "../src/infrastructure/adapters/persistence/workspace-lock.ts";
import type { Signal } from "../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { testProgram } from "./support/allowed-extensions.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { asSam } from "./support/signed-in.ts";
import { appOfSam, closeWebApps, webAppFor } from "./support/web-app.ts";

const dirs: string[] = [];

afterEach(async () => {
  await closeWebApps();
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function openWorkspace(dir: string) {
  const repo = new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES);
  const events = new InMemoryEventBus();
  const useCases = asSam(dir, createTestUseCases(repo, events));
  return { dir, repo, events, useCases };
}

async function makeWorkspace() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-concurrency-"));
  dirs.push(dir);
  const ws = openWorkspace(dir);
  await ws.useCases.manageInitiatives.createInitiative({
    title: "Test",
    goal: "Concurrency",
  });
  return ws;
}

async function cli(dir: string, ...args: string[]) {
  await webAppFor(dir);
  const proc = Bun.spawn(
    [process.execPath, ...testProgram(...args, "--workspace", dir)],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

const target = { kind: "page", id: "p", label: "P" } as const;
const signalInput = {
  tasks: [{ action: "comment", message: "Fix this" }],
} as const;
const pageInput = {
  slug: "p",
  phase: "discover",
  title: "P",
  summary: "",
} as const;

describe("signal claims", () => {
  test("an abandoned claim is offered again and the old agent cannot complete it", async () => {
    const { useCases } = await makeWorkspace();
    const { id } = await useCases.sendSignal.send(signalInput);

    const first = await useCases.claimTasks.claimNext(undefined, 400);
    expect(first?.signal.id).toBe(id);
    expect(await useCases.claimTasks.claimNext()).toBeNull();

    await Bun.sleep(450);
    const second = await useCases.claimTasks.claimNext();
    expect(second?.signal.id).toBe(id);
    expect(second?.signal.claimId).not.toBe(first?.signal.claimId as string);
    expect(second?.signal.claimedAt).toBe(first?.signal.claimedAt as string);

    await expect(
      useCases.finishTasks.finishSignal(id, "late", first?.signal.claimId),
    ).rejects.toThrow("no longer valid");
    const done = await useCases.finishTasks.finishSignal(
      id,
      "done",
      second?.signal.claimId,
    );
    expect(done.status).toBe("done");
    expect(done.summary).toBe("done");
  });

  test("renewing keeps a claim, releasing returns it, and finishing still works without a claim", async () => {
    const { useCases } = await makeWorkspace();
    const { id } = await useCases.sendSignal.send(signalInput);
    const first = await useCases.claimTasks.claimNext(undefined, 20);
    await useCases.claimTasks.renew(id, first?.signal.claimId as string);
    await Bun.sleep(40);
    expect(await useCases.claimTasks.claimNext()).toBeNull();

    await useCases.claimTasks.release(id);
    await expect(
      useCases.claimTasks.renew(id, first?.signal.claimId as string),
    ).rejects.toThrow("no longer valid");
    expect((await useCases.claimTasks.claimNext())?.signal.id).toBe(id);
    expect((await useCases.finishTasks.finishSignal(id, "ok")).status).toBe(
      "done",
    );
    await expect(useCases.claimTasks.release(id)).rejects.toThrow(
      "already done",
    );
  });

  test("nobody changes a signal through the address of another initiative", async () => {
    const { dir, repo, events, useCases } = await makeWorkspace();
    const { id: here } = await useCases.manageInitiatives.getInitiative();
    const { id: ready } = await useCases.sendSignal.send(signalInput);
    const { id: running } = await useCases.sendSignal.send(signalInput);
    const { id: failed } = await useCases.sendSignal.send(signalInput);
    const end = async (id: string, result: "failed" | null) => {
      const claimed = await useCases.claimTasks.claimNext();
      expect(claimed?.signal.id).toBe(id);
      if (!claimed || !result) return;
      await useCases.finishTasks.finish({
        taskIds: claimed.tasks.map((t) => t.id),
        claimId: claimed.claimId,
        result,
        summary: "No",
      });
    };
    // They are claimed in their order, so the first one goes back afterwards.
    await end(ready, null);
    await end(running, null);
    await end(failed, "failed");
    await useCases.claimTasks.release(ready);
    const other = await useCases.manageInitiatives.createInitiative({
      title: "Other",
      goal: "",
    });
    const { app } = await appOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const post = (initiative: string, path: string, body = {}) =>
      app.request(`/api/initiatives/${initiative}/signals/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    const before = await repo.listSignals();
    const agent = { taskId: `${ready}.1`, agent: "hyperagentic.editor" };
    for (const [path, body] of [
      [`${ready}/cancel`],
      [`${ready}/agent`, agent],
      [`${running}/release`],
      [`${failed}/send-again`],
    ] as const) {
      const refused = await post(other.id, path, body);
      expect(refused.ok).toBe(false);
      expect(((await refused.json()) as { error: string }).error).toContain(
        "does not belong to this initiative",
      );
    }
    expect(await repo.listSignals()).toEqual(before);

    for (const [path, body] of [
      [`${ready}/agent`, agent],
      [`${ready}/cancel`],
      [`${running}/release`],
      [`${failed}/send-again`],
    ] as const) {
      expect((await post(here, path, body)).ok).toBe(true);
    }
  });

  test("without a claim, the CLI finishes and releases only what is in the initiative", async () => {
    const { dir, useCases } = await makeWorkspace();
    const { id: here } = await useCases.manageInitiatives.getInitiative();
    const { id } = await useCases.sendSignal.send(signalInput);
    const claimed = await useCases.claimTasks.claimNext();
    await useCases.manageInitiatives.createInitiative({
      title: "Other",
      goal: "",
    });
    const release = ["signal", "release", id];
    const finish = ["signal", "finish", id, "--summary", "Done"];
    for (const args of [release, finish]) {
      const refused = await cli(dir, ...args);
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain("does not belong to this initiative");
    }
    const named = ["--initiative", here];
    expect((await cli(dir, ...release, ...named)).code).toBe(0);
    expect((await cli(dir, ...finish, ...named)).code).toBe(0);
    // The claim is enough.
    const again = await useCases.contentChanges.inInitiative(here, () =>
      useCases.sendSignal.send(signalInput),
    );
    const next = await useCases.claimTasks.claimNext();
    expect(next?.signal.id).toBe(again.id);
    expect(next?.claimId).not.toBe(claimed?.claimId);
    const claim = ["--claim", next?.claimId ?? ""];
    const args = ["signal", "finish", again.id, "--summary", "Done", ...claim];
    expect((await cli(dir, ...args)).code).toBe(0);
  }, 20_000);

  test("listeners in separate processes never claim the same signal", async () => {
    const { dir, useCases } = await makeWorkspace();
    const { id } = await useCases.manageInitiatives.getInitiative();
    const listeners = Array.from({ length: 4 }, () =>
      cli(dir, "listen", "--agent", "tester", "--initiative", id, "--once"),
    );
    const emitted = await Promise.all(
      Array.from({ length: 4 }, () => useCases.sendSignal.send(signalInput)),
    );
    const claimed = (await Promise.all(listeners)).map(
      (r) => (JSON.parse(r.stdout) as Signal).id,
    );
    expect(claimed.sort()).toEqual(emitted.map((s) => s.id).sort());
  }, 20_000);
});

describe("concurrent writes", () => {
  test("comments added while signals are finished are kept", async () => {
    const { dir, useCases } = await makeWorkspace();
    const other = openWorkspace(dir).useCases;
    const { id } = await useCases.sendSignal.send(signalInput);
    const added = await Promise.all([
      ...Array.from({ length: 15 }, (_, i) =>
        (i % 2 ? useCases : other).comments.addComment({
          phase: "discover",
          target,
          body: `Comment ${i}`,
        }),
      ),
      other.finishTasks.finishSignal(id, "done"),
    ]);
    const kept = new Set(
      (await useCases.readSnapshot.getSnapshot()).comments.map((c) => c.id),
    );
    for (const item of added.slice(0, 15)) expect(kept.has(item.id)).toBe(true);
  });

  test("patches from separate processes are all applied", async () => {
    const { dir, useCases } = await makeWorkspace();
    const names = ["a", "b", "c", "d", "e"];
    await useCases.savePage.upsertPage({
      ...pageInput,
      body: names.map((n) => `todo-${n}`).join("\n\n"),
    });
    const results = await Promise.all(
      names.map((n) =>
        cli(
          dir,
          "page",
          "patch",
          "p",
          "--find",
          `todo-${n}`,
          "--replace",
          `done-${n}`,
        ),
      ),
    );
    expect(results.map((r) => r.code)).toEqual([0, 0, 0, 0, 0]);
    expect((await useCases.readContent.getPage("p"))?.body).toBe(
      names.map((n) => `done-${n}`).join("\n\n"),
    );
  }, 20_000);

  test("a write based on an old revision is rejected and saves nothing", async () => {
    const { dir, useCases } = await makeWorkspace();
    await useCases.savePage.upsertPage({ ...pageInput, body: "one" });
    const read = await useCases.readContent.getPage("p");
    const ifRevision = read?.revision as string;
    const saved = await useCases.savePage.upsertPage({
      ...pageInput,
      body: "two",
      ifRevision,
    });
    expect((await useCases.readContent.getPage("p"))?.revision).toBe(
      saved.revision as string,
    );

    await expect(
      useCases.savePage.upsertPage({ ...pageInput, body: "lost", ifRevision }),
    ).rejects.toThrow("changed since revision");
    const viaCli = await cli(
      dir,
      "page",
      "patch",
      "p",
      "--find",
      "two",
      "--replace",
      "lost",
      "--if-revision",
      ifRevision,
    );
    expect(viaCli.code).not.toBe(0);
    expect((await useCases.readContent.getPage("p"))?.body).toBe("two");

    const rec = await useCases.saveRecord.upsertRecord("glossary", {
      id: "t",
      term: "T",
      definition: "one",
    });
    await useCases.saveRecord.upsertRecord("glossary", {
      id: "t",
      term: "T",
      definition: "two",
    });
    await expect(
      useCases.saveRecord.upsertRecord(
        "glossary",
        { id: "t", term: "T", definition: "lost" },
        "t",
        { ifRevision: rec.revision as string },
      ),
    ).rejects.toThrow("changed since revision");

    await useCases.savePage.deletePage("p");
    await expect(
      useCases.savePage.upsertPage({
        ...pageInput,
        body: "back",
        ifRevision: saved.revision as string,
      }),
    ).rejects.toThrow("no longer exists");
  }, 20_000);

  test("the HTTP API answers 409 with the current revision", async () => {
    const { dir, events, useCases } = await makeWorkspace();
    const { app } = await appOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const page = await useCases.savePage.upsertPage({
      ...pageInput,
      body: "one",
    });
    const save = (revision: string, body: string) =>
      app.request("/api/initiatives/test/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "If-Match": revision },
        body: JSON.stringify({ ...pageInput, body }),
      });
    expect((await save(page.revision as string, "two")).status).toBe(200);
    const conflict = await save(page.revision as string, "three");
    expect(conflict.status).toBe(409);
    expect(
      ((await conflict.json()) as { currentRevision: string }).currentRevision,
    ).toBe((await useCases.readContent.getPage("p"))?.revision as string);
  });

  test("the lock is released when its holder is killed, and saves leave no temporary files", async () => {
    const { dir, useCases } = await makeWorkspace();
    const path = join(dir, ".local", "write.lock");
    const holder = Bun.spawn(
      [
        process.execPath,
        "-e",
        `import { WorkspaceLock } from "${import.meta.dir}/../src/infrastructure/adapters/persistence/workspace-lock.ts";
         await new WorkspaceLock(${JSON.stringify(path)}).run(async () => { console.log("held"); await Bun.sleep(60000); });`,
      ],
      { stdout: "pipe" },
    );
    await holder.stdout.getReader().read();
    await expect(
      new WorkspaceLock(path, 50).run(async () => {}),
    ).rejects.toThrow("Timed out");
    holder.kill("SIGKILL");
    await holder.exited;
    await useCases.savePage.upsertPage({ ...pageInput, body: "after crash" });

    const files = await readdir(dir, { recursive: true });
    expect(files.filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});
