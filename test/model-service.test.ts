/**
 * The model service that the tests play answers like the real one did when somebody asked it with
 * `bun run check:models`. Only that needs a key.
 */
import { expect, test } from "bun:test";
import real from "./real-model-service.json";
import { askPlayedService } from "./support/ask-model-service.ts";

test("the played service answers as the real one did", async () => {
  expect(await askPlayedService()).toEqual(real.answers as never);
});
