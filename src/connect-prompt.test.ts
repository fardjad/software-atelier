import { expect, test } from "bun:test";
import { connectPrompt } from "./infrastructure/web/client/agents/connect-prompt.ts";
import {
  EXTERNAL_AGENT_ID,
  externalAgentIdFrom,
} from "./model/external-agents.ts";
import { shellQuote } from "./model/shell-quote.ts";

const promptFor = (name: string, roles: readonly string[] = []) =>
  connectPrompt({
    name,
    roles: roles.map((id) => ({ id, work: `Work of the ${id}` })),
    initiative: { id: "shop", title: "Shop" },
    workspaceDir: "/home/me/my shop/.atelier",
    url: "http://localhost:4173",
  });

test("the prompt has the name, the initiative, and the workspace", () => {
  const prompt = promptFor(" Night owl ");
  expect(prompt).toContain(
    "`atelier listen --agent night-owl --name 'Night owl' --initiative shop --workspace '/home/me/my shop/.atelier' --once`",
  );
  expect(prompt).toContain("http://localhost:4173");
  expect(promptFor("owl")).toContain("--agent owl --initiative");
});

test("an agent with some roles gets them in its command", () => {
  const prompt = promptFor("Critic", ["reviewer", "researcher"]);
  expect(prompt).toContain("--role reviewer --role researcher");
  expect(prompt).toContain("- reviewer: Work of the reviewer");
});

test("a name becomes an id that a listener accepts", () => {
  for (const name of ["Zoë's agent", "GPT 5.1", "--x--", "a/b"]) {
    expect(externalAgentIdFrom(name)).toMatch(EXTERNAL_AGENT_ID);
  }
  expect(externalAgentIdFrom("Zoë's agent")).toBe("zoe-s-agent");
  expect(externalAgentIdFrom("猫")).toBe("");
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
