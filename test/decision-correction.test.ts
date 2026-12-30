/** Pages that stopped work left with an earlier version of a decision. */
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientSnapshot, SidebarViewRenderProps } from "../src/client.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { createAtelierAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const dirs: string[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** A proposed decision about how long a claim lasts, and three pages that depend on it. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-correction-"));
  dirs.push(dir);
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    events,
    { origin: "browser" },
  );
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const { app } = await createAtelierAppWithExtensions({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });

  const record = async () => {
    const found = await useCases.readContent.getRecord("decisions", "claims");
    return { data: found?.data ?? {}, revision: found?.revision ?? "" };
  };
  /** Changes the decision, which needs a new acceptance. */
  const change = async (verdict: string, rationale = "") =>
    useCases.saveRecord.upsertRecord(
      "decisions",
      { title: "Claims", status: "proposed", verdict, rationale },
      "claims",
    );
  const press = async (apply: boolean) => {
    const res = await app.request(
      "/api/initiatives/a/playbooks/hyperagentic/decisions/claims/accept",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: (await record()).revision, apply }),
      },
    );
    expect(res.status).toBe(200);
  };

  /** The list of decisions as the browser shows it. */
  const show = async () => {
    const snapshot =
      (await useCases.readSnapshot.getSnapshot()) as unknown as ClientSnapshot;
    const view = HYPERAGENTIC_CLIENT.sidebarViews?.find(
      (v) => v.id === "decisions",
    );
    const before = Reflect.get(globalThis, "window");
    // The list looks for a link to one decision in the address.
    Reflect.set(globalThis, "window", {
      location: new URL("http://localhost"),
    });
    const html = renderToStaticMarkup(
      createElement(view?.render ?? (() => null), {
        snapshot,
        records: snapshot.records.decisions ?? [],
        onReload: () => {},
        onNavigatePage: () => {},
      } as unknown as SidebarViewRenderProps),
    );
    Reflect.set(globalThis, "window", before);
    const text = (part: string) => part.replace(/<[^>]*>/g, "");
    return {
      note: text(
        html.match(
          /<p data-atelier-component="decision-earlier-version".*?<\/p>/,
        )?.[0] ?? "",
      ),
      links: [...html.matchAll(/href="[^"]*\/pages\/([^"]+)"/g)].map(
        (m) => m[1],
      ),
      button: text(
        html.match(/<button[^>]*"correct-pages-btn".*?<\/button>/)?.[0] ?? "",
      ),
    };
  };
  const correct = async () => {
    const res = await app.request(
      "/api/initiatives/a/playbooks/hyperagentic/decisions/claims/correct",
      { method: "POST", body: "{}" },
    );
    expect(res.status).toBe(201);
  };

  await change("30 minutes");
  for (const slug of ["one", "two", "three"]) {
    await useCases.savePage.upsertPage({
      slug,
      phase: "discuss",
      pageType: "note",
      title: slug,
      summary: "",
      body: "Unknown",
      dependsOn: ["claims"],
    });
  }
  await useCases.reconcile.markArtifactsReconciled();

  const tasks = async () =>
    (await useCases.readSnapshot.getSnapshot()).signals.flatMap((s) => s.tasks);
  /** The tasks that are not finished: whether they correct, and the pages that they name. */
  const open = async () =>
    (await tasks())
      .filter((t) => t.status === "ready" || t.status === "running")
      .map((t) => ({
        correction: t.origin?.kind === "decision-correction",
        names: ["one", "two", "three"].filter((slug) =>
          t.message.includes(`\`${slug}\``),
        ),
      }));
  const incorporate = async (
    slugs: readonly string[],
    { unchanged = [] as readonly string[], claimId = "" } = {},
  ) => {
    const verdict = String((await record()).data.verdict);
    const result = await useCases.runOperation.runOperation(
      "incorporate-decision",
      {
        decision: "claims",
        revision: (await record()).revision,
        pages: await Promise.all(
          slugs.map(async (slug) => ({
            slug,
            revision: (await useCases.readContent.getPage(slug))?.revision,
            body: verdict,
          })),
        ),
        unchanged,
      },
      claimId || undefined,
    );
    expect(result.conflicts).toEqual([]);
  };
  const claim = async () => {
    const work = await useCases.claimTasks.claimNext();
    return {
      claimId: work?.claimId ?? "",
      taskIds: work?.tasks.map((t) => t.id) ?? [],
    };
  };
  const finish = async () =>
    useCases.finishTasks.finish({
      ...(await claim()),
      result: "done",
      summary: "Applied",
    });
  const drifted = async () =>
    (await useCases.readSnapshot.getSnapshot()).drift.nodes
      .filter((n) => n.kind === "page" && n.drifted)
      .map((n) => n.id.replace("page:", ""))
      .sort();
  /** Applies the first version to these pages, and stops that work with a change. */
  const stopped = async (
    slugs: readonly string[] = ["one"],
    next = "60 minutes",
  ) => {
    await press(true);
    await incorporate(slugs);
    await change(next);
  };
  return {
    dir,
    app,
    useCases,
    record,
    change,
    press,
    open,
    tasks,
    incorporate,
    claim,
    finish,
    drifted,
    stopped,
    show,
    correct,
  };
}

const NOTHING = { note: "", links: [], button: "" };

test("the card of a proposed decision says which pages Accept corrects", async () => {
  const { show, stopped, press, change, incorporate } = await setup();
  expect(await show()).toEqual(NOTHING);
  await stopped();
  expect(await show()).toEqual({
    note: "One page already has the earlier version: one. An agent corrects it after you accept.",
    links: ["one"],
    button: "",
  });
  await press(true);
  expect(await show()).toEqual(NOTHING);
  await incorporate(["two", "three"]);
  await change("90 minutes");
  expect((await show()).note).toBe(
    "3 pages already have the earlier version: one, three and two. An agent corrects them after you accept.",
  );
  await press(false);
  expect(await show()).toEqual(NOTHING);
});

test("an accepted decision offers the correction that nobody asked for", async () => {
  const { show, correct, stopped, open, claim, useCases, record } =
    await setup();
  await stopped();
  await useCases.saveRecord.upsertRecord(
    "decisions",
    {
      ...(await record()).data,
      status: "accepted",
      approval: { kind: "quote", quote: "Make it 60" },
    },
    "claims",
  );
  const offer = {
    note: "One page still has the earlier version: one.",
    links: ["one"],
    button: "Correct this page",
  };
  expect(await show()).toEqual(offer);
  await correct();
  expect(await open()).toEqual([{ correction: true, names: ["one"] }]);
  expect(await show()).toEqual(NOTHING);

  // A task that failed is not on the way any more.
  await useCases.finishTasks.finish({
    ...(await claim()),
    result: "failed",
    summary: "No",
  });
  expect(await show()).toEqual(offer);
});

test("Accept sends nothing without an earlier version, and Accept and apply one task", async () => {
  const { press, change, open } = await setup();
  await press(false);
  expect(await open()).toEqual([]);
  await change("60 minutes");
  await press(true);
  expect(await open()).toEqual([{ correction: false, names: [] }]);
});

test("Accept corrects only the page that stopped work left with the earlier version", async () => {
  const { stopped, press, open, incorporate, finish, useCases, drifted } =
    await setup();
  await stopped();
  await press(false);
  expect(await open()).toEqual([{ correction: true, names: ["one"] }]);
  await incorporate(["one"]);
  await finish();
  expect((await useCases.readContent.getPage("one"))?.body).toBe("60 minutes");
  expect((await useCases.readContent.getPage("two"))?.body).toBe("Unknown");
  expect(await drifted()).toEqual(["three", "two"]);
});

test("Accept and apply names those pages in its one task", async () => {
  const { stopped, press, open } = await setup();
  await stopped();
  await press(true);
  expect(await open()).toEqual([{ correction: false, names: ["one"] }]);
});

test("stopped work counts together, and a stopped correction cannot save any more", async () => {
  const { press, open, change, incorporate, claim, stopped, useCases } =
    await setup();
  await stopped();
  await press(true);
  await incorporate(["two"]);
  await change("90 minutes");
  await press(false);
  expect(await open()).toEqual([{ correction: true, names: ["one", "two"] }]);

  const { claimId } = await claim();
  await incorporate(["one"], { claimId });
  await change("120 minutes");
  await expect(incorporate(["two"], { claimId })).rejects.toThrow(
    "The decision changed",
  );
  expect((await useCases.readContent.getPage("two"))?.body).toBe("60 minutes");
  expect(await open()).toEqual([]);
  await press(false);
  expect(await open()).toEqual([{ correction: true, names: ["one", "two"] }]);
});

test.each([
  ["a correction", false, "60 minutes"],
  ["all pages", true, "60 minutes"],
  // Only the approval is new, so the page was last reconciled with what both wrote.
  ["a new approval of the same text", true, "30 minutes"],
])(
  "a page is done with once work for %s reached it",
  async (_, apply, next) => {
    const { stopped, press, change, open, incorporate, finish } = await setup();
    await stopped(["one"], next);
    await press(apply);
    await incorporate(["one"]);
    await finish();
    await change("90 minutes");
    await press(false);
    expect(await open()).toEqual([]);
  },
);

test("work that was completely applied starts no correction", async () => {
  const { press, change, open, incorporate, finish } = await setup();
  await press(true);
  await incorporate(["one", "two", "three"]);
  await finish();
  await change("60 minutes");
  await press(false);
  expect(await open()).toEqual([]);
});

test("the exact earlier content needs no correction", async () => {
  const { stopped, press, change, open } = await setup();
  await stopped();
  await change("30 minutes");
  await press(false);
  expect(await open()).toEqual([]);
});

test("the old verdict with another rationale is checked, and can stay as it is", async () => {
  const { stopped, press, change, open, incorporate, drifted, useCases } =
    await setup();
  await stopped();
  await change("30 minutes", "Another reason");
  await press(false);
  expect(await open()).toEqual([{ correction: true, names: ["one"] }]);
  await incorporate([], { unchanged: ["one"] });
  expect((await useCases.readContent.getPage("one"))?.body).toBe("30 minutes");
  expect(await drifted()).toEqual(["three", "two"]);
});

test("a page that is deleted, archived, or reconciled since then is left alone", async () => {
  const { press, change, open, incorporate, useCases } = await setup();
  await press(true);
  await incorporate(["one", "two", "three"]);
  await useCases.closeIteration.closeIteration(undefined, ["three"]);
  await change("60 minutes");
  await useCases.savePage.deletePage("two");
  await useCases.reconcile.markArtifactsReconciled(["page:one"]);
  await press(false);
  expect(await open()).toEqual([]);
  // The next change finds it drifted, but it no longer has what the stopped work wrote.
  await change("90 minutes");
  await press(false);
  expect(await open()).toEqual([]);
});

test("a decision that is saved in the chat sends work only when the agent asks", async () => {
  const { dir, press, incorporate, claim, open, tasks } = await setup();
  await webAppFor(dir);
  const cli = async (...args: readonly string[]) => {
    const proc = Bun.spawn(
      [
        process.execPath,
        "src/bin.ts",
        "hyperagentic",
        ...args,
        "--workspace",
        dir,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    return out;
  };
  const request = (input: object = {}) =>
    cli(
      "request-decision-task",
      "--json",
      JSON.stringify({ decision: "claims", ...input }),
    );

  await press(true);
  await claim();
  await incorporate(["one"]);
  expect(await request({ earlierOnly: true })).toContain("sent: false");
  await cli(
    ...["record", "upsert", "decisions", "--id", "claims", "--json"],
    JSON.stringify({
      title: "Claims",
      status: "accepted",
      verdict: "60 minutes",
      approval: { kind: "quote", quote: "Make it 60" },
    }),
  );
  expect((await tasks()).map((t) => t.status)).toEqual(["closed"]);

  expect(await request({ earlierOnly: true })).toContain("sent: true");
  expect(await open()).toEqual([{ correction: true, names: ["one"] }]);
  expect(await request({ earlierOnly: true })).toContain("sent: false");
  expect(await request()).toContain("sent: true");
  expect((await open()).map((t) => t.correction).sort()).toEqual([false, true]);
}, 30_000);

test("overlapping correction and full tasks keep their own aligned pages", async () => {
  const { useCases, press, change, claim, incorporate, open } = await setup();
  // Version 1 (30m): applied only to page one, then interrupted
  await press(true);
  await claim();
  await incorporate(["one"]);
  await change("60 minutes");

  // Version 2 (60m): Accept sends correction for page one, then full application is also requested
  await press(false);
  await useCases.runOperation.runOperation("request-decision-task", {
    decision: "claims",
    earlierOnly: false,
  });
  const corrClaim = await claim();
  const fullClaim = await claim();
  // Full task writes 60 into page two; correction only updates page one and finishes
  await incorporate(["two"]);
  await incorporate(["one"]);
  await useCases.finishTasks.finish({
    ...corrClaim,
    result: "done",
    summary: "Applied",
  });

  // Version 3 (90m) proposed while full task is still unfinished: page two still has 60!
  await change("90 minutes");
  await press(false);
  expect(await open()).toEqual([{ correction: true, names: ["two"] }]);
  expect(fullClaim).toBeDefined();
});

test("Accept rejects an outdated correction preview when the affected pages changed", async () => {
  const { useCases, app, press, change, claim, incorporate } = await setup();
  await press(true);
  await claim();
  await incorporate(["one"]);
  await change("60 minutes");

  const rec = await useCases.readContent.getRecord("decisions", "claims");
  // Page one is deleted after the browser rendered the preview listing ["one"]
  await useCases.savePage.deletePage("one");
  const res = await app.request(
    "/api/initiatives/a/playbooks/hyperagentic/decisions/claims/accept",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        revision: rec?.revision,
        apply: false,
        expectedPages: ["one"],
      }),
    },
  );
  expect(res.status).toBe(409);
  expect(
    (await useCases.readContent.getRecord("decisions", "claims"))?.data.status,
  ).toBe("proposed");
});
