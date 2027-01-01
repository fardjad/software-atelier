import { expect, test } from "bun:test";
import type { RecordSaveContext } from "../../../../model/index.ts";
import { checkRecord } from "./record-checks.ts";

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
