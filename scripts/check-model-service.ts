/**
 * Asks a real model service what Atelier needs from one, and saves what came back, without the key.
 * `test/model-service.test.ts` compares the service that the tests play with it. This uses a real
 * model, and costs less than a cent.
 *
 *   bun scripts/check-model-service.ts [--address <url>] [--model <id>]
 *
 * It asks for the key, and does not save it. It is not part of `bun run test:real`, because only
 * somebody with a key can run it.
 */
import { parseArgs } from "node:util";
import {
  askModelService,
  askPlayedService,
} from "../test/support/ask-model-service.ts";
import { askForKey } from "./ask-for-key.ts";

const { values: options } = parseArgs({
  options: {
    address: { type: "string", default: "https://eu.openrouter.ai/api/v1" },
    model: { type: "string", default: "deepseek/deepseek-v4.1-flash-1214" },
  },
});
const SAVED = new URL("../test/real-model-service.json", import.meta.url);

const played = await askPlayedService();
const key = await askForKey(options.address);
const answers = await askModelService({ ...options, key });
console.table(
  Object.entries(played).map(([what, value]) => {
    const real = answers[what as keyof typeof answers];
    return { what, played: value, real, same: value === real };
  }),
);
if (answers["the right key"] !== "works") {
  throw new Error("The key does not work, so nothing was saved.");
}
const saved = { askedOn: new Date().toISOString().slice(0, 10), ...options };
await Bun.write(SAVED, `${JSON.stringify({ ...saved, answers }, null, 2)}\n`);
console.log("Saved in test/real-model-service.json. Now run `bun run test`.");
