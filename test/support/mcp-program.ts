/** The MCP server of `mcp-server.ts` as a program, which reads and writes lines. */
import { createInterface } from "node:readline";
import { answerAsWiki } from "./mcp-server.ts";

createInterface({ input: process.stdin }).on("line", async (body) => {
  const request = new Request("http://localhost", { method: "POST", body });
  const answer = await (await answerAsWiki(request)).text();
  if (answer) process.stdout.write(`${answer}\n`);
});
