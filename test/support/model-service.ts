/** Stands in for OpenRouter. The test decides what the model answers. */
export interface ToolCall {
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export type Answer =
  | string
  | ToolCall
  | {
      readonly text?: string;
      readonly calls: readonly ToolCall[];
      /** How large the context is, as the service reports it. */
      readonly inputTokens?: number;
    }
  | { readonly status: number; readonly message: string };

export interface ModelRequest {
  readonly key: string;
  readonly model: string;
  /** The instructions that every request starts with. */
  readonly system: string;
  readonly tools: readonly string[];
  /** What was said since the context was emptied, without the instructions. */
  readonly messages: readonly {
    readonly role: string;
    readonly text: string;
  }[];
  /** The last message, which is what the user said or what a tool returned. */
  readonly last: string;
  /** The same without what others did before, which can quote other tasks. */
  readonly request: string;
  /** The ids of the tasks in the last prompt. */
  readonly taskIds: readonly string[];
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((c: { text?: string }) => c.text ?? "").join("")
      : "";

const withoutOthers = (prompt: string): string =>
  prompt.replaceAll(/### What came before\n[\s\S]*?(?=\n#{2,3} |$)/g, "");

export const idsIn = (text: string): string[] =>
  [...text.matchAll(/^## Task (\S+):/gm)].map((m) => m[1] ?? "");

/** OpenRouter says for each request what it cost. Other services do not. */
const SAY_COST: ReadonlySet<string> = new Set(["a/model", "large/model"]);

export function startModelService(
  answer: (request: ModelRequest) => Answer | Promise<Answer>,
  options: { readonly keys?: readonly string[] } = {},
) {
  const keys = new Set(options.keys ?? ["sk-test"]);
  const requests: ModelRequest[] = [];
  const failed = (status: number, message: string) =>
    Response.json({ error: { code: status, message } }, { status });

  const server = Bun.serve({
    port: 0,
    idleTimeout: 60,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      const key = (request.headers.get("authorization") ?? "").slice(7);
      if (!keys.has(key)) return failed(401, `No auth credentials: ${key}`);
      if (pathname === "/v1/key") return Response.json({ data: {} });
      if (pathname === "/v1/models/user") {
        return Response.json({
          data: ["a/model", "b/model", "no-price/model", "large/model"].map(
            (id) => ({
              id,
              context_length: id === "large/model" ? 1_000_000 : 200_000,
              ...(id === "no-price/model"
                ? {}
                : { pricing: { prompt: "0.000003", completion: "0.000015" } }),
              supported_parameters: ["tools", "reasoning"],
            }),
          ),
        });
      }
      if (pathname !== "/v1/chat/completions") return failed(404, pathname);
      const body = (await request.json()) as {
        model: string;
        messages: { role: string; content: unknown }[];
        tools?: { function: { name: string } }[];
      };
      const isSystem = (m: { role: string }) =>
        m.role === "system" || m.role === "developer";
      const messages = body.messages
        .filter((m) => !isSystem(m))
        .map((m) => ({ role: m.role, text: textOf(m.content) }));
      const prompts = messages.filter((m) => m.role === "user");
      const own: ModelRequest = {
        key,
        model: body.model,
        system: body.messages
          .filter(isSystem)
          .map((m) => textOf(m.content))
          .join("\n"),
        tools: (body.tools ?? []).map((t) => t.function.name),
        messages,
        last: messages.at(-1)?.text ?? "",
        request: withoutOthers(messages.at(-1)?.text ?? ""),
        taskIds: idsIn(
          prompts.findLast((p) => idsIn(p.text).length > 0)?.text ?? "",
        ),
      };
      requests.push(own);
      const next = await answer(own);
      if (typeof next === "object" && "status" in next) {
        return failed(next.status, next.message);
      }
      const { text = "", calls } =
        typeof next === "string"
          ? { text: next, calls: [] }
          : "tool" in next
            ? { calls: [next] }
            : next;
      const chunk = (delta: object, finish: string | null = null) =>
        `data: ${JSON.stringify({
          id: "gen-1",
          object: "chat.completion.chunk",
          model: body.model,
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`;
      const input =
        (typeof next === "object" && "calls" in next && next.inputTokens) ||
        1000;
      const usage = {
        prompt_tokens: input,
        completion_tokens: 100,
        total_tokens: input + 100,
        prompt_tokens_details: { cached_tokens: 800 },
        // Pi believes the cost only if the service says who pays the provider.
        ...(SAY_COST.has(body.model) ? { cost: 0.002, is_byok: false } : {}),
      };
      return new Response(
        [
          chunk({ role: "assistant", content: text }),
          ...calls.map((c, index) =>
            chunk({
              tool_calls: [
                {
                  index,
                  id: `call-${crypto.randomUUID()}`,
                  type: "function",
                  function: {
                    name: c.tool,
                    arguments: JSON.stringify(c.input),
                  },
                },
              ],
            }),
          ),
          chunk({}, calls.length > 0 ? "tool_calls" : "stop"),
          `data: ${JSON.stringify({ id: "gen-1", model: body.model, choices: [], usage })}\n\n`,
          "data: [DONE]\n\n",
        ].join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  return {
    stop: () => server.stop(true),
    address: `http://localhost:${server.port}/v1`,
    keys,
    requests,
  };
}

export const finishCall = (
  taskIds: readonly string[],
  result: "done" | "failed" | "skipped" = "done",
  summary = "Did it",
): ToolCall => ({
  tool: "atelier_finish",
  input: { taskIds, result, summary },
});
