import { expect, test } from "bun:test";
import {
  EXTERNAL_AGENT_ID,
  externalAgentIdFrom,
} from "../../../model/agents/index.ts";
import {
  type CommandSystem,
  shellNote,
  shellQuote,
} from "../../shared/shell-quote.ts";
import { connectPrompt } from "./connect-prompt.ts";

const promptFor = (
  name: string,
  roles: readonly string[] = [],
  {
    shared = false,
    system = "unix" as CommandSystem,
    workspaceDir = "/home/me/my shop/.atelier",
  } = {},
) =>
  connectPrompt({
    name,
    roles: roles.map((id) => ({ id, work: `Work of the ${id}` })),
    initiative: { id: "shop", title: "Shop" },
    workspaceDir,
    system,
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
    system: "unknown",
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

test("the quotes are for the machine of the agent, and not for this one", () => {
  const prompt = promptFor("Night owl", [], {
    system: "windows",
    workspaceDir: "C:\\my shop\\.atelier",
  });
  expect(prompt).toContain(
    `\`atelier listen --agent night-owl --name "Night owl" --initiative shop --workspace "C:\\my shop\\.atelier" --once\``,
  );
  expect(prompt).not.toContain("Run all commands");
  expect(
    promptFor("owl", [], { system: "windows", workspaceDir: "C:\\$shop" }),
  ).toContain("1. Run all commands (in PowerShell or Git Bash).");
});

test("a text with special characters is one word for a shell", () => {
  expect(shellQuote("/home/me/.atelier", "unix")).toBe("/home/me/.atelier");
  const text = "it's $HOME `x`";
  expect(shellQuote(text, "unix")).toBe("'it'\\''s $HOME `x`'");
});

test("on Windows, a text has quotes for every shell, or a note says for which", () => {
  const all = [".atelier", "C:\\a b\\.atelier", "D:\\", "\\\\nas\\a b", "it's"];
  expect(all.map((text) => shellQuote(text, "windows"))).toEqual([
    ".atelier",
    `"C:\\a b\\.atelier"`,
    `"D:\\\\"`,
    `"//nas/a b"`,
    `"it's"`,
  ]);
  expect(all.map((text) => shellNote(text, "windows")).join("")).toBe("");
  for (const [text, quoted, note] of [
    ["C:\\$a", "'C:\\$a'", " (in PowerShell or Git Bash)"],
    ["C:\\%A%", `"C:\\%A%"`, " (in PowerShell or Git Bash)"],
    ["C:\\$it's", "'C:\\$it'\\''s'", " (in Git Bash)"],
  ] as const) {
    expect(shellQuote(text, "windows")).toBe(quoted);
    expect(shellNote(text, "windows")).toBe(note);
  }
  expect(shellNote("$a", "unix")).toBe("");
});

test("nothing in a name runs on a machine that nobody knows", () => {
  expect(shellQuote("Night owl", "unknown")).toBe(`"Night owl"`);
  for (const name of ["$(id)", "`id`", "a $b", "a!b", 'a"b', "a\\b", "%a% b"]) {
    expect(shellQuote(name, "unknown")).toBe(`'${name}'`);
  }
  expect(shellQuote("it's $(id)", "unknown")).toBe("'it'\\''s $(id)'");
});
