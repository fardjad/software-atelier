import { expect, test } from "bun:test";
import { Hono } from "hono";
import { HAS_VERSION, IS_CHANGE, VERSION } from "../protocol/changes.ts";
import { createAnswerWithChanges } from "./changes-since.ts";

function serve() {
  const answer = createAnswerWithChanges();
  let state: object = {};
  const app = new Hono().get("/", (c) => answer(c, state));
  return async (next: object, has?: string) => {
    state = next;
    const headers = has === undefined ? undefined : { [HAS_VERSION]: has };
    const got = await app.request("/", headers ? { headers } : {});
    return {
      body: await got.json(),
      isChange: got.headers.has(IS_CHANGE),
      version: got.headers.get(VERSION) ?? "",
    };
  };
}

const ONE = { title: "A", pages: [{ id: "p", text: "long" }] };
const TWO = { ...ONE, title: "B" };

test("a browser gets everything first, and then only what is different", async () => {
  const ask = serve();
  const first = await ask(ONE);
  expect(first).toMatchObject({ body: ONE, isChange: false });
  const second = await ask(TWO, first.version);
  expect(second).toMatchObject({
    body: { in: { title: { to: "B" } } },
    isChange: true,
  });
  expect(await ask(TWO, second.version)).toMatchObject({
    body: null,
    isChange: true,
  });
});

test("after a restart, a browser gets nothing if nothing changed, and otherwise everything", async () => {
  const { version } = await serve()(ONE);
  expect(await serve()(ONE, version)).toMatchObject({ body: null });
  expect(await serve()(TWO, version)).toMatchObject({
    body: TWO,
    isChange: false,
  });
});
