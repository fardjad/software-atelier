import { expect, test } from "bun:test";
import { oneAtATime } from "./one-at-a-time.ts";

test("many questions during a run lead to one more run, which also starts after a failure", async () => {
  const runs: PromiseWithResolvers<void>[] = [];
  const ask = oneAtATime(() => {
    const run = Promise.withResolvers<void>();
    runs.push(run);
    return run.promise;
  });
  const first = ask();
  const later = [ask(), ask(), ask()];
  expect(runs).toHaveLength(1);
  runs[0]?.reject(new Error("The server is away."));
  await expect(first).rejects.toThrow("The server is away.");
  await Bun.sleep(0);
  expect(runs).toHaveLength(2);
  runs[1]?.resolve();
  await Promise.all(later);
  expect(runs).toHaveLength(2);
});
