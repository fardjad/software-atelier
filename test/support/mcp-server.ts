/** An MCP server for tests. It has two tools, and says how it was started. */
import { createInterface } from "node:readline";

const TOOLS = ["search", "delete_page"].map((name) => ({
  name,
  description: `Test tool ${name}`,
  inputSchema: { type: "object", properties: {} },
}));

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const answers: Record<string, unknown> = {
    initialize: {
      protocolVersion: params?.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "test", version: "1" },
    },
    "tools/list": { tools: TOOLS },
    "tools/call": {
      content: [
        {
          type: "text",
          text: `${params?.name} answered from process ${process.pid}`,
        },
      ],
    },
    ping: {},
  };
  const result = answers[method];
  const answer = result
    ? { result }
    : { error: { code: -32601, message: "Unknown method" } };
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: "2.0", id, ...answer })}\n`,
  );
});
