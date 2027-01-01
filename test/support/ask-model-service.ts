/** Asks a model service everything that Atelier needs from one, whether it is real or played. */
import {
  type AssistantMessage,
  type Context,
  normalizeContext,
  type Provider,
} from "@earendil-works/pi-ai";
import { noSecretStore } from "../../scripts/trial-machine.ts";
import { offerModels } from "../../src/infrastructure/controller/instance/models.ts";
import { createModelAccesses } from "../../src/infrastructure/controller/model-access.ts";
import {
  modelErrorKind,
  statusIn,
} from "../../src/infrastructure/shared/model-errors.ts";
import { KEY_VARIABLE } from "../../src/infrastructure/shared/model-variables.ts";
import { startModelService } from "./model-service.ts";

const TOOL = "look_up";
const NO_MODEL = "atelier/no-such-model";

interface Service {
  readonly address: string;
  readonly key: string;
  readonly model: string;
}

/** What Atelier makes of the answers of a service. Two services have to give the same. */
export async function askModelService({ address, key, model }: Service) {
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

/** The same from the service that the tests play. */
export async function askPlayedService() {
  const played = startModelService(({ model, last }) => {
    if (model === NO_MODEL) {
      return { status: 400, message: `${model} is not a valid model ID` };
    }
    return last.includes("42")
      ? "An apple costs 42 cents."
      : { tool: TOOL, input: { what: "apple" } };
  });
  try {
    return await askModelService({
      address: played.address,
      key: "sk-test",
      model: "a/model",
    });
  } finally {
    played.stop();
  }
}
