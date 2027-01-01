/** What people click to run agents, from the click to what an instance or the controller gets. */
import { afterEach, expect, test } from "bun:test";
import type { McpConnections } from "../src/infrastructure/adapters/mcp/connections.ts";
import type { McpServer } from "../src/infrastructure/protocol/agents.ts";
import {
  accessTo,
  cleanUpAgents,
  modelService,
  setUpAgents,
} from "./support/agent-harness.ts";
import { until } from "./support/turns.ts";

afterEach(cleanUpAgents);

test("the console shows what the agent draws, and sends it what you type", async () => {
  const web = await setUpAgents();
  const { instance } = web.connect();
  await web.comment("Shorten the goals");
  const editor = await instance();
  await until("the task", () => editor.prompt());
  const browser = await web.browse("/agents/instances/editor-1");
  const sent = () =>
    editor.told
      .filter((t) => t.name === "console")
      .map((t) => t.data as { readonly type: string; readonly data?: string });
  await until("somebody looks", () => sent().some((m) => m.type === "show"));
  editor.events.hear("draw", { text: "Which \u001b[1mtone\u001b[0m?" });
  await browser.sees("Which tone?");
  await browser.press("Terminal input", "Kind\r");
  const typed = () =>
    sent()
      .map((m) => m.data ?? "")
      .join("");
  await until("what you typed", () => typed() === "Kind\r");

  await browser.click("Stop task");
  await until("it stops", () => editor.has("interrupt"));
  await browser.click("Shut down");
  await browser.sees("editor-1 is not running anymore");
  expect(editor.stopped).toBe(true);
});

test("the costs lead to the task, and a limit for the day holds until you allow more", async () => {
  const web = await setUpAgents();
  const { instance } = web.connect();
  await web.comment("Shorten the goals");
  const editor = await instance();
  await until("the task", () => editor.prompt());
  editor.spend(0.5);
  await editor.finish("done", "Shorter");
  editor.settle();
  const browser = await web.browse("/agents/costs");
  await browser.sees("$0.50 in this initiative");
  await browser.fill(/^Limit for each day/, "0.2");
  await browser.click("Save");
  await browser.sees("$0.50 today. No new task starts until tomorrow.");
  await web.comment("Shorten them more", "other");
  await browser.click("Allow $0.20 more today");
  await until("the next task", () =>
    editor.prompt()?.includes("Shorten them more"),
  );
  await browser.gone("No new task starts until tomorrow");

  await browser.click(/^Shorten the goals Editor/);
  await browser.sees("Done by editor-1");
});

test("a new key replaces a rejected one, and you sign in to an MCP server", async () => {
  const service = modelService(() => "Hello", { keys: ["sk-new"] });
  const web = await setUpAgents();
  const wiki = { name: "wiki", address: "https://wiki.test", tools: [] };
  let server: McpServer = { ...wiki, login: true, status: "signed-out" };
  web.connect({}, accessTo(service.address, "sk-old"), undefined, {
    servers: (_setup, { onChange }): McpConnections => ({
      open: async () => onChange(),
      state: () => [server],
      problems: () => [],
      signIn: async () => {
        server = { ...server, signInPage: "https://wiki.test/sign-in" };
        onChange();
      },
      signOut: async () => {},
      check: async () => {},
      token: async () => null,
      refuse: async () => {},
      stop: () => {},
    }),
  });
  const browser = await web.browse("/agents/connections");
  await browser.sees("The key was rejected");
  await browser.fill("Key", "sk-new");
  await browser.click("Save");
  await browser.gone("The key was rejected");
  await browser.sees("Works");

  await browser.click("Sign in: wiki");
  await browser.sees("Open the page to sign in");
});
