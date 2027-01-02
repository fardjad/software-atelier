/**
 * Keeps Pi's interface to what fits an instance that Atelier manages. It only uses public hooks of
 * Pi. If an update of Pi changes one of them, this could stop working without an error, so
 * `test/real/pi-filter.real.ts` types into the real interface.
 */
import {
  CustomEditor,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

/** Atelier uses this command to reload an instance. It is not in the menu. */
export const RELOAD_COMMAND = "atelier-reload";
export const CLEAR_COMMAND = "clear";

/** The commands of Pi itself. A test compares this with Pi. */
export const PI_COMMANDS: ReadonlySet<string> = new Set([
  "settings",
  "model",
  "tree",
  "thinking",
  "scoped-models",
  "export",
  "import",
  "share",
  "bug",
  "copy",
  "name",
  "session",
  "changelog",
  "hotkeys",
  "fork",
  "clone",
  "trust",
  "login",
  "logout",
  "new",
  "compact",
  "resume",
  "reload",
  "quit",
]);

export interface FilterHost {
  /** The person asked to end this instance. */
  readonly shutDown: () => void;
  /** Why shell commands are off. Without this, they are on. */
  readonly noShell?: string;
  /** More commands that are off, and why. */
  readonly off?: Readonly<Record<string, string>>;
  /** Called whenever Pi has a new editor, which happens for every new conversation. */
  readonly onInterface?: (tui: TUI) => void;
}

/**
 * Built-in commands that fit. Everything else that Pi itself defines is off, so a command that a
 * new version adds is off as well. Skills, prompt templates, and commands of extensions are on.
 */
const ALLOWED = new Set([
  "compact",
  "copy",
  "export",
  "hotkeys",
  "model",
  "reload",
  "session",
  "thinking",
  "tree",
]);

/** These replace what is loaded or shown, so they wait until there is no task. */
const IDLE_ONLY = new Set(["reload", "tree"]);

const SETTINGS = "Change the settings of this agent in Atelier.";
const OWN = "An instance keeps its own conversation.";
const ACCESS = "Atelier manages the access to models for all agents.";
const REASONS: Readonly<Record<string, string>> = {
  settings: SETTINGS,
  login: ACCESS,
  logout: ACCESS,
  "scoped-models": SETTINGS,
  resume: `${OWN} Finished tasks are listed in Atelier.`,
  import: OWN,
  fork: OWN,
  clone: `${OWN} Start another instance in Atelier.`,
  trust: "Atelier decides whether this project is trusted.",
};

/** Shortcuts for the same things, and shortcuts that only make sense in a real terminal. */
const BLOCKED_ACTIONS = new Set([
  "app.editor.external",
  "app.session.fork",
  "app.session.new",
  "app.session.resume",
  "app.session.tree",
  "app.suspend",
]);

/** Which of the texts that somebody types are for Pi. */
export function createRules(
  host: Pick<FilterHost, "shutDown" | "noShell" | "off">,
  /** The commands that are not from Pi itself. */
  added: () => readonly string[],
) {
  // Pi runs its own command also if an extension or a template has the same name.
  const isOwn = (name: string) =>
    !PI_COMMANDS.has(name) && added().includes(name);
  const isOff = (name: string) =>
    !isOwn(name) &&
    name !== "quit" &&
    (!ALLOWED.has(name) || host.off?.[name] !== undefined);

  /** Why this text is not for Pi, "" if it was handled here, or undefined to let it through. */
  const check = (text: string, isIdle: () => boolean): string | undefined => {
    if (text.startsWith("!")) return host.noShell;
    const name = /^\/([a-z][\w:.-]*)(?=\s|$)/i.exec(text)?.[1];
    if (!name) return undefined;
    if (name === "quit") {
      host.shutDown();
      return "";
    }
    if (name === "new") return "Use /clear to empty the context.";
    if (isOff(name)) {
      return `/${name} is not available here. ${host.off?.[name] ?? REASONS[name] ?? ""}`.trim();
    }
    if (IDLE_ONLY.has(name) && !isOwn(name) && !isIdle()) {
      return `Stop the task first to use /${name}.`;
    }
    return undefined;
  };
  return { isOff, check };
}

export const createPiFilter = (host: FilterHost) => (pi: ExtensionAPI) => {
  let clearing = false;
  const { isOff, check } = createRules(host, () =>
    pi.getCommands().map((c) => c.name),
  );

  pi.registerCommand(CLEAR_COMMAND, {
    description: "Empty the context of this instance",
    handler: async (_args, ctx) => {
      if (!ctx.isIdle()) {
        ctx.ui.notify("Stop the task first to use /clear.", "warning");
        return;
      }
      clearing = true;
      try {
        await ctx.newSession();
      } finally {
        clearing = false;
      }
    },
  });

  pi.registerCommand(RELOAD_COMMAND, {
    description: "Used by Atelier",
    handler: (_args, ctx) => ctx.reload(),
  });

  // The second layer: nothing else replaces the conversation, however it was started.
  pi.on("session_before_switch", (event) =>
    event.reason === "new" && clearing ? undefined : { cancel: true },
  );
  pi.on("session_before_fork", () => ({ cancel: true }));
  pi.on("user_bash", () =>
    host.noShell === undefined
      ? undefined
      : {
          result: {
            output: host.noShell,
            exitCode: 1,
            cancelled: false,
            truncated: false,
          },
        },
  );

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    // Another extension may have its own editor, for example with the keys of Vim.
    const inner = ctx.ui.getEditorComponent();
    type EditorFactory = NonNullable<typeof inner>;
    const guarded =
      (made: typeof inner): EditorFactory =>
      (tui, theme, keys) => {
        // Pi has Ctrl+Q for it on Windows, which closes some browsers.
        keys.setUserBindings({
          ...keys.getUserBindings(),
          "app.message.followUp": "alt+enter",
        });
        const editor =
          made?.(tui, theme, keys) ?? new CustomEditor(tui, theme, keys);
        host.onInterface?.(tui);
        /** Runs `next` unless the text is not for Pi. */
        const guard = (text: string, next: () => void) => {
          const why = check(text.trim(), () => ctx.isIdle());
          if (why === undefined) {
            next();
            return;
          }
          editor.setText("");
          if (why) ctx.ui.notify(why, "warning");
        };
        // Pi sets `onSubmit` and the actions after this function returns.
        let submit: ((text: string) => void) | undefined;
        Object.defineProperty(editor, "onSubmit", {
          configurable: true,
          get: () => submit,
          set: (next: ((text: string) => void) | undefined) => {
            submit = next && ((text) => guard(text, () => next(text)));
          },
        });
        const app = editor as Partial<CustomEditor>;
        // Ctrl+D would end the process.
        app.onCtrlD = () => {};
        const actions = app.actionHandlers;
        if (actions instanceof Map) {
          const set = Map.prototype.set.bind(actions);
          actions.set = (action, handler) => {
            if (BLOCKED_ACTIONS.has(action)) return actions;
            if (action === "app.clear") {
              // Pressing Ctrl+C twice would end the process.
              set(action, () => editor.setText(""));
            } else if (action === "app.message.followUp") {
              // Alt+Enter does not use `onSubmit` while the agent works.
              set(action, () => guard(editor.getText(), handler));
            } else {
              set(action, handler);
            }
            return actions;
          };
        }
        return editor;
      };
    // An extension that sets an editor later would otherwise get one without all of this.
    const { ui } = ctx;
    const set = ui.setEditorComponent.bind(ui);
    ui.setEditorComponent = (next) => set(guarded(next));
    set(guarded(inner));
    ctx.ui.addAutocompleteProvider((base) => ({
      ...(base.triggerCharacters
        ? { triggerCharacters: base.triggerCharacters }
        : {}),
      getSuggestions: async (lines, line, column, options) => {
        const found = await base.getSuggestions(lines, line, column, options);
        const typed = (lines[line] ?? "").trimStart();
        if (!found?.prefix.startsWith("/") || /\s/.test(typed)) return found;
        return {
          ...found,
          items: found.items.filter(
            (i) =>
              i.value.includes("/") ||
              (i.value !== RELOAD_COMMAND && !isOff(i.value)),
          ),
        };
      },
      applyCompletion: (...args) => base.applyCompletion(...args),
      ...(base.shouldTriggerFileCompletion
        ? {
            shouldTriggerFileCompletion: (
              lines: string[],
              line: number,
              column: number,
            ) =>
              base.shouldTriggerFileCompletion?.(lines, line, column) ?? false,
          }
        : {}),
    }));
  });
};
