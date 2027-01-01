import { beforeAll, expect, test } from "bun:test";
import { moveTime, START } from "./support/clock.ts";

const seen = [Date.now()];
beforeAll(() => {
  seen.push(Date.parse(new Date().toISOString()));
});

test("the time stands still, also before the first test of a file", () => {
  expect([...seen, Date.now()]).toEqual([START, START, START]);
  moveTime(5);
  expect(new Date()).toEqual(new Date(START + 5));
});

test("each test starts at the usual time again", () => {
  expect(Date.now()).toBe(START);
});
