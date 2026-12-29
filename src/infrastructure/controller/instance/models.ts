/** Makes Pi use the models and the key of the controller, and nothing else. */

import {
  type Api,
  createProvider,
  type Model,
  type Provider,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { OfferedModel } from "../../protocol/controller.ts";

/** Pi knows the peculiarities of this service by its name. */
export const PROVIDER = "openrouter";

const API = "openai-completions";
const PLACEHOLDER = "http://atelier.invalid";
const UNKNOWN = {
  contextWindow: 128_000,
  maxTokens: 16_384,
  thinking: true,
  images: false,
  price: null,
} as const;

function toPiModel(offered: OfferedModel, known: Model<Api> | undefined) {
  // Every request has to go to the chosen address, and only this API exists everywhere.
  const sameApi = known?.api === API ? (known as Model<typeof API>) : undefined;
  const { price } = offered;
  return {
    id: offered.id,
    name: offered.name,
    api: API,
    provider: PROVIDER,
    baseUrl: PLACEHOLDER,
    reasoning: known?.reasoning ?? offered.thinking,
    input: offered.images ? (["text", "image"] as const) : (["text"] as const),
    cost: (price as Model<typeof API>["cost"]) ?? {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
    contextWindow: offered.contextWindow,
    maxTokens: offered.maxTokens,
    ...(known?.thinkingLevelMap
      ? { thinkingLevelMap: known.thinkingLevelMap }
      : {}),
    ...(known?.inputLimits ? { inputLimits: known.inputLimits } : {}),
    ...(sameApi?.compat ? { compat: sameApi.compat } : {}),
  };
}

/** Offers these models. `getKey` is asked before every request. */
export function offerModels(
  runtime: ModelRuntime,
  offered: readonly OfferedModel[] | null,
  chosen: string,
  getKey: () => Promise<{ readonly address: string; readonly key: string }>,
): void {
  const catalog = new Map(
    openrouterProvider()
      .getModels()
      .map((m) => [m.id, m]),
  );
  // Without a list, the chosen model is worth a try.
  const list = offered ?? [{ ...UNKNOWN, id: chosen, name: chosen }];
  runtime.registerNativeProvider(
    createProvider({
      id: PROVIDER,
      name: "Atelier",
      baseUrl: PLACEHOLDER,
      auth: {
        apiKey: {
          name: "Key from Atelier",
          check: async () => ({ type: "api_key", source: "Atelier" }),
          resolve: async () => {
            const { address, key } = await getKey();
            return {
              auth: { apiKey: key, baseUrl: address.replace(/\/+$/, "") },
              source: "Atelier",
            };
          },
        },
      },
      models: list.map((m) => toPiModel(m, catalog.get(m.id))) as never,
      api: { [API]: openAICompletionsApi() },
    }) as Provider,
  );
}

/** Pi would find logins and keys of the user for these by itself. */
export function removeOtherProviders(runtime: ModelRuntime): void {
  for (const { id } of runtime.getProviders()) {
    if (id === PROVIDER) continue;
    runtime.registerNativeProvider(
      createProvider({
        id,
        auth: { apiKey: { name: "Off", resolve: async () => undefined } },
        models: [],
        api: openAICompletionsApi(),
      }) as Provider,
    );
  }
}
