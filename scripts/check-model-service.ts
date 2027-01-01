/**
 * Asks a real model service and the one that the tests play the same things, and compares what
 * Atelier reads from the answers. This uses a real model, and costs less than a cent.
 *
 *   bun scripts/check-model-service.ts [--address <url>] [--model <id>]
 *
 * It asks for the key, and does not save it. It is not part of `bun run test:real`, because only
 * somebody with a key can run it.
 */
import { parseArgs } from "node:util";
import {
  type AssistantMessage,
  type Context,
  normalizeContext,
  type Provider,
} from "@earendil-works/pi-ai";
import {
  offerModels,
  PROVIDER,
} from "../src/infrastructure/controller/instance/models.ts";
import { createModelAccesses } from "../src/infrastructure/controller/model-access.ts";
import {
  modelErrorKind,
  statusIn,
} from "../src/infrastructure/shared/model-errors.ts";
import { KEY_VARIABLE } from "../src/infrastructure/shared/model-variables.ts";
import { startModelService } from "../test/support/model-service.ts";
import { askForKey } from "./ask-for-key.ts";
import { noSecretStore } from "./trial-machine.ts";

const { values: options } = parseArgs({
  options: {
    address: { type: "string", default: "https://eu.openrouter.ai/api/v1" },
    model: { type: "string", default: "deepseek/deepseek-v4.1-flash-1214" },
  },
});

const TOOL = "look_up";
const NO_MODEL = "atelier/no-such-model";

interface Service {
  readonly address: string;
  readonly key: string;
  readonly model: string;
}

/** What Atelier makes of the answers of a service. Two services have to give the same. */
async function read({ address, key, model }: Service) {
  const accessWith = async (own: string) => {
    const accesses = createModelAccesses({
      // The key only comes from the variable then.
      store: noSecretStore,
      suppliers: {
        names: () => [],
        supply: () => Promise.reject(new Error("No extension has keys here")),
      },
      env: { [KEY_VARIABLE]: `${address} ${own}` },
      onChange: () => {},
      log: () => {},
    });
    await accesses.open([]);
    return accesses;
  };
  const wrong = (await accessWith("sk-or-v1-wrong")).state().sharedAccess;
  const accesses = await accessWith(key);
  const offered = accesses.modelsFor("assistant") ?? [];
  const found = offered.find((m) => m.id === model);

  let provider: Provider | undefined;
  const runtime = {
    registerNativeProvider: (own: Provider) => {
      provider = own;
    },
  };
  const ask = async (
    id: string,
    messages: Context["messages"],
  ): Promise<AssistantMessage> => {
    offerModels(runtime as never, null, id, async () => ({ address, key }));
    const [chosen] = provider?.getModels() ?? [];
    if (!provider || !chosen) throw new Error("Pi got no model");
    return provider
      .stream(
        { ...chosen, baseUrl: address },
        normalizeContext({
          systemPrompt: "Call the tool once. Then say what it returned.",
          messages,
          tools: [
            {
              name: TOOL,
              description: "Looks up the price of something",
              parameters: {
                type: "object",
                properties: { what: { type: "string" } },
                required: ["what"],
              } as never,
            },
          ],
        }),
        { apiKey: key },
      )
      .result();
  };
  const question = {
    role: "user" as const,
    content: "What does an apple cost?",
    timestamp: 0,
  };
  const calling = await ask(model, [question]);
  const call = calling.content.find((c) => c.type === "toolCall");
  const last = call
    ? await ask(model, [
        question,
        calling,
        {
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: "text", text: "It costs 42 cents." }],
          isError: false,
          timestamp: 0,
        },
      ])
    : undefined;
  const missing = await ask(NO_MODEL, [question]);
  const problem = missing.errorMessage ?? "";
  return {
    "a wrong key": wrong.status,
    "the right key": accesses.state().sharedAccess.status,
    "the model has a size and a price": Boolean(
      found && found.contextWindow > 0 && found.price,
    ),
    "how a turn with a tool ends": calling.stopReason,
    "the tool": call?.name,
    "the input of the tool": typeof call?.arguments.what,
    "how the last turn ends": last?.stopReason,
    "the last turn uses the result": last?.content.some(
      (c) => c.type === "text" && c.text.includes("42"),
    ),
    "tokens are counted": calling.usage.input > 0 && calling.usage.output > 0,
    "the service says the cost": calling.usage.cost.totalFromProvider === true,
    "a model that is not there": modelErrorKind(statusIn(problem), problem),
  };
}

const played = startModelService(({ model, last }) => {
  if (model === NO_MODEL) {
    return { status: 400, message: `${model} is not a valid model ID` };
  }
  return last.includes("42")
    ? "An apple costs 42 cents."
    : { tool: TOOL, input: { what: "apple" } };
});
try {
  const key = await askForKey(options.address);
  const [ours, real] = [
    await read({ address: played.address, key: "sk-test", model: "a/model" }),
    await read({ address: options.address, key, model: options.model }),
  ];
  const rows = Object.entries(ours).map(([what, value]) => {
    const other = real[what as keyof typeof real];
    return { what, played: value, real: other, same: value === other };
  });
  console.table(rows);
  if (rows.some((row) => !row.same)) {
    throw new Error(
      `The played service (test/support/model-service.ts) is not like ${new URL(options.address).hostname}, or "${PROVIDER}" of Pi changed.`,
    );
  }
} finally {
  played.stop();
}
