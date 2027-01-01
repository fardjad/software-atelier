import { expect, test } from "bun:test";
import type { RecordSaveContext } from "../../../../model/index.ts";
import { checkRecord } from "./record-checks.ts";

test("a chain says who said that it needs no impact page", () => {
  const save = (actor: string, data: object, before?: object) =>
    checkRecord({
      ...{ collection: "chains", id: "chain-slow", actor: { name: actor } },
      data: { id: "chain-slow", problem: "slow", ...data },
      previous: before ? { data: before } : null,
    } as unknown as RecordSaveContext);
  const no = { needsImpact: false };
  const first = save("Agent", no);
  expect(first).toMatchObject({ needsImpactBy: { name: "Agent" } });
  const forged = { ...no, needsModel: true, needsImpactBy: { name: "Sam" } };
  expect(save("Sam", forged, first)).toMatchObject({
    needsImpactBy: { name: "Agent" },
  });
  expect(save("Sam", { needsImpact: true }, first)).toMatchObject({
    needsImpactBy: { name: "Sam" },
  });
});

test("a problem never gets two chain records", () => {
  const save = (id: string, data: object) =>
    checkRecord({ collection: "chains", id, data } as RecordSaveContext);
  const chain = { id: "chain-slow", problem: "slow" };
  expect(save("chain-slow", chain)).toEqual(chain);
  for (const [id, dataId] of [
    ["slow", "slow"],
    ["chain-loud", "chain-loud"],
    ["chain-slow", "chain-loud"],
  ] as const) {
    expect(() => save(id, { ...chain, id: dataId })).toThrow(
      'needs the id "chain-slow"',
    );
  }
});
