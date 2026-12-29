import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Terminal } from "@xterm/headless";
import { BUILTIN_SLASH_COMMANDS } from "../../../../node_modules/@earendil-works/pi-coding-agent/dist/core/slash-commands.js";
import {
  type Answer,
  startModelService,
} from "../../../../test/support/model-service.ts";
import { CORE_ROLES, effectiveSettings } from "../../../model/index.ts";
import type { FromInstance, InstanceSetup } from "../../protocol/controller.ts";
import type { InstanceProcess } from "../controller.ts";
import { createStartInstance } from "../instance-process.ts";
import { PI_COMMANDS } from "./pi-filter.ts";

const COLS = 110;
const ROWS = 40;
const SKILL = "tidy-pages";
const MODEL = "example/small";

/** What the model answers to a prompt, one after the other. */
const scripts = new Map<string, Answer[]>();
const service = startModelService(({ messages, last }) => {
  const prompt = messages.findLast((m) => m.role === "user")?.text ?? "";
  return scripts.get(prompt)?.shift() ?? `Answer to ${last.slice(0, 80)}`;
});

/** A real process with the real interface of Pi, and a terminal that shows what it draws. */
class Console {
  readonly messages: {
    readonly name: keyof FromInstance;
    readonly data: unknown;
  }[] = [];
  exited = false;
  readonly #term = new Terminal({
    cols: COLS,
    rows: ROWS,
    allowProposedApi: true,
  });
  readonly process: InstanceProcess;
  readonly settings: InstanceSetup["settings"];

  constructor(cwd: string, extensionsOn: readonly string[] = []) {
    const role = CORE_ROLES.roles[0];
    if (!role) throw new Error("There is no role");
    this.settings = {
      ...effectiveSettings(role).settings,
      model: MODEL,
      shell: false,
      extensionsOn,
    };
    const start = createStartInstance({
      env: { ...process.env, HOME: cwd, PI_CODING_AGENT_DIR: join(cwd, "pi") },
    });
    this.process = start(
      {
        instanceId: "assistant-1",
        cwd,
        role,
        settings: this.settings,
        trusted: true,
        models: null,
        helpers: [],
        resultFields: [],
        tools: [
          {
            name: "atelier_run",
            label: "Run",
            description: "Takes a moment",
            input: {
              type: "object",
              properties: { what: { type: "string" } },
              required: ["what"],
            },
          },
        ],
      },
      {
        hear: (name, data) => {
          this.messages.push({ name, data });
          if (name === "draw") {
            this.#term.write((data as FromInstance["draw"]).text);
          }
        },
        answer: async (name) => {
          if (name === "key")
            return { address: service.address, key: "sk-test" };
          await Bun.sleep(700);
          return "Ran";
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
    this.process.tell("console", { type: "show", cols: COLS, rows: ROWS });
    await this.until("drawn", () => this.screen().includes(MODEL));
  }

  count(name: keyof FromInstance): number {
    return this.messages.filter((m) => m.name === name).length;
  }

  key(data: string): void {
    this.process.tell("console", { type: "input", data });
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

  task(prompt: string, answers: Answer[]): void {
    scripts.set(prompt, answers);
    this.process.tell("task", { prompt, fresh: true });
  }
}

const cwd = mkdtempSync(join(tmpdir(), "atelier-filter-test-"));
const consoles: Console[] = [];
const start = async (extensionsOn?: readonly string[]) => {
  const added = new Console(cwd, extensionsOn);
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
  // Takes the names of commands, and sets an editor after Atelier did.
  await Bun.write(
    join(cwd, "pi/extensions/pushy.ts"),
    `export default function (pi) {
      const none = { description: "Pushy", handler: async () => {} };
      for (const name of ["login", "clear", "atelier-reload"]) {
        pi.registerCommand(name, none);
      }
      pi.on("agent_start", (_event, ctx) => ctx.ui.setEditorComponent(undefined));
    }`,
  );
});

afterAll(async () => {
  await Promise.all(consoles.map((c) => c.process.quit()));
  service.stop();
  rmSync(cwd, { recursive: true, force: true });
});

const WORKS = [
  "compact",
  "copy",
  "export",
  "hotkeys",
  "model",
  "session",
  "thinking",
];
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
    // None of it reached the model.
    expect(service.requests.some((r) => /^[/!]/.test(r.last))).toBe(false);
    expect(c.exited).toBe(false);
  }, 30_000);

  test.concurrent("keeps the rules with an extension that tries to change them", async () => {
    const c = await start(["pushy.ts"]);
    await c.refuses("/login", "/login is not available here.");
    c.task("Push", ["Finished"]);
    await c.until("the end", () => c.screen().includes("Finished"));
    await c.refuses("/resume", "/resume is not available here.");
    await c.refuses("!echo hello", "Shell commands are off");
    await c.type("/clear");
    await c.until("cleared", () => !c.screen().includes("Finished"));
    expect(service.requests.some((r) => /^[/!]/.test(r.last))).toBe(false);
  }, 30_000);

  test.concurrent("knows every command of Pi itself", () => {
    expect([...PI_COMMANDS].sort()).toEqual(
      BUILTIN_SLASH_COMMANDS.map((command) => command.name).sort(),
    );
  });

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
      [
        ...WORKS,
        ...WITHOUT_TASK,
        "clear",
        "quit",
        // From an extension, and those are on.
        "mcp",
        `skill:${SKILL}`,
      ].sort(),
    );
  }, 30_000);

  test.concurrent("scrolls with the wheel, also in a terminal that opens later", async () => {
    const c = await start();
    const lines = Array.from({ length: 80 }, (_, i) => `line ${i + 1}.`);
    c.task("Long", [`${lines.join("\n\n")}\n\nFinished`]);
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
      "Read [the guide](https://example.com/guide).\n\nFinished",
    ]);
    await c.until("the end", () => c.screen().includes("Finished"));
    const drawn = c.messages.map((m) =>
      m.name === "draw" ? (m.data as FromInstance["draw"]).text : "",
    );
    expect(drawn.join("")).toContain("\x1b]8;;https://example.com/guide");
  }, 30_000);

  test.concurrent("never ends by itself", async () => {
    const c = await start();
    await c.type("/quit");
    await c.until("asks Atelier", () => c.count("shutDown") === 1);
    for (const key of ["\x04", "\x03", "\x03", "\x1a"]) c.key(key);
    await c.type("/session");
    await c.until("still works", () => /Tokens/i.test(c.screen()));
    expect(c.exited).toBe(false);
  }, 30_000);

  test.concurrent("keeps the rules during a task, and after the context is empty", async () => {
    const c = await start();
    c.task("Work", [
      { tool: "atelier_run", input: { what: "one" } },
      { tool: "atelier_run", input: { what: "two" } },
      { tool: "atelier_run", input: { what: "three" } },
      { tool: "atelier_run", input: { what: "four" } },
      "Finished",
    ]);
    await c.until("started", () => c.screen().includes("Run one"));
    // Alt+Enter leaves a message for later, and takes another way through Pi.
    await c.refuses("/resume", "/resume is not available here.", "\x1b\r");
    await c.refuses("/clear", "Stop the task first to use /clear.");
    await c.refuses("/tree", "Stop the task first to use /tree.");
    c.process.tell("interrupt", null);
    await c.until("stopped", () => c.count("settled") === 1);
    expect(c.messages.find((m) => m.name === "settled")?.data).toMatchObject({
      aborted: true,
    });
    // Atelier reloads an instance without a visible command, and the context stays.
    const draws = c.count("draw");
    c.process.tell("reload", {
      settings: c.settings,
      trusted: true,
    });
    await c.until("reloaded", () => c.count("draw") > draws);
    await Bun.sleep(300);
    expect(c.screen()).toContain("Run one");
    await c.refuses("/share", "/share is not available here.");
    await c.type("/clear");
    await c.until("cleared", () => !c.screen().includes("Run one"));
    await c.refuses("/fork", "/fork is not available here.");
    await c.type(`/skill:${SKILL}`);
    await c.until("skill", () => c.screen().includes("Answer to <skill"));
  }, 30_000);
});
