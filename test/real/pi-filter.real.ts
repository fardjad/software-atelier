/**
 * Types into the whole interface of Pi, which has timers of its own. This is the contract that
 * `pi-filter.ts` needs: an update of Pi could change a hook without an error.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Terminal } from "@xterm/headless";
import type { InstanceProcess } from "../../src/infrastructure/controller/controller.ts";
import type {
  FromInstance,
  InstanceSetup,
} from "../../src/infrastructure/protocol/controller.ts";
import { CORE_ROLES, effectiveSettings } from "../../src/model/index.ts";
import { cleanUpAgents, piInstances } from "../support/agent-harness.ts";
import { temporaryFolder } from "../support/memory-disk.ts";
import { type Answer, startModelService } from "../support/model-service.ts";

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

/** The real interface of Pi, and a terminal that shows what it draws. */
class Console {
  readonly messages: {
    readonly name: keyof FromInstance;
    readonly data: unknown;
  }[] = [];
  exited = false;
  /** A tool runs until the test gives its result. */
  readonly toolResult = Promise.withResolvers<string>();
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
    this.process = startPi(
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
          return name === "tool" ? this.toolResult.promise : "";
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
    const end = performance.now() + 8_000;
    while (!check()) {
      if (performance.now() > end) {
        throw new Error(`Never happened: ${what}\n${this.screen()}`);
      }
      await Bun.sleep(1);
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
    await Bun.sleep(25);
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

const cwd = await temporaryFolder();
const startPi = await piInstances({ home: cwd, piDir: join(cwd, "pi") });
const start = async (extensionsOn?: readonly string[]) => {
  const added = new Console(cwd, extensionsOn);

  await added.open();
  return added;
};

beforeAll(async () => {
  const dir = join(cwd, ".agents/skills", SKILL);
  await mkdir(dir, { recursive: true });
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
  // Ends the instances, and removes their home folder.
  await cleanUpAgents();
  service.stop();
});

const LIMIT = 30_000;

test(
  "refuses what does not fit also during a task, after a reload, and after the context is empty",
  async () => {
    const c = await start();
    await c.refuses("/import /etc/hostname", "/import is not available here.");
    await c.refuses("!echo hello", "Shell commands are off");
    c.task("Work", [
      { tool: "atelier_run", input: { what: "one" } },
      "Finished",
    ]);
    await c.until("started", () => c.screen().includes("Run one"));
    // Alt+Enter leaves a message for later, and takes another way through Pi.
    await c.refuses("/resume", "/resume is not available here.", "\x1b\r");
    await c.refuses("/clear", "Stop the task first to use /clear.");
    c.process.tell("interrupt", null);
    c.toolResult.resolve("Ran");
    await c.until("stopped", () => c.count("settled") === 1);
    expect(c.messages.find((m) => m.name === "settled")?.data).toMatchObject({
      aborted: true,
    });
    // Atelier reloads an instance without a visible command, and the context stays.
    const draws = c.count("draw");
    c.process.tell("reload", { settings: c.settings, trusted: true });
    await c.until("reloaded", () => c.count("draw") > draws);
    await c.until("the same context", () => c.screen().includes("Run one"));
    await c.refuses("/share", "/share is not available here.");
    await c.type("/clear");
    await c.until("cleared", () => !c.screen().includes("Run one"));
    await c.refuses("/fork", "/fork is not available here.");
    await c.type(`/skill:${SKILL}`);
    await c.until("skill", () => c.screen().includes("Answer to <skill"));
    expect(service.requests.some((r) => /^[/!]/.test(r.last))).toBe(false);
  },
  LIMIT,
);

test(
  "never ends by itself",
  async () => {
    const c = await start();
    await c.type("/quit");
    await c.until("asks Atelier", () => c.count("shutDown") === 1);
    for (const key of ["\x04", "\x03", "\x03", "\x1a"]) c.key(key);
    await c.type("/session");
    await c.until("still works", () => /Tokens/i.test(c.screen()));
    expect(c.exited).toBe(false);
  },
  LIMIT,
);

test(
  "keeps the rules with an extension that tries to change them",
  async () => {
    const c = await start(["pushy.ts"]);
    await c.refuses("/login", "/login is not available here.");
    c.task("Push", ["Finished"]);
    await c.until("the end", () => c.screen().includes("Finished"));
    await c.refuses("/resume", "/resume is not available here.");
    await c.type("/clear");
    await c.until("cleared", () => !c.screen().includes("Finished"));
  },
  LIMIT,
);

test(
  "its menu has the skills, and no command that is off",
  async () => {
    const c = await start();
    const seen = new Set<string>();
    c.key("/");
    await c.until("menu", () => /^→ \S+ {2}/m.test(c.screen()));
    for (let i = 0; i < 25; i++) {
      for (const line of c.screen().split("\n")) {
        const name = /^(?:→| ) ([\w:-]+) {2,}\S/.exec(line)?.[1];
        if (name) seen.add(name);
      }
      const before = c.count("draw");
      c.key("\x1b[B");
      await c.until("drawn again", () => c.count("draw") > before);
    }
    expect([...seen]).toContain(`skill:${SKILL}`);
    expect([...seen]).toContain("model");
    for (const name of ["login", "new", "resume", "atelier-reload"]) {
      expect([...seen]).not.toContain(name);
    }
  },
  LIMIT,
);

test(
  "marks links for the browser, and scrolls with the wheel in a terminal that opens later",
  async () => {
    const c = await start();
    const lines = Array.from({ length: 80 }, (_, i) => `line ${i + 1}.`);
    const link = "[the guide](https://example.com/guide)";
    c.task("Long", [`${link}\n\n${lines.join("\n\n")}\n\nFinished`]);
    await c.until("the end", () => c.screen().includes("Finished"));
    expect(c.screen()).not.toContain("line 1.");
    // Pi turned the mouse on at its start, when no terminal was there.
    expect(c.mouse()).not.toBe("none");
    for (let i = 0; i < 70; i++) c.key("\x1b[<64;10;10M");
    await c.until("the start", () => c.screen().includes("line 1."));
    const drawn = c.messages.map((m) =>
      m.name === "draw" ? (m.data as FromInstance["draw"]).text : "",
    );
    expect(drawn.join("")).toContain("\x1b]8;;https://example.com/guide");
    c.key("\x1b[1;5F");
    await c.until("the end again", () => c.screen().includes("Finished"));
  },
  LIMIT,
);
