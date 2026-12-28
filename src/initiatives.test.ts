import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { INITIATIVE_HEADER } from "./infrastructure/web/client/shown-initiative.ts";
import { startAtelierServer } from "./infrastructure/web/server.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function open(dir: string, origin: "browser" | "cli" = "cli") {
  const events = new InMemoryEventBus();
  const service = new AtelierService(
    new FilesystemWorkspaceRepository(dir, BUILTIN_PLAYBOOK_BUNDLES),
    events,
    { playbooks: BUILTIN_PLAYBOOK_BUNDLES, origin },
  );
  return { service, events };
}

const SPEC = {
  slug: "spec",
  phase: "discuss",
  title: "Spec",
  summary: "",
  body: "Expires after 15 minutes.",
};

/** Initiatives A and B have the same page. A comment from A is claimed while B is open. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-initiatives-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const { service } = open(dir);
  const a = (await service.ensureInitialized("A")).id;
  await service.upsertPage(SPEC);
  const comment = await service.addComment({
    phase: "discuss",
    target: { kind: "page", id: "spec", label: "Spec" },
    body: "Use 10",
  });
  await service.flushQueuedComments();
  const b = (await service.createInitiative({ title: "B" })).id;
  await service.upsertPage(SPEC);
  const claimed = await service.claimNextPendingSignal();
  if (!claimed) throw new Error("Nothing to claim");
  const bodyIn = (id: string) =>
    service.inInitiative(id, async () => (await service.getPage("spec"))?.body);
  return { dir, service, a, b, comment, signal: claimed.signal, bodyIn };
}

async function cli(dir: string, ...args: readonly string[]) {
  const proc = Bun.spawn(
    [process.execPath, "src/bin.ts", ...args, "--workspace", dir],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

test("an agent changes the initiative it names while another one is open", async () => {
  const { dir, service, a, b, bodyIn } = await setup();
  const patch = ["patch-page", "spec", "--find", "15", "--replace", "10"];

  const forgotten = await cli(dir, ...patch);
  expect(forgotten.code).toBe(1);
  expect(forgotten.stderr).toContain("Add --initiative <id>");

  const named = ["--initiative", a];
  expect((await cli(dir, ...patch, ...named)).code).toBe(0);
  for (const command of [
    ["validate", "--strict"],
    ["reconcile", "--id", "page:spec"],
  ]) {
    expect((await cli(dir, ...command, ...named)).code).toBe(0);
  }
  expect(await bodyIn(a)).toBe("Expires after 10 minutes.");
  expect(await bodyIn(b)).toBe(SPEC.body);
  expect((await service.getSnapshot()).openInitiativeId).toBe(b);

  const unknown = await cli(dir, "outline", "--initiative", "ws-nope");
  expect(unknown.stderr).toContain('Initiative "ws-nope" not found');
}, 20_000);

test("a result reaches the initiative the work came from", async () => {
  const { service, a, b, comment, signal } = await setup();
  expect(signal.initiativeId).toBe(a);
  await service.acknowledgeSignal(signal.id, "Done", signal.claimId);

  const inA = await service.inInitiative(a, () => service.getSnapshot());
  expect(inA.comments.find((c) => c.id === comment.id)?.status).toBe(
    "resolved",
  );
  expect(inA.inbox[0]).toMatchObject({ summary: "Done", initiativeId: a });
  // Each initiative has its own inbox, so B neither shows this nor clears it.
  expect((await service.getSnapshot()).inbox).toEqual([]);
  await service.clearInbox();
  const inbox = async () =>
    (await service.inInitiative(a, () => service.getSnapshot())).inbox;
  expect(await inbox()).toHaveLength(1);
  await service.inInitiative(a, () => service.clearInbox());
  expect(await inbox()).toEqual([]);

  // Nothing is held any more, so commands use the open initiative as before.
  await service.patchPage("spec", [{ find: "15", replace: "20" }]);
  expect((await service.getSnapshot()).config.id).toBe(b);
  expect((await service.getPage("spec"))?.body).toContain("20");
});

test("opening another initiative does not move work that is in progress", async () => {
  const { service, a, b, bodyIn } = await setup();
  await service.switchInitiative(a);
  await service.inInitiative(a, async () => {
    await service.switchInitiative(b);
    await service.patchPage("spec", [{ find: "15", replace: "10" }]);
  });
  expect(await bodyIn(a)).toContain("10");
  expect(await bodyIn(b)).toBe(SPEC.body);
});

test("a signal without an initiative finds it through its comment", async () => {
  const { dir, service, a, comment } = await setup();
  const path = join(dir, ".local", "signals.json");
  const [stored] = (await Bun.file(path).json()) as Record<string, unknown>[];
  const {
    initiativeId: _initiative,
    claimId: _claim,
    tasks,
    ...rest
  } = stored ?? {};
  const ready = (tasks as { id: string; source: unknown }[]).map(
    ({ id, source }) => ({ id, source, status: "ready" }),
  );
  await Bun.write(
    path,
    JSON.stringify([{ ...rest, tasks: ready, status: "pending" }]),
  );

  const claimed = await service.claimNextPendingSignal();
  expect(claimed?.signal.initiativeId).toBe(a);
  expect(claimed?.contextBundle?.targetSlug).toBe("spec");
  await service.acknowledgeSignal(claimed?.signal.id ?? "", "Done");
  const { comments } = await service.inInitiative(a, () =>
    service.getSnapshot(),
  );
  expect(comments.find((c) => c.id === comment.id)?.status).toBe("resolved");
});

test("a browser tab reads and changes the initiative it shows", async () => {
  const { dir, a, b, bodyIn } = await setup();
  const { service, events } = open(dir, "browser");
  const { server, close } = await startAtelierServer({
    service,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  cleanups.push(close);
  const request = (path: string, init: RequestInit = {}) =>
    fetch(`http://localhost:${server.port}/api/${path}`, {
      ...init,
      headers: { [INITIATIVE_HEADER]: a },
    });

  const shown = (await (await request("snapshot")).json()) as object;
  expect(shown).toMatchObject({ activeInitiativeId: a, openInitiativeId: b });

  const body = JSON.stringify({ ...SPEC, body: "From the tab" });
  expect((await request("pages", { method: "POST", body })).status).toBe(200);
  // Playbook routes run in the same initiative.
  await service.inInitiative(a, () =>
    service.upsertRecord("questions", { title: "Q" }, "q1"),
  );
  const answer = await request(
    "ext/hyperagentic-software/questions/q1/answer",
    { method: "POST", body: JSON.stringify({ freeText: "Yes" }) },
  );
  expect(answer.status).toBe(200);

  expect(await bodyIn(a)).toBe("From the tab");
  expect(await bodyIn(b)).toBe(SPEC.body);
});
