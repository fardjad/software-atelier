import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Terminal } from "@xterm/headless";
import { BUILTIN_SLASH_COMMANDS } from "../../../node_modules/@earendil-works/pi-coding-agent/dist/core/slash-commands.js";
import { CORE_AGENTS, effectiveSettings } from "../../model/index.ts";
import {
  type InstanceProcess,
  startInstanceProcess,
} from "./simulated-instance/process.ts";
import type { FromInstance, Step } from "./simulated-instance/protocol.ts";

const COLS = 110;
const ROWS = 40;
const SKILL = "tidy-pages";

/** A real process with the real interface of Pi, and a terminal that shows what it draws. */
class Console {
  readonly messages: FromInstance[] = [];
  exited = false;
  readonly #term = new Terminal({
    cols: COLS,
    rows: ROWS,
    allowProposedApi: true,
  });
  readonly process: InstanceProcess;

  constructor(cwd: string) {
    const agent = CORE_AGENTS.agents[0];
    if (!agent) throw new Error("There is no agent");
    const { settings } = effectiveSettings(agent);
    this.process = startInstanceProcess(
      { agent, settings, models: ["example/small"], tools: ["Run"], cwd },
      {
        onMessage: (message) => {
          this.messages.push(message);
          if (message.type === "draw") this.#term.write(message.data);
        },
        onExit: () => {
          this.exited = true;
        },
      },
    );
  }

  screen(): string {
    const buffer = this.#term.buffer.active;
    return Array.from(
      { length: ROWS },
      (_, i) =>
        buffer.getLine(buffer.viewportY + i)?.translateToString(true) ?? "",
    ).join("\n");
  }

  mouse(): string {
    return this.#term.modes.mouseTrackingMode;
  }

  async until(what: string, check: () => boolean): Promise<void> {
    const end = Date.now() + 8_000;
    while (!check()) {
      if (Date.now() > end) {
        throw new Error(`Never happened: ${what}\n${this.screen()}`);
      }
      await Bun.sleep(10);
    }
  }

  async open(): Promise<void> {
    await this.until("ready", () => this.count("ready") > 0);
    this.process.send({ type: "show", cols: COLS, rows: ROWS });
    await this.until("drawn", () => this.screen().includes("example/small"));
  }

  count(type: FromInstance["type"]): number {
    return this.messages.filter((m) => m.type === type).length;
  }

  key(data: string): void {
    this.process.send({ type: "input", data });
  }

  async type(text: string, enter = "\r"): Promise<void> {
    for (const c of text) this.key(c);
    await this.until(`typed ${text}`, () => this.screen().includes(text));
    // Pi looks for matching commands a moment later, and nobody types faster than that.
    await Bun.sleep(60);
    this.key(enter);
  }

  async refuses(text: string, why: string, enter?: string): Promise<void> {
    await this.type(text, enter);
    await this.until(`${text} is refused`, () => this.screen().includes(why));
  }

  task(prompt: string, steps: readonly Step[]): void {
    this.process.send({ type: "task", prompt, steps });
  }
}

const cwd = mkdtempSync(join(tmpdir(), "atelier-filter-test-"));
const consoles: Console[] = [];
const start = async () => {
  const added = new Console(cwd);
  consoles.push(added);
  await added.open();
  return added;
};

beforeAll(async () => {
  const dir = join(cwd, ".agents/skills", SKILL);
  mkdirSync(dir, { recursive: true });
  await Bun.write(
    join(dir, "SKILL.md"),
    `---\nname: ${SKILL}\ndescription: Tidies pages\n---\nTidy the pages.\n`,
  );
});

afterAll(() => {
  for (const c of consoles) c.process.stop();
  rmSync(cwd, { recursive: true, force: true });
});

const WORKS = ["compact", "copy", "hotkeys", "model", "session", "thinking"];
const WITHOUT_TASK = ["reload", "tree"];
const SPECIAL = ["new", "quit"];

describe("Pi in a console of Atelier", () => {
  test.concurrent("refuses every built-in command that does not fit", async () => {
    const c = await start();
    const names = BUILTIN_SLASH_COMMANDS.map((command) => command.name);
    // If this fails after an update of Pi, decide whether the new commands fit.
    for (const name of [...WORKS, ...WITHOUT_TASK, ...SPECIAL]) {
      expect(names).toContain(name);
    }
    const known = new Set([...WORKS, ...WITHOUT_TASK, ...SPECIAL]);
    const refused = [...names, "debug"].filter((name) => !known.has(name));
    expect(refused.length).toBeGreaterThan(10);
    for (const name of refused) {
      await c.refuses(`/${name}`, `/${name} is not available here.`);
    }
    await c.refuses("/import /etc/hostname", "/import is not available here.");
    await c.refuses("/new", "Use /clear to empty the context.");
    await c.refuses("!echo hello", "Shell commands are off");
    expect(c.count("chat")).toBe(0);
    expect(c.count("cleared")).toBe(0);
    expect(c.exited).toBe(false);
  }, 30_000);

  test.concurrent("leaves refused commands out of the menu", async () => {
    const c = await start();
    const seen = new Set<string>();
    c.key("/");
    await c.until("menu", () => /^→ \S+ {2}/m.test(c.screen()));
    for (let i = 0; i < 25; i++) {
      for (const line of c.screen().split("\n")) {
        const name = /^(?:→| ) ([\w:-]+) {2,}\S/.exec(line)?.[1];
        if (name) seen.add(name);
      }
      c.key("\x1b[B");
      await Bun.sleep(25);
    }
    expect([...seen].sort()).toEqual(
      [...WORKS, ...WITHOUT_TASK, "clear", "quit", `skill:${SKILL}`].sort(),
    );
  }, 30_000);

  test.concurrent("scrolls with the wheel, also in a terminal that opens later", async () => {
    const c = await start();
    const lines = Array.from({ length: 80 }, (_, i) => `line ${i + 1}.`);
    c.task("Long", [
      { kind: "text", text: lines.join("\n\n") },
      { kind: "result", status: "done", text: "Finished" },
    ]);
    await c.until("the end", () => c.screen().includes("Finished"));
    expect(c.screen()).not.toContain("line 1.");
    // Pi turned the mouse on at its start, when no terminal was there.
    expect(c.mouse()).not.toBe("none");
    for (let i = 0; i < 70; i++) c.key("\x1b[<64;10;10M");
    await c.until("the start", () => c.screen().includes("line 1."));
    c.key("\x1b[1;5F");
    await c.until("the end again", () => c.screen().includes("Finished"));
  }, 30_000);

  test.concurrent("marks links, so that the browser can open them", async () => {
    const c = await start();
    c.task("Link", [
      { kind: "text", text: "Read [the guide](https://example.com/guide)." },
      { kind: "result", status: "done", text: "Finished" },
    ]);
    await c.until("the end", () => c.screen().includes("Finished"));
    const drawn = c.messages.map((m) => (m.type === "draw" ? m.data : ""));
    expect(drawn.join("")).toContain("\x1b]8;;https://example.com/guide");
  }, 30_000);

  test.concurrent("never ends by itself", async () => {
    const c = await start();
    await c.type("/quit");
    await c.until("asks Atelier", () => c.count("shut-down") === 1);
    for (const key of ["\x04", "\x03", "\x03", "\x1a"]) c.key(key);
    await c.type("/session");
    await c.until("still works", () => /Tokens/i.test(c.screen()));
    expect(c.exited).toBe(false);
  }, 30_000);

  test.concurrent("keeps the rules during a task, and after the context is empty", async () => {
    const c = await start();
    c.task("Work", [
      { kind: "tool", name: "Run", input: "one", output: "1" },
      { kind: "tool", name: "Run", input: "two", output: "2" },
      { kind: "tool", name: "Run", input: "three", output: "3" },
      { kind: "tool", name: "Run", input: "four", output: "4" },
      { kind: "result", status: "done", text: "Finished" },
    ]);
    await c.until("started", () => c.screen().includes("Run one"));
    // Alt+Enter leaves a message for later, and takes another way through Pi.
    await c.refuses("/resume", "/resume is not available here.", "\x1b\r");
    await c.refuses("/clear", "Stop the task first to use /clear.");
    await c.refuses("/tree", "Stop the task first to use /tree.");
    c.process.send({ type: "stop" });
    await c.until("stopped", () => c.count("end") === 1);
    expect(c.messages.find((m) => m.type === "end")).toMatchObject({
      result: { status: "closed" },
    });
    // Atelier reloads an instance without a visible command, and the context stays.
    const draws = c.count("draw");
    c.process.send({ type: "reload" });
    await c.until("reloaded", () => c.count("draw") > draws);
    await Bun.sleep(300);
    expect(c.count("cleared")).toBe(0);
    expect(c.screen()).toContain("Run one");
    await c.refuses("/share", "/share is not available here.");
    await c.type("/clear");
    await c.until("cleared", () => c.count("cleared") === 1);
    await c.refuses("/fork", "/fork is not available here.");
    await c.type(`/skill:${SKILL}`);
    await c.until("skill", () =>
      c.screen().includes(`would now follow the skill ${SKILL}`),
    );
  }, 30_000);
});
