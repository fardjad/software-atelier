/** What the screens show of archived chains, and of chains that came back. */
import { beforeAll, expect, test } from "bun:test";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientSnapshot } from "../src/client.ts";
import { registerPlaybookClient } from "../src/infrastructure/web-ui/extending/block-registry.ts";
import { IterationsView } from "../src/infrastructure/web-ui/workspace/IterationsView.tsx";
import { ChainList } from "../src/playbooks/hyperagentic/infrastructure/web-ui/chains/chain-list.tsx";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import { measuredOnce, open, setup, step } from "./support/chains.ts";
import { signInBrowser } from "./support/signed-in-browser.ts";

beforeAll(signInBrowser);
registerPlaybookClient(
  { id: "hyperagentic", playbookId: "hyperagentic" },
  HYPERAGENTIC_CLIENT,
);

type Setup = Awaited<ReturnType<typeof setup>>;
const basis = { kind: "quote", quote: "Yes" };
const snapshotOf = async ({ useCases }: Setup) =>
  (await useCases.readSnapshot.getSnapshot()) as unknown as ClientSnapshot;
const draw = <P extends object>(component: unknown, props: P) =>
  renderToStaticMarkup(
    createElement(component as FunctionComponent<P>, props),
  ).replaceAll("<!-- -->", "");
const iterationsOf = (snapshot: ClientSnapshot, more: object = {}) =>
  draw(IterationsView, {
    ...{ snapshot, iterations: snapshot.iterations },
    ...{ records: snapshot.records, playbook: snapshot.playbook, ...more },
  });
const pageOf = (snapshot: ClientSnapshot, slug: string) => {
  const page = snapshot.pages.find((p) => p.slug === slug);
  if (!page) throw new Error(`No page ${slug}`);
  return page;
};

/** An archived chain with a measure, of which a step is not done. */
async function unfinished() {
  const all = await setup();
  await all.page("faster", "impact", "impact", ["a"]);
  await all.useCases.saveRecord.upsertRecord(
    "measures",
    { page: "faster", name: "Speed", ...measuredOnce("Quick") },
    "speed",
  );
  await all.plan([step("s", ["a"]), step("t", ["a"], open)]);
  await all.settle();
  const { id } = await all.useCases.archive.archive({
    ...{ pages: ["a"], reasons: { a: "Nobody asked for it" }, basis },
  });
  return { ...all, id };
}

test("an iteration shows its reasons and impact pages, and a website has no buttons for it", async () => {
  const all = await unfinished();
  const snapshot = await snapshotOf(all);
  const html = iterationsOf(snapshot);
  expect(html).toContain("Nobody asked for it");
  expect(html).toContain("Reported by an agent. Check that you said this.");
  expect(html).toContain("1 of 2 steps done");
  expect(html).toContain("Step t</span> (not done)");
  expect(html).not.toContain("Unarchive");
  expect(html).not.toContain("No impact is defined");
  const page = iterationsOf(snapshot, {
    ...{ selectedIterationId: all.id, selectedPageSlug: "faster" },
  });
  expect(page).toContain("Goal: ");
  expect(page).toContain("Quick");
  const problem = iterationsOf(snapshot, {
    ...{ selectedIterationId: all.id, selectedPageSlug: "a" },
  });
  expect(problem).toContain("Check that you said this.");
});

test("an iteration without an impact page says that none is defined", async () => {
  const all = await setup();
  const reasons = { b: "Over" };
  await all.useCases.archive.archive({ pages: ["b"], reasons, basis });
  expect(iterationsOf(await snapshotOf(all))).toContain("No impact is defined");
});

test("a page can only be unarchived from the newest iteration that it left with", async () => {
  const all = await unfinished();
  const again = { onUnarchive: () => {} };
  const before = iterationsOf(await snapshotOf(all), again);
  expect(before).toContain('aria-label="Unarchive Page a"');
  await all.page("a", "discover", "problem-brief");
  await all.useCases.archive.archive({
    ...{ pages: ["a"], reasons: { a: "Again" }, basis },
  });
  const old = iterationsOf(await snapshotOf(all), {
    ...{ selectedIterationId: all.id, selectedPageSlug: "a", ...again },
  });
  expect(old).toContain("Nobody asked for it");
  expect(old).not.toContain("Unarchive");
});

test("a chain that came back links to its earlier plan, and says who needs no new steps", async () => {
  const all = await setup();
  await all.plan([step("s", ["a"])]);
  await all.settle();
  const { id } = await all.useCases.archive.archive({ pages: ["a"] });
  await all.useCases.unarchive.unarchive({ pages: ["a"] });
  const list = async () =>
    draw(ChainList, { snapshot: await snapshotOf(all), onReload: () => {} });
  const unchanged = await list();
  expect(unchanged).toContain(`/iterations/${id}/phases/plan`);
  expect(unchanged).not.toContain("No new steps");

  await all.page("a", "discover", "problem-brief", [], { body: "New text" });
  await all.settle();
  expect(await list()).toContain("No new steps");
  await all.useCases.saveRecord.upsertRecord(
    "chains",
    { problem: "a", needsModel: false, needsImpact: false, noNewSteps: true },
    "chain-a",
  );
  expect(await list()).toContain("said that it needs no new steps");
});

test("the page of a plan that is over shows that plan, without buttons", async () => {
  const all = await setup();
  await all.plan([step("s", ["a"])]);
  await all.settle();
  await all.useCases.archive.archive({ pages: ["the-plan"] });
  await all.plan([step("t", ["a"], open)]);
  await all.useCases.unarchive.unarchive({ pages: ["the-plan"] });
  const snapshot = await snapshotOf(all);
  const props = {
    ...{ page: pageOf(snapshot, "the-plan"), snapshot },
    onReload: () => {},
  };
  const html = [
    draw(HYPERAGENTIC_CLIENT.blocks?.["executable-plan-spec"], props),
    draw(HYPERAGENTIC_CLIENT.views?.pageStatus, props),
  ].join("");
  expect(html).toContain("This plan is over");
  expect(html).toContain("Step s");
  expect(html).not.toContain("Step t");
  expect(html).not.toContain("<button");
  expect(HYPERAGENTIC_CLIENT.views?.offersActions?.(props.page, snapshot)).toBe(
    false,
  );
  const grilled = await all.useCases.runOperation.runOperation(
    "start-grilling",
    { page: "the-plan" },
  );
  expect(grilled.conflicts[0]?.reason).toContain("is over");
});
