import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { WorkspaceLock } from "./infrastructure/persistence/workspace-lock.ts";
import { createAtelierAppWithExtensions } from "./infrastructure/web/server.ts";
import type { Signal } from "./model/index.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function openWorkspace(dir: string) {
  const repo = new FilesystemWorkspaceRepository(dir, BUILTIN_PLAYBOOK_BUNDLES);
  const events = new InMemoryEventBus();
  const service = new AtelierService(repo, events, {
    playbooks: BUILTIN_PLAYBOOK_BUNDLES,
  });
  return { dir, repo, events, service };
}

async function makeWorkspace() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-concurrency-"));
  dirs.push(dir);
  const ws = openWorkspace(dir);
  await ws.service.ensureInitialized("Test", "Concurrency");
  return ws;
}

async function cli(dir: string, ...args: string[]) {
  const proc = Bun.spawn(
    [process.execPath, "run", "src/bin.ts", ...args, "--workspace", dir],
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
  mode: "single",
  items: [{ action: "comment", message: "Fix this" }],
} as const;
const pageInput = {
  slug: "p",
  phase: "discover",
  title: "P",
  summary: "",
} as const;

describe("signal claims", () => {
  test("an abandoned claim is offered again and the old agent cannot complete it", async () => {
    const { service } = await makeWorkspace();
    const { id } = await service.emitSignal(signalInput);

    const first = await service.claimNextPendingSignal(undefined, 400);
    expect(first?.signal.id).toBe(id);
    expect(await service.claimNextPendingSignal()).toBeNull();

    await Bun.sleep(450);
    const second = await service.claimNextPendingSignal();
    expect(second?.signal.id).toBe(id);
    expect(second?.signal.claimId).not.toBe(first?.signal.claimId as string);
    expect(second?.signal.acknowledgedAt).toBe(
      first?.signal.acknowledgedAt as string,
    );

    await expect(
      service.acknowledgeSignal(id, "late", first?.signal.claimId),
    ).rejects.toThrow("no longer valid");
    const done = await service.acknowledgeSignal(
      id,
      "done",
      second?.signal.claimId,
    );
    expect(done.status).toBe("completed");
    expect(done.agentSummary).toBe("done");
  });

  test("renewing keeps a claim, releasing returns it, and ack still works without a claim", async () => {
    const { service } = await makeWorkspace();
    const { id } = await service.emitSignal(signalInput);
    const first = await service.claimNextPendingSignal(undefined, 20);
    await service.renewSignalClaim(id, first?.signal.claimId as string);
    await Bun.sleep(40);
    expect(await service.claimNextPendingSignal()).toBeNull();

    await service.releaseSignal(id);
    await expect(
      service.renewSignalClaim(id, first?.signal.claimId as string),
    ).rejects.toThrow("no longer valid");
    expect((await service.claimNextPendingSignal())?.signal.id).toBe(id);
    expect((await service.acknowledgeSignal(id, "ok")).status).toBe(
      "completed",
    );
    await expect(service.releaseSignal(id)).rejects.toThrow("completed");
  });

  test("signals stuck from before claims expired are recovered", async () => {
    const { repo, service } = await makeWorkspace();
    const { id } = await service.emitSignal(signalInput);
    const [signal] = await repo.listSignals();
    const stuck: Signal = {
      ...(signal as Signal),
      status: "acknowledged",
      acknowledgedAt: "2020-01-01T00:00:00.000Z",
    };
    await repo.saveSignals([stuck]);
    expect((await service.claimNextPendingSignal())?.signal.id).toBe(id);
  });

  test("listeners in separate processes never claim the same signal", async () => {
    const { dir, service } = await makeWorkspace();
    const { id } = await service.getConfig();
    const listeners = Array.from({ length: 4 }, () =>
      cli(dir, "listen", "--agent", "tester", "--initiative", id, "--once"),
    );
    const emitted = await Promise.all(
      Array.from({ length: 4 }, () => service.emitSignal(signalInput)),
    );
    const claimed = (await Promise.all(listeners)).map(
      (r) => (JSON.parse(r.stdout) as Signal).id,
    );
    expect(claimed.sort()).toEqual(emitted.map((s) => s.id).sort());
  }, 20_000);
});

describe("concurrent writes", () => {
  test("comments added while signals are acknowledged are kept", async () => {
    const { dir, service } = await makeWorkspace();
    const other = openWorkspace(dir).service;
    const { id } = await service.emitSignal(signalInput);
    const added = await Promise.all([
      ...Array.from({ length: 15 }, (_, i) =>
        (i % 2 ? service : other).addComment({
          phase: "discover",
          target,
          body: `Comment ${i}`,
        }),
      ),
      other.acknowledgeSignal(id, "done"),
    ]);
    const kept = new Set(
      (await service.getSnapshot()).comments.map((c) => c.id),
    );
    for (const item of added.slice(0, 15)) expect(kept.has(item.id)).toBe(true);
  });

  test("patches from separate processes are all applied", async () => {
    const { dir, service } = await makeWorkspace();
    const names = ["a", "b", "c", "d", "e"];
    await service.upsertPage({
      ...pageInput,
      body: names.map((n) => `todo-${n}`).join("\n\n"),
    });
    const results = await Promise.all(
      names.map((n) =>
        cli(
          dir,
          "patch-page",
          "p",
          "--find",
          `todo-${n}`,
          "--replace",
          `done-${n}`,
        ),
      ),
    );
    expect(results.map((r) => r.code)).toEqual([0, 0, 0, 0, 0]);
    expect((await service.getPage("p"))?.body).toBe(
      names.map((n) => `done-${n}`).join("\n\n"),
    );
  }, 20_000);

  test("a write based on an old revision is rejected and saves nothing", async () => {
    const { dir, service } = await makeWorkspace();
    await service.upsertPage({ ...pageInput, body: "one" });
    const read = await service.getPage("p");
    const ifRevision = read?.revision as string;
    const saved = await service.upsertPage({
      ...pageInput,
      body: "two",
      ifRevision,
    });
    expect((await service.getPage("p"))?.revision).toBe(
      saved.revision as string,
    );

    await expect(
      service.upsertPage({ ...pageInput, body: "lost", ifRevision }),
    ).rejects.toThrow("changed since revision");
    const viaCli = await cli(
      dir,
      "patch-page",
      "p",
      "--find",
      "two",
      "--replace",
      "lost",
      "--if-revision",
      ifRevision,
    );
    expect(viaCli.code).not.toBe(0);
    expect((await service.getPage("p"))?.body).toBe("two");

    const rec = await service.upsertRecord("glossary", {
      id: "t",
      term: "T",
      definition: "one",
    });
    await service.upsertRecord("glossary", {
      id: "t",
      term: "T",
      definition: "two",
    });
    await expect(
      service.upsertRecord(
        "glossary",
        { id: "t", term: "T", definition: "lost" },
        "t",
        { ifRevision: rec.revision as string },
      ),
    ).rejects.toThrow("changed since revision");

    await service.deletePage("p");
    await expect(
      service.upsertPage({
        ...pageInput,
        body: "back",
        ifRevision: saved.revision as string,
      }),
    ).rejects.toThrow("no longer exists");
  }, 20_000);

  test("the HTTP API answers 409 with the current revision", async () => {
    const { dir, events, service } = await makeWorkspace();
    const { app } = await createAtelierAppWithExtensions({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    const page = await service.upsertPage({ ...pageInput, body: "one" });
    const save = (revision: string, body: string) =>
      app.request("/api/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json", "If-Match": revision },
        body: JSON.stringify({ ...pageInput, body }),
      });
    expect((await save(page.revision as string, "two")).status).toBe(200);
    const conflict = await save(page.revision as string, "three");
    expect(conflict.status).toBe(409);
    expect(
      ((await conflict.json()) as { currentRevision: string }).currentRevision,
    ).toBe((await service.getPage("p"))?.revision as string);
  });

  test("the lock is released when its holder is killed, and saves leave no temporary files", async () => {
    const { dir, service } = await makeWorkspace();
    const path = join(dir, ".local", "write.lock");
    const holder = Bun.spawn(
      [
        process.execPath,
        "-e",
        `import { WorkspaceLock } from "${import.meta.dir}/infrastructure/persistence/workspace-lock.ts";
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
    await service.upsertPage({ ...pageInput, body: "after crash" });

    const files = await readdir(dir, { recursive: true });
    expect(files.filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});
