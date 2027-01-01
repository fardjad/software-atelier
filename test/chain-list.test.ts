/** The list of all chains, the tasks that close their gaps, and what agents see of them. */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientSnapshot, SidebarViewRenderProps } from "../src/client.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  buildGroupNodes,
  buildPhaseChildren,
  PhaseOutline,
  type PhaseOutlineProps,
  rangeBetween,
} from "../src/infrastructure/web-ui/components/PhaseOutline.tsx";
import type { Page, PlaybookBundle, Task } from "../src/model/index.ts";
import {
  ChainList,
  gapPath,
} from "../src/playbooks/hyperagentic/infrastructure/web-ui/chains/chain-list.tsx";
import {
  CarriesOut,
  ChainStrip,
} from "../src/playbooks/hyperagentic/infrastructure/web-ui/chains/chain-strip.tsx";
import { StartPage } from "../src/playbooks/hyperagentic/infrastructure/web-ui/chains/StartPage.tsx";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import {
  CHAIN_GAPS,
  type ChainGapKind,
  chainsOf,
  gapTask,
  gapTaskLabel,
  type ProblemChain,
} from "../src/playbooks/hyperagentic/model/chains/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { runHere } from "./support/program.ts";
import { appOfSam, closeServers, serverFor } from "./support/server.ts";
import { openAsSam } from "./support/signed-in.ts";
import { signInBrowser } from "./support/signed-in-browser.ts";
import { newWorkspace } from "./support/workspace.ts";

beforeAll(signInBrowser);

afterEach(async () => {
  await closeServers();
});

/** A new initiative with the problem `slow`. */
async function setup(
  bundles: readonly PlaybookBundle[] = EMBEDDED_PLAYBOOK_BUNDLES,
) {
  const dir = newWorkspace();
  const events = new InMemoryEventBus();
  const useCases = openAsSam(dir, events, {
    playbooks: bundles,
    origin: "browser",
  });
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const { slug } of (await useCases.readSnapshot.getSnapshot()).pages) {
    await useCases.deletePages.deletePages({ pages: [slug] });
  }
  const page = (
    slug: string,
    pageType: string,
    phase: string,
    dependsOn: readonly string[] = [],
    body = `About ${slug}`,
  ) =>
    useCases.savePage.upsertPage({
      ...{ slug, pageType, phase, dependsOn, body },
      title: `The page ${slug}`,
      summary: "",
    });
  await page("slow", "problem-brief", "discover");
  const { app } = await appOfSam({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const closeGap = (problem: string, body: object) =>
    app.request(
      `/api/initiatives/a/playbooks/hyperagentic/chains/${problem}/close-gap`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
  const execute = () =>
    app.request("/api/initiatives/a/playbooks/hyperagentic/plan/execute", {
      method: "POST",
    });
  const decide = (more: object = {}) =>
    useCases.saveRecord.upsertRecord(
      "decisions",
      {
        ...{ title: "Do it", verdict: "Yes", status: "accepted" },
        problems: ["slow"],
        approval: { kind: "quote", quote: "Yes" },
        ...more,
      },
      "do-it",
    );
  const needsModel = (value: boolean) =>
    useCases.saveRecord.upsertRecord(
      "chains",
      { problem: "slow", needsModel: value, needsImpact: false },
      "chain-slow",
    );
  const snapshot = async () =>
    (await useCases.readSnapshot.getSnapshot()) as unknown as ClientSnapshot;
  const task = async () => {
    const snap = await snapshot();
    const chains = chainsOf(snap);
    const chain = chains.find((c) => c.problem.slug === "slow");
    return chain ? (gapTask(chain, chains, snap)?.message ?? null) : null;
  };
  const show = async () => {
    const props = { snapshot: await snapshot(), onReload: () => {} };
    return renderToStaticMarkup(
      createElement(ChainList, props as unknown as SidebarViewRenderProps),
    );
  };
  return {
    useCases,
    dir,
    page,
    closeGap,
    execute,
    decide,
    needsModel,
    snapshot,
    task,
    show,
  };
}

test("each gap has one place where it can be closed", () => {
  const page = { slug: "slow", title: "Slow", body: "" };
  for (const kind of Object.keys(CHAIN_GAPS) as ChainGapKind[]) {
    const gap = { kind, part: "plan", about: "x" } as const;
    const chain = {
      ...{ problem: page, discussions: [], models: [], steps: [], earlier: [] },
      ...{ decisions: [], questions: [], noWork: false, gaps: [gap], gap },
      goals: [{ measure: { id: "x", page: "impact" } }],
    } as unknown as ProblemChain;
    const ways = [
      gapPath(chain, { pages: [], iterations: [] }),
      gapTaskLabel(chain),
      // These are answered in the row.
      kind === "model-unknown" || kind === "impact-unknown" ? kind : null,
    ].filter(Boolean);
    expect([kind, ways.length]).toEqual([kind, 1]);
    const hasTask =
      gapTask(chain, [chain], { pages: [], iterations: [] }) !== null;
    expect([kind, hasTask]).toEqual([kind, gapTaskLabel(chain) !== null]);
  }
});

test("a step that is not done opens at its place in the plan", () => {
  const chain = {
    ...{
      problem: { slug: "slow" },
      gap: { kind: "step-not-done", about: "x" },
    },
  } as unknown as ProblemChain;
  const pages = [{ slug: "the-plan", pageType: "executable-plan" }] as Page[];
  expect(gapPath(chain, { pages, iterations: [] })).toBe(
    "/pages/the-plan#plan-step-x",
  );
});

test("the list, the start page, and the command agree with each other", async () => {
  const { dir, page, decide, needsModel, snapshot, show } = await setup();
  await page("about-slow", "note", "discuss", ["slow"]);
  await page("loud", "problem-brief", "discover");
  await decide();
  await needsModel(false);
  await serverFor(dir);
  const { out, err, code } = await runHere([
    ...["hyperagentic", "list-chains", "--format", "json"],
    ...["--workspace", dir],
  ]);
  expect([code, err]).toEqual([0, ""]);
  const { data } = JSON.parse(out) as {
    data: {
      chains: { problem: string; gap: { kind: string; text: string } }[];
    };
  };
  expect(
    Object.fromEntries(data.chains.map((c) => [c.problem, c.gap.kind])),
  ).toEqual({ slow: "no-step", loud: "no-discussion" });

  const html = await show();
  for (const { gap } of data.chains) expect(html).toContain(gap.text);
  expect(html).toContain("Add steps to the plan");
  expect(html).toContain("Start the discussion");
  expect(html).toContain("2 of 2 have a gap.");
  const start = renderToStaticMarkup(
    createElement(StartPage, {
      snapshot: await snapshot(),
      onOpenPhase: () => {},
      onOpenPage: () => {},
      onOpenView: () => {},
      onOpenIterations: () => {},
      onReload: () => {},
    }),
  );
  expect(start).toContain("2 of 2 have a gap.");
});

test("a finished chain says so, and an empty list says how to start", async () => {
  const { useCases, page, decide, needsModel, show } = await setup();
  await page("about-slow", "note", "discuss", ["slow"]);
  await decide();
  await needsModel(false);
  const step = { id: "a", title: "A", carriesOut: ["slow"], status: "done" };
  await useCases.saveRecord.upsertRecord("plan", { title: "P", steps: [step] });
  await useCases.reconcile.markArtifactsReconciled();
  const html = await show();
  expect(html).toContain("Finished");
  expect(html).toContain("1 of 1 step done");
  expect(html).toContain("All chains are finished.");

  await useCases.deletePages.deletePages({ pages: ["slow"] });
  expect(await show()).toContain("There is no problem yet.");
});

test("work goes on while nobody said if an impact page is needed", async () => {
  const { useCases, page, decide, execute, show } = await setup();
  await page("about-slow", "note", "discuss", ["slow"]);
  await decide();
  const step = { id: "a", title: "A", carriesOut: ["slow"] };
  await useCases.saveRecord.upsertRecord("plan", { title: "P", steps: [step] });
  const chain = { problem: "slow", needsModel: false };
  await useCases.saveRecord.upsertRecord("chains", chain, "chain-slow");
  await useCases.reconcile.markArtifactsReconciled();
  expect(await show()).toContain("Say if it needs an impact page");
  expect((await execute()).status).toBe(201);
});

test("a task for a missing discussion turns on its phase, and is sent once", async () => {
  const { useCases, closeGap, show, snapshot } = await setup();
  await useCases.manageInitiatives.updateInitiative({
    enabledPhases: ["discover", "plan"],
  });
  expect((await closeGap("slow", { gap: "no-step" })).status).toBe(409);
  expect((await closeGap("gone", { gap: "no-step" })).status).toBe(404);
  const send = () =>
    closeGap("slow", {
      gap: "no-discussion",
      chosenAgent: "hyperagentic.editor",
    });
  expect((await send()).status).toBe(201);
  expect((await send()).status).toBe(200);
  const { initiative, signals } = await snapshot();
  expect(initiative.enabledPhases).toContain("discuss");
  const tasks: readonly Task[] = signals.flatMap((s) => s.tasks);
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({
    action: "close-gap",
    chosenAgent: "hyperagentic.editor",
  });
  expect(tasks[0]?.message).toContain("`dependsOn` has to contain `slow`");
  expect(await show()).toContain("Sent to an agent");
});

describe("what a task says", () => {
  test("a model of a shared discussion also names the problem", async () => {
    const { page, decide, needsModel, task } = await setup();
    await page("talk", "note", "discuss", ["slow"]);
    expect(await task()).toContain('`problems: ["slow"]`');
    await decide();
    await needsModel(true);
    expect(await task()).toContain("(`talk`).");
    await page("loud", "problem-brief", "discover");
    await page("talk", "note", "discuss", ["slow", "loud"]);
    expect(await task()).toContain("and also `slow`");
  });

  test("steps are added to the plan, and a plan without a page is written anew", async () => {
    const { useCases, page, decide, needsModel, task } = await setup();
    await page("talk", "note", "discuss", ["slow"]);
    await decide();
    await needsModel(false);
    await page("the-plan", "executable-plan", "plan");
    await useCases.reconcile.markArtifactsReconciled();
    expect(await task()).toContain("leave its other steps");
    await useCases.deletePages.deletePages({ pages: ["the-plan"] });
    const anew = await task();
    expect(anew).toContain("write the plan anew");
  });

  test("a problem that needs no work leaves the plan", async () => {
    const { useCases, page, decide, task, show } = await setup();
    await page("talk", "note", "discuss", ["slow", "loud"]);
    await page("own", "note", "discuss", ["slow"]);
    await page("loud", "problem-brief", "discover");
    const steps = [
      { id: "a", title: "A", carriesOut: ["slow"] },
      { id: "b", title: "B", carriesOut: ["loud"], dependsOn: ["a"] },
    ];
    await useCases.saveRecord.upsertRecord("plan", { title: "P", steps });
    await decide({ noWork: true });
    await useCases.reconcile.markArtifactsReconciled();
    const text = await task();
    expect(text).toContain("still open: `a`");
    // The other problem still has work on the shared page.
    expect(text).toMatch(/Remove (`slow`, `own`|`own`, `slow`) from/);
    expect(text).toContain("Keep a step that other work needs");
    const html = await show();
    expect(html).toContain("Decided: no work, 0 of 1 step done");
    expect(html).toContain("Take it out of the plan");
  });
});

test("a page with the text of a replaced template is not described yet", async () => {
  const bundles = EMBEDDED_PLAYBOOK_BUNDLES.map((bundle) => ({
    ...bundle,
    manifest: {
      ...bundle.manifest,
      templates: bundle.manifest.templates.map((t) =>
        t.id === "problem-brief" ? { ...t, initialBody: "Fill this in" } : t,
      ),
    },
  }));
  const { useCases, page, show } = await setup(bundles);
  await page("slow", "problem-brief", "discover", [], "Fill this in");
  const { data } = await useCases.runOperation.runOperation("list-chains", {});
  expect(data).toMatchObject({ chains: [{ gap: { kind: "not-described" } }] });
  expect(await show()).toContain("Problem not described yet");
});

describe("the line on a page", () => {
  const strip = async (slug: string, snapshot: ClientSnapshot) => {
    const page = snapshot.pages.find((p) => p.slug === slug);
    return page
      ? renderToStaticMarkup(createElement(ChainStrip, { page, snapshot }))
      : null;
  };
  const linksIn = (html: string | null) =>
    [...(html ?? "").matchAll(/href="[^"]*?(\/(?:pages|views)\/[^"]*)"/g)].map(
      (m) => m[1],
    );

  test("each page of a chain leads to its other parts", async () => {
    const { useCases, page, decide, needsModel, snapshot } = await setup();
    await page("talk", "note", "discuss", ["slow"]);
    await page("shape", "note", "model", ["talk"]);
    await page("the-plan", "executable-plan", "plan");
    await page("other", "note", "discuss");
    await decide();
    await needsModel(true);
    const step = { id: "a", title: "A", carriesOut: ["slow", "gone"] };
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [step],
    });
    await useCases.reconcile.markArtifactsReconciled();
    const snap = await snapshot();
    const plan = "/pages/the-plan#plan-step-a";
    const parts = {
      slow: ["/pages/talk", "/pages/shape", plan],
      talk: ["/pages/slow", "/pages/shape", plan],
      shape: ["/pages/slow", "/pages/talk", plan],
    };
    for (const [slug, others] of Object.entries(parts)) {
      const html = await strip(slug, snap);
      expect(linksIn(html)).toEqual([...others, "/views/chains", plan]);
      expect(html).toContain('aria-current="page"');
      expect(html).toContain("0 of 1 step done");
    }
    expect(await strip("other", snap)).toBe("");
    expect(await strip("the-plan", snap)).toBe("");

    const pages = renderToStaticMarkup(
      createElement(CarriesOut, { step, snapshot: snap }),
    );
    expect(linksIn(pages)).toEqual(["/pages/slow"]);
    expect(pages).toContain("gone (not there any more)");
  });

  test("a missing part leads to the list, and a page in two chains has two lines", async () => {
    const { page, snapshot } = await setup();
    await page("loud", "problem-brief", "discover");
    await page("talk", "note", "discuss", ["slow", "loud"]);
    const html = await strip("talk", await snapshot());
    expect(html?.match(/<nav/g)).toHaveLength(2);
    expect(html).toContain("The page slow · ");
    expect(html).toContain("The page loud · ");
    expect(linksIn(html)).toContain("/views/chains");
  });
});

test("the sidebar shows the list above the pages of Discover", async () => {
  const { snapshot } = await setup();
  const views = (HYPERAGENTIC_CLIENT.sidebarViews ?? []).filter(
    (v) => v.phase === "discover",
  );
  const [first, second] = buildPhaseChildren(
    await snapshot(),
    "discover",
    views,
  );
  expect(first).toMatchObject({ label: "Chains", badge: "1" });
  expect(second?.kind).toBe("page");
});

describe("the sidebar by problem", () => {
  const phaseNode = (phase: string, children: readonly object[] = []) =>
    ({ id: phase, phase, label: phase, kind: "phase", children }) as never;

  test("each problem has its pages, its steps, and its first gap", async () => {
    const { useCases, page, decide, needsModel, snapshot } = await setup();
    await page("loud", "problem-brief", "discover");
    await page("talk", "note", "discuss", ["slow", "loud"]);
    await page("idea", "note", "discuss");
    await page("the-plan", "executable-plan", "plan");
    await decide();
    await needsModel(false);
    const step = { id: "a", title: "Build it", carriesOut: ["slow"] };
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [step],
    });
    await useCases.reconcile.markArtifactsReconciled();
    const snap = await snapshot();
    const view = (viewId: string, badge: string) => ({
      ...{ id: viewId, label: viewId, kind: "view", badge },
      target: { kind: "sidebar-view", viewId },
    });
    if (!snap.pageGrouping) throw new Error("There are no groups");
    const nodes = buildGroupNodes(
      snap.pageGrouping,
      snap,
      [
        phaseNode("discover", [view("list", "2"), view("questions", "1")]),
        phaseNode("discuss", [view("questions", "2")]),
        phaseNode("plan"),
      ],
      new Set(["list"]),
    );
    const outline = nodes.map((n) => [
      n.label,
      n.note ?? n.badge ?? "",
      (n.children ?? []).map((c) => c.label),
    ]);
    expect(outline[0]).toEqual(["list", "2", []]);
    expect(outline.slice(1, 3).sort()).toEqual([
      ["The page loud", "No accepted decision yet", ["The page talk"]],
      ["The page slow", "0 of 1 step done", ["The page talk", "Build it"]],
    ]);
    expect(outline.slice(3)).toEqual([
      ["Other pages", "", ["The page idea", "The page the-plan"]],
      ["questions", "3", []],
    ]);
    const ids = nodes
      .flatMap((n) => [n, ...(n.children ?? [])])
      .map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    const slow = nodes.find((n) => n.label === "The page slow");
    expect(slow?.children?.at(-1)?.link).toMatchObject({
      page: "the-plan",
      anchor: "plan-step-a",
      done: false,
    });
  });

  test("the switch has the name from the Playbook, and is missing without groups", async () => {
    const { snapshot } = await setup();
    const snap = await snapshot();
    const show = (changed: ClientSnapshot) =>
      renderToStaticMarkup(
        createElement(PhaseOutline, {
          snapshot: changed,
          activePhase: "discover",
          activeView: { kind: "initiative-home" },
        } as unknown as PhaseOutlineProps),
      );
    expect(show(snap)).toContain("By problem");
    expect(show({ ...snap, pageGrouping: null })).not.toContain("By phase");
  });

  test("a range between two pages uses the closest places", () => {
    const keys = ["a", "both", "b", "c", "both", "d"];
    expect(rangeBetween(keys, "c", "both")).toEqual(["c", "both"]);
    expect(rangeBetween(keys, "both", "a")).toEqual(["a", "both"]);
    expect(rangeBetween(keys, "a", "gone")).toBeNull();
  });
});
