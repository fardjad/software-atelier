/** MCP servers that a test plays. */

interface Played {
  /** The name and the description of each tool. */
  readonly tools: readonly (readonly [string, string])[];
  readonly call: (tool: string) => string;
}

interface Call {
  readonly id?: number;
  readonly method: string;
  readonly params?: {
    readonly protocolVersion?: string;
    readonly name?: string;
  };
}

/** Answers one message of MCP. */
export async function answerMcp(
  request: Request,
  { tools, call }: Played,
): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const { id, method, params } = (await request.json()) as Call;
  if (id === undefined) return new Response(null, { status: 202 });
  const answers: Record<string, unknown> = {
    initialize: {
      protocolVersion: params?.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "test", version: "1" },
    },
    "tools/list": {
      tools: tools.map(([name, description]) => ({
        name,
        description,
        inputSchema: { type: "object", properties: {} },
      })),
    },
    "tools/call": {
      content: [{ type: "text", text: call(params?.name ?? "") }],
    },
    ping: {},
  };
  const result = answers[method];
  return Response.json({
    jsonrpc: "2.0",
    id,
    ...(result
      ? { result }
      : { error: { code: -32601, message: "Unknown method" } }),
  });
}

/** One with two tools, which needs no login. */
const WIKI: Played = {
  tools: [
    ["search", "Test tool search"],
    ["delete_page", "Test tool delete_page"],
  ],
  call: (tool) => `${tool} answered`,
};

export const answerAsWiki = (request: Request) => answerMcp(request, WIKI);

export function startMcpServer() {
  const server = Bun.serve({
    port: 0,
    fetch: answerAsWiki,
  });
  return {
    url: `http://localhost:${server.port}/mcp`,
    stop: () => server.stop(true),
  };
}
