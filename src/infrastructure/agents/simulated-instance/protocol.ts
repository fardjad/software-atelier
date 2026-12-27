/**
 * What a simulated instance and the test of the command filter say to each other. The real
 * instances replace it.
 */
import type { AgentInfo, AgentSettings, Entry } from "../model.ts";

/** What the scripted model does next. "{answer}" stands for the last answer of the user. */
export type Step =
  | Extract<Entry, { readonly kind: "text" | "tool" | "question" | "result" }>
  | {
      readonly kind: "check-off";
      readonly index: number;
      readonly status: "done" | "failed";
    }
  | {
      readonly kind: "send-scout";
      readonly question: string;
      readonly steps: readonly Step[];
    };

/** The first argument of the process, as JSON. */
export interface InstanceSetup {
  readonly agent: AgentInfo;
  readonly settings: AgentSettings;
  readonly models: readonly string[];
  readonly tools: readonly string[];
  /** The project, for skills and for completing the names of files. */
  readonly cwd: string;
  /** An empty folder that Pi uses instead of the home of the user. */
  readonly home: string;
}

export type ToInstance =
  /** Runs in an empty context. */
  | {
      readonly type: "task";
      readonly prompt: string;
      readonly steps: readonly Step[];
    }
  | { readonly type: "stop" }
  | { readonly type: "clear" }
  | { readonly type: "reload" }
  | { readonly type: "scout-answer"; readonly text: string }
  /** Someone opened the console, so draw all of it. */
  | { readonly type: "show"; readonly cols: number; readonly rows: number }
  | { readonly type: "resize"; readonly cols: number; readonly rows: number }
  | { readonly type: "hide" }
  | { readonly type: "input"; readonly data: string };

export type FromInstance =
  | { readonly type: "ready" }
  | { readonly type: "draw"; readonly data: string }
  | { readonly type: "entry"; readonly entry: Entry }
  | {
      readonly type: "usage";
      readonly input: number;
      readonly cached: number;
      readonly output: number;
      readonly context: number;
    }
  | {
      readonly type: "check-off";
      readonly index: number;
      readonly status: "done" | "failed";
    }
  | {
      readonly type: "send-scout";
      readonly question: string;
      readonly steps: readonly Step[];
    }
  | { readonly type: "answer"; readonly text: string }
  /** Someone typed a message while there was no task. */
  | { readonly type: "chat"; readonly text: string }
  | { readonly type: "cleared" }
  | {
      readonly type: "end";
      readonly result: Extract<Entry, { readonly kind: "result" }>;
    }
  | { readonly type: "shut-down" };
