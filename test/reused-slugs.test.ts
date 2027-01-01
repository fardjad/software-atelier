/** A new page can get the slug of one that was archived or deleted. They are never mixed up. */
import { expect, test } from "bun:test";
import { measuredOnce, setup, shape } from "./support/chains.ts";
import { moveTime } from "./support/clock.ts";

type Setup = Awaited<ReturnType<typeof setup>>;
const basis = { kind: "quote", quote: "Yes" };
const snapshotOf = ({ useCases }: Setup) => useCases.readSnapshot.getSnapshot();
const pageOf = async (all: Setup, slug: string) =>
  (await snapshotOf(all)).pages.find((p) => p.slug === slug);
const drop = (all: Setup, page: string) => {
  moveTime(1000);
  const reasons = { [page]: "Over" };
  return all.useCases.archive.archive({ pages: [page], reasons, basis });
};
const bringBack = (all: Setup, page: string) => {
  moveTime(1000);
  return all.useCases.unarchive.unarchive({ pages: [page], basis });
};
const remove = (all: Setup, page: string) =>
  all.useCases.deletePages.deletePages({ pages: [page], basis });
/** Another page with a slug that was there before. */
const unrelated = (all: Setup, slug: string) =>
  all.page(slug, "discuss", "note", [], { body: "Unrelated" });

/** An archived chain `a`, and `detail`, which lost its link to it and was archived later. */
async function linked() {
  const all = await setup();
  await all.page("detail", "discuss", "note", ["about-a"]);
  await all.settle();
  await drop(all, "a");
  await drop(all, "detail");
  await unrelated(all, "detail");
  return all;
}

test("links come back to the archived page that had them, and not to a new one", async () => {
  const all = await linked();
  await bringBack(all, "a");
  expect((await pageOf(all, "detail"))?.dependsOn ?? []).toEqual([]);
  await remove(all, "detail");
  await bringBack(all, "detail");
  expect((await pageOf(all, "detail"))?.dependsOn).toEqual(["about-a"]);
});

test("they also come back if the new page was deleted before", async () => {
  const all = await linked();
  await remove(all, "detail");
  await bringBack(all, "a");
  await bringBack(all, "detail");
  expect((await pageOf(all, "detail"))?.dependsOn).toEqual(["about-a"]);
});

test("a page that comes back does not link to a new one", async () => {
  const all = await setup();
  await unrelated(all, "x");
  await all.page("detail", "discuss", "note", ["x"]);
  await drop(all, "detail");
  await drop(all, "x");
  await unrelated(all, "x");
  await bringBack(all, "detail");
  expect((await pageOf(all, "detail"))?.dependsOn ?? []).toEqual([]);
  await remove(all, "x");
  await bringBack(all, "x");
  expect((await pageOf(all, "detail"))?.dependsOn).toEqual(["x"]);
});

test("a chain does not come back with a new page in place of one that it shared", async () => {
  const all = await setup();
  await all.page("both", "discuss", "note", ["a", "b"]);
  await all.settle();
  await drop(all, "a");
  await drop(all, "b");
  await unrelated(all, "both");
  await expect(bringBack(all, "a")).rejects.toThrow(
    'The page "both" cannot come back, because another page has the same slug',
  );
  await remove(all, "both");
  await bringBack(all, "a");
  expect((await pageOf(all, "both"))?.body).toBe("About both");
});

test("the last copy of a deleted page stays, with its results, whatever happens to a new one", async () => {
  const all = await setup();
  await all.page("faster", "impact", "impact", ["a", "b"]);
  await all.useCases.saveRecord.upsertRecord(
    "measures",
    { page: "faster", name: "Speed", ...measuredOnce("Quick") },
    "speed",
  );
  await all.settle();
  await drop(all, "a");
  await remove(all, "faster");
  await unrelated(all, "faster");
  await expect(bringBack(all, "a")).rejects.toThrow("the same slug now");
  await drop(all, "faster");
  await bringBack(all, "a");

  expect((await pageOf(all, "faster"))?.body).toBe("About faster");
  const { records, iterations } = await snapshotOf(all);
  expect(JSON.stringify(records.measures)).toContain("Quick");
  expect(iterations.map(shape)).toEqual([["faster"]]);
});

test("a new page does not get the links that others had to a deleted one", async () => {
  const all = await setup();
  await unrelated(all, "x");
  await all.page("detail", "discuss", "note", ["x", "b"]);
  await all.settle();
  await remove(all, "x");
  expect(await all.drifted()).toEqual([]);
  expect((await pageOf(all, "detail"))?.dependsOn).toEqual(["b"]);
});
