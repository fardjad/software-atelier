import { expect, test } from "bun:test";
import {
  EXTERNAL_AGENT_ID,
  externalAgentIdFrom,
} from "../../../model/agents/index.ts";
import { shellQuote } from "../../shared/shell-quote.ts";
import { connectPrompt } from "./connect-prompt.ts";

const promptFor = (
  name: string,
  roles: readonly string[] = [],
  { shared = false } = {},
) =>
  connectPrompt({
    name,
    roles: roles.map((id) => ({ id, work: `Work of the ${id}` })),
    initiative: { id: "shop", title: "Shop" },
    workspaceDir: "/home/me/my shop/.atelier",
    url: "http://localhost:4173",
    shared,
  });

test("the prompt has the name, the initiative, and the workspace", () => {
  const prompt = promptFor(" Night owl ");
  expect(prompt).toContain(
    "`atelier listen --agent night-owl --name 'Night owl' --initiative shop --workspace '/home/me/my shop/.atelier' --once`",
  );
  expect(prompt).toContain("http://localhost:4173");
  expect(promptFor("owl")).toContain("--agent owl --initiative");
});

test("an agent gets a key first", () => {
  const prompt = promptFor("owl");
  expect(prompt).toContain(
    "1. Get a key: `atelier auth request --workspace '/home/me/my shop/.atelier'`",
  );
  expect(prompt).toContain("http://localhost:4173/allow");
  expect(prompt).toContain("4. Do the tasks");
});

test("an agent on another machine gets the address, and no folder of this one", () => {
  const prompt = connectPrompt({
    name: "owl",
    roles: [],
    initiative: { id: "shop", title: "Shop" },
    url: "https://atelier.example.com",
    shared: false,
  });
  expect(prompt).toContain(
    "`atelier auth request-from https://atelier.example.com --workspace .atelier`",
  );
  expect(prompt).toContain("https://atelier.example.com/allow");
  expect(prompt).toContain("--initiative shop --workspace .atelier --once");
  expect(prompt).toContain("Run all commands in the folder of the project");
});

test("an agent with some roles gets them in its command", () => {
  const prompt = promptFor("Critic", ["reviewer", "researcher"]);
  expect(prompt).toContain("--role reviewer --role researcher");
  expect(prompt).toContain("- reviewer: Work of the reviewer");
});

test("only a shared agent says that it is shared", () => {
  expect(promptFor("owl")).not.toContain("--shared");
  expect(promptFor("owl", ["reviewer"], { shared: true })).toContain(
    "--role reviewer --shared --initiative",
  );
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
