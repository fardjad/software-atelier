/**
 * What somebody may do in the interface of Pi. The editor and its keys are those of Pi, and the test
 * plays the rest. `test/real/pi-filter.real.ts` types into the whole interface.
 */
import { describe, expect, test } from "bun:test";
import {
  CustomEditor,
  type ExtensionAPI,
  type ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { KeybindingsManager } from "../../../../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { BUILTIN_SLASH_COMMANDS } from "../../../../node_modules/@earendil-works/pi-coding-agent/dist/core/slash-commands.js";
import {
  CLEAR_COMMAND,
  createPiFilter,
  createRules,
  type FilterHost,
  PI_COMMANDS,
  RELOAD_COMMAND,
} from "./pi-filter.ts";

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

test("every built-in command that does not fit is off", () => {
  const names = BUILTIN_SLASH_COMMANDS.map((command) => command.name);
  // If this fails after an update of Pi, decide whether the new commands fit.
  for (const name of [...WORKS, ...WITHOUT_TASK, ...SPECIAL]) {
    expect(names).toContain(name);
  }
  const { check } = createRules(
    { shutDown: () => {}, noShell: "Shell commands are off" },
    () => ["tidy", "login"],
  );
  const answer = (text: string, isIdle = true) => check(text, () => isIdle);
  const known = new Set([...WORKS, ...WITHOUT_TASK, ...SPECIAL]);
  const refused = [...names, "debug"].filter((name) => !known.has(name));
  expect(refused.length).toBeGreaterThan(10);
  for (const name of refused) {
    expect(answer(`/${name}`)).toStartWith(`/${name} is not available here.`);
  }
  for (const name of [...WORKS, ...WITHOUT_TASK, "tidy"]) {
    expect([name, answer(`/${name} now`)]).toEqual([name, undefined]);
  }
  for (const name of WITHOUT_TASK) {
    expect(answer(`/${name}`, false)).toContain("Stop the task first");
  }
});

test("knows every command of Pi itself", () => {
  expect([...PI_COMMANDS].sort()).toEqual(
    BUILTIN_SLASH_COMMANDS.map((command) => command.name).sort(),
  );
});

const ENTER = "\r";
const ALT_ENTER = "\x1b\r";
const CTRL_C = "\x03";
const CTRL_D = "\x04";

type UI = ExtensionCommandContext["ui"];
type EditorFactory = NonNullable<Parameters<UI["setEditorComponent"]>[0]>;
type Provider = ReturnType<Parameters<UI["addAutocompleteProvider"]>[0]>;
type Handler = (event: object, ctx: unknown) => unknown;

/** The filter, in a conversation that the test plays. */
function open(
  host: Partial<FilterHost> = {},
  /** An editor that another extension had set before. */
  earlier?: EditorFactory,
) {
  const handlers = new Map<string, Handler>();
  const commands = new Map<
    string,
    (args: string, ctx: unknown) => Promise<void>
  >();
  const told: string[] = [];
  const sent: string[] = [];
  const did: string[] = [];
  let isIdle = true;
  let editor: CustomEditor | undefined;
  let menu: Provider | undefined;

  const tui = {
    requestRender: () => {},
    terminal: { rows: 40, columns: 110 },
  } as unknown as TUI;
  /** Pi makes the editor, and sets what its keys do afterwards. */
  const setEditor = (make: EditorFactory | undefined) => {
    if (!make) throw new Error("The editor of Pi has none of the rules");
    const made = make(
      tui,
      { borderColor: (text: string) => text } as Parameters<EditorFactory>[1],
      new KeybindingsManager(),
    ) as CustomEditor;
    made.onSubmit = (text) => void sent.push(text);
    made.onCtrlD ??= () => did.push("exit");
    made.onAction("app.clear", () => did.push("clear or exit"));
    made.onAction("app.message.followUp", () =>
      sent.push(`later: ${made.getText()}`),
    );
    for (const action of ["new", "fork", "resume", "tree"] as const) {
      made.onAction(`app.session.${action}`, () => did.push(action));
    }
    made.onAction("app.model.select", () => did.push("model"));
    editor = made;
  };
  const ui = {
    getEditorComponent: () => earlier,
    setEditorComponent: setEditor,
    notify: (text: string) => void told.push(text),
    addAutocompleteProvider: (add: (base: Provider) => Provider) => {
      menu = add({
        getSuggestions: async (_lines: string[]) => ({
          prefix: "/",
          items: [
            ...["model", "login", "fork", RELOAD_COMMAND, "skill:tidy"],
            "src/new",
          ].map((value) => ({ value, label: value })),
        }),
        applyCompletion: () => ({ lines: [], cursorLine: 0, cursorCol: 0 }),
      } as unknown as Provider);
    },
  };
  const ask = (name: string, event: object = {}) =>
    handlers.get(name)?.(event, ctx);
  const ctx = {
    mode: "tui",
    ui,
    isIdle: () => isIdle,
    newSession: async () => {
      if (!ask("session_before_switch", { reason: "new" })) did.push("cleared");
    },
    reload: async () => void did.push("reloaded"),
  };
  createPiFilter({ shutDown: () => did.push("shut down"), ...host })({
    on: (name: string, handler: Handler) => void handlers.set(name, handler),
    registerCommand: (
      name: string,
      { handler }: { handler: (args: string, ctx: unknown) => Promise<void> },
    ) => void commands.set(name, handler),
    getCommands: () =>
      [...commands.keys(), "skill:tidy"].map((name) => ({ name })),
  } as unknown as ExtensionAPI);
  ask("session_start");

  const key = (data: string) => editor?.handleInput(data);
  return {
    told,
    sent,
    did,
    ask,
    key,
    type: (text: string, enter = ENTER) => {
      for (const c of text) key(c);
      key(enter);
    },
    text: () => editor?.getText(),
    work: () => {
      isIdle = false;
    },
    /** As another extension does it after the start. */
    replaceEditor: (make?: EditorFactory) => ui.setEditorComponent(make),
    run: (name: string) => commands.get(name)?.("", ctx),
    menu: async (typed: string) =>
      (
        await menu?.getSuggestions([typed], 0, typed.length, {
          signal: new AbortController().signal,
        })
      )?.items.map((i) => i.value),
  };
}

describe("the editor", () => {
  test("lets through what is for Pi, and says why something is not", () => {
    const pi = open({ noShell: "Shell commands are off" });
    for (const text of ["Hello", "/model", "/skill:tidy now", "/clear"]) {
      pi.type(text);
    }
    expect(pi.sent).toEqual(["Hello", "/model", "/skill:tidy now", "/clear"]);
    expect(pi.told).toEqual([]);
    pi.sent.length = 0;
    for (const text of ["/login", "  /new", "!echo hello"]) {
      pi.type(text);
      expect(pi.text()).toBe("");
    }
    expect(pi.sent).toEqual([]);
    expect(pi.told).toEqual([
      "/login is not available here. Atelier manages the access to models for all agents.",
      "Use /clear to empty the context.",
      "Shell commands are off",
    ]);
  });

  test("has the same rules for a message that waits until the task is over", () => {
    const pi = open();
    pi.work();
    pi.type("And then this", ALT_ENTER);
    expect(pi.sent).toEqual(["later: And then this"]);
    pi.key(CTRL_C);
    pi.type("/resume", ALT_ENTER);
    pi.type("/tree", ALT_ENTER);
    expect(pi.sent).toHaveLength(1);
    expect(pi.told).toEqual([
      expect.stringContaining("/resume is not available here."),
      "Stop the task first to use /tree.",
    ]);
  });

  test("never ends the process or changes the conversation with a key", () => {
    const pi = open();
    pi.type("/quit");
    expect(pi.did).toEqual(["shut down"]);
    expect(pi.sent).toEqual([]);
    pi.key(CTRL_D);
    for (const c of "half a text") pi.key(c);
    pi.key(CTRL_C);
    expect(pi.text()).toBe("");
    pi.key(CTRL_C);
    expect(pi.did).toEqual(["shut down"]);
  });

  test("keeps only the actions that fit", () => {
    let made: CustomEditor | undefined;
    open({}, (...args) => {
      made = new CustomEditor(...args);
      return made;
    });
    expect([...(made?.actionHandlers.keys() ?? [])]).toEqual([
      "app.clear",
      "app.message.followUp",
      "app.model.select",
    ]);
  });

  test("has the rules also if another extension brings one, before or after", () => {
    const own: EditorFactory = (...args) => new CustomEditor(...args);
    for (const pi of [open({}, own), open(), open()]) {
      pi.type("/login");
      expect(pi.told).toHaveLength(1);
      // The last two get another editor, or the one of Pi again.
      pi.replaceEditor(own);
      pi.type("/login");
      pi.replaceEditor(undefined);
      pi.type("/login");
      expect(pi.told).toHaveLength(3);
      expect(pi.sent).toEqual([]);
    }
  });
});

test("only /clear replaces the conversation, and only without a task", async () => {
  const pi = open();
  const cancelled = { cancel: true };
  expect(pi.ask("session_before_switch", { reason: "new" })).toEqual(cancelled);
  expect(pi.ask("session_before_switch", { reason: "resume" })).toEqual(
    cancelled,
  );
  expect(pi.ask("session_before_fork")).toEqual(cancelled);
  await pi.run(CLEAR_COMMAND);
  expect(pi.did).toEqual(["cleared"]);
  expect(pi.ask("session_before_switch", { reason: "new" })).toEqual(cancelled);
  pi.work();
  await pi.run(CLEAR_COMMAND);
  expect(pi.did).toEqual(["cleared"]);
  expect(pi.told).toEqual(["Stop the task first to use /clear."]);
});

test("a shell command runs only if the agent has a shell", () => {
  expect(open().ask("user_bash")).toBeUndefined();
  expect(open({ noShell: "No shell" }).ask("user_bash")).toMatchObject({
    result: { output: "No shell", exitCode: 1 },
  });
});

test("the menu has no command that is off, and leaves paths alone", async () => {
  const pi = open();
  expect(await pi.menu("/")).toEqual(["model", "skill:tidy", "src/new"]);
  expect(await pi.menu("/model x")).toContain("login");
});
