import { expect, test } from "bun:test";
import {
  AGENT_KINDS,
  connectPrompt,
} from "./infrastructure/web/client/agents/connect-prompt.ts";
import { shellQuote } from "./model/shell-quote.ts";

const promptFor = (id: string, capabilities: readonly string[] = []) => {
  const kind = AGENT_KINDS.find((k) => k.id === id);
  if (!kind) throw new Error(`No kind ${id}`);
  return connectPrompt({
    kind,
    capabilities: capabilities.map((c) => ({ id: c, description: `Do ${c}` })),
    initiative: { id: "shop", title: "Shop" },
    workspaceDir: "/home/me/my shop/.atelier",
    url: "http://localhost:4173",
  });
};

test("the prompt names the agent, the initiative, and the workspace", () => {
  const prompt = promptFor("claude-code");
  expect(prompt).toContain(
    "`atelier listen --agent claude-code --name 'Claude Code' --initiative shop --workspace '/home/me/my shop/.atelier' --once`",
  );
  expect(prompt).toContain("in the background");
  expect(prompt).toContain("http://localhost:4173");
  expect(prompt).not.toContain("--can");
});

test("a text with special characters is one word for a shell", () => {
  expect(shellQuote("/home/me/.atelier")).toBe("/home/me/.atelier");
  const text = "it's $HOME `x`";
  const { stdout } = Bun.spawnSync([
    "sh",
    "-c",
    `printf %s ${shellQuote(text)}`,
  ]);
  expect(stdout.toString()).toBe(text);
});

test("an agent for some kinds of work gets a name and capabilities for them", () => {
  const prompt = promptFor("codex", ["review", "research"]);
  expect(prompt).toContain("--agent codex-review-research");
  expect(prompt).toContain("--can review --can research");
  expect(prompt).toContain("- review: Do review");
  expect(prompt).toContain("in the foreground");
  expect(promptFor("my-agent")).toContain("Replace `my-agent`");
});
