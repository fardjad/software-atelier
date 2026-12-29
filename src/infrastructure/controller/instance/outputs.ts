/**
 * Shortens large outputs of commands, files, and searches. The agent gets the first and last
 * lines, and a note that says where the rest is. It has to run after all other `tool_result` hooks,
 * and works on what they left.
 */
import { constants, createReadStream, existsSync, realpathSync } from "node:fs";
import { chmod, copyFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import type {
  ExtensionAPI,
  ToolResultEvent,
  TruncationResult,
} from "@earendil-works/pi-coding-agent";
import type { Kept } from "../../protocol/controller.ts";
import {
  type Excerpt,
  excerptOf,
  isOverLimit,
  isTooLong,
  type OutputLimits,
  outputLimits,
  type ShownLine,
} from "./excerpt.ts";

export interface ShortOutputsHost {
  /** Says who can be asked, and with `save` also gives a new folder for the full text. */
  readonly keep: (save: boolean) => Promise<Kept>;
  /** The files in these folders are instructions, so they are never shortened. */
  readonly skillDirs: () => readonly string[];
  /** Read for each output, so that a changed setting applies. */
  readonly limits?: () => OutputLimits;
  /** False for roles that read full outputs (e.g. researcher); still moves Pi's /tmp spill files into the task folder. */
  readonly shorten?: boolean;
}

interface Source {
  readonly kind: "command" | "script" | "file" | "search";
  /** What would reach the agent, without what Pi says about it. */
  readonly body: string;
  /** Set if there is more than `body`. It is read instead of it. */
  readonly file?: string;
  /** A file that has the full text already, or one of Pi that can be moved. */
  readonly own?: string;
  readonly move?: string;
  /** Shortened even if `body` is short. */
  readonly long?: true;
  /** Totals of the full output, if only a part of it is there. */
  readonly total?: { readonly lines: number; readonly bytes?: number };
  /** The number of the first line of `body`. */
  readonly first?: number;
  readonly header?: string;
  readonly status?: string;
  /** Why the part that Pi left out cannot be had. */
  readonly missing?: "unsaved" | "unverified";
  /** Set if a search stopped at a limit of Pi. */
  readonly stopped?: true;
  readonly longLines?: true;
}

interface CommandDetails {
  readonly truncation?: TruncationResult;
  readonly fullOutputPath?: string;
}

interface SearchDetails {
  readonly truncation?: TruncationResult;
  readonly matchLimitReached?: number;
  readonly resultLimitReached?: number;
  readonly entryLimitReached?: number;
  readonly linesTruncated?: boolean;
}

/** What Pi appends to the output of a command. */
const STATUS =
  /(?:^|\n\n)(Command exited with code -?\d+|Command timed out after [^\n]*|Command aborted|Command terminated without an exit code)$/;
const CUT_COMMAND =
  /\n*\[Showing (?:last [^\n]*? of line (\d+)|lines (\d+)-\d+ of (\d+))[^\n]*\]$/;
const CUT_SEARCH =
  /\n\n\[[^\n]*(?:limit reached|truncated to \d+ chars)[^\n]*\]$/;
const SCRIPT_HEADER =
  /^Script (?:completed|failed)\nWall time [^\n]*\nOutput:\n$/;
const UNSAVED_SCRIPT = /\n\n\[Could not save the full output: [^\n]*\]$/;

const textsOf = (content: ToolResultEvent["content"]): string[] =>
  content.flatMap((c) => (c.type === "text" ? [c.text] : []));

/** `update` has the details of the last partial result, which a thrown error loses. */
function commandSource(
  event: ToolResultEvent,
  update: { readonly details: CommandDetails | undefined } | undefined,
): Source {
  const text = textsOf(event.content).join("\n");
  const returned = event.structuredContent as
    | { readonly exit_code?: number }
    | undefined;
  const own = event.details as CommandDetails | undefined;
  const details = own?.truncation ? own : update?.details;
  // Only the tool itself can say whether it cut something, and where the rest is.
  const isKnown =
    returned !== undefined ||
    own?.truncation !== undefined ||
    update !== undefined;

  const ended = event.isError ? STATUS.exec(text) : null;
  let body = ended ? text.slice(0, ended.index) : text;
  const status =
    ended?.[1] ??
    (returned?.exit_code === undefined
      ? undefined
      : `Exit code: ${returned.exit_code}`);
  const notice = CUT_COMMAND.exec(body);
  const isCut = isKnown ? details?.truncation?.truncated === true : !!notice;
  if (isCut && notice) body = body.slice(0, notice.index);
  const source: Source = {
    kind: "command",
    body,
    ...(status ? { status } : {}),
  };
  if (!isCut) return source;

  const cut = details?.truncation;
  if (!cut) {
    const [, partial, from, total] = notice ?? [];
    return {
      ...source,
      missing: "unverified",
      first: Number(partial ?? from),
      ...(total ? { total: { lines: Number(total) } } : {}),
    };
  }
  // Another extension changed it, so this is what counts now.
  if (body !== cut.content) return source;
  if (details?.fullOutputPath) {
    const file = details.fullOutputPath;
    return { ...source, file, move: file };
  }
  return {
    ...source,
    missing: "unsaved",
    first: cut.totalLines - cut.outputLines + 1,
    total: { lines: cut.totalLines, bytes: cut.totalBytes },
  };
}

function scriptSource(event: ToolResultEvent): Source {
  const texts = textsOf(event.content);
  const header = SCRIPT_HEADER.test(texts[0] ?? "") ? texts.shift() : undefined;
  const body = texts.join("\n");
  const path = (event.details as CommandDetails | undefined)?.fullOutputPath;
  return {
    kind: "script",
    body,
    ...(header ? { header: header.trimEnd() } : {}),
    ...(path && body.includes(path)
      ? { file: path, move: path }
      : UNSAVED_SCRIPT.test(body)
        ? { missing: "unsaved" as const }
        : {}),
  };
}

const realPath = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

const isInside = (file: string, dirs: readonly string[]): boolean => {
  const real = realPath(file);
  return dirs.some((dir) => real.startsWith(`${realPath(dir)}${sep}`));
};

function fileSource(
  event: ToolResultEvent,
  cwd: string,
  skillDirs: readonly string[],
): Source | undefined {
  const { path, offset, limit } = event.input as {
    readonly path?: string;
    readonly offset?: number | null;
    readonly limit?: number | null;
  };
  if (typeof path !== "string" || event.isError) return undefined;
  // The agent asked for exactly these lines.
  if (offset != null || limit != null) return undefined;
  if (event.content.some((c) => c.type !== "text")) return undefined;
  const given = path.replace(/^@/, "").replace(/^~(?=\/|$)/, homedir());
  const file = resolve(cwd, given);
  if (isInside(file, skillDirs)) return undefined;
  const text = textsOf(event.content).join("\n");
  const source: Source = { kind: "file", body: text };
  if (!existsSync(file)) return source;
  const cut = (event.details as CommandDetails | undefined)?.truncation;
  const isFromPi =
    cut?.truncated &&
    text.startsWith(cut.firstLineExceedsLimit ? "[Line " : cut.content);
  return {
    ...source,
    own: file,
    ...(isFromPi ? { file, long: true } : {}),
  };
}

function searchSource(event: ToolResultEvent): Source {
  const text = textsOf(event.content).join("\n");
  const details = event.details as SearchDetails | undefined;
  const notice = details ? CUT_SEARCH.exec(text) : null;
  const counted =
    details?.matchLimitReached ??
    details?.resultLimitReached ??
    details?.entryLimitReached;
  const cut = details?.truncation;
  return {
    kind: "search",
    body: notice ? text.slice(0, notice.index) : text,
    ...(counted !== undefined || cut?.truncated ? { stopped: true } : {}),
    ...(counted === undefined && cut?.truncated
      ? { total: { lines: cut.totalLines, bytes: cut.totalBytes } }
      : {}),
    ...(details?.linesTruncated ? { longLines: true } : {}),
  };
}

const move = async (from: string, to: string) => {
  try {
    await rename(from, to);
  } catch {
    // The temporary folder can be on another file system.
    await copyFile(from, to, constants.COPYFILE_EXCL);
    await unlink(from).catch(() => {});
  }
  await chmod(to, 0o600);
};

/** Where the agent finds the full text, unless it could not be saved. */
async function save(
  source: Source,
  dir: string | undefined,
): Promise<string | undefined> {
  if (source.own) return source.own;
  if (!dir) return undefined;
  const path = join(dir, "output.log");
  try {
    if (source.move) await move(source.move, path);
    else await writeFile(path, source.body, { mode: 0o600, flag: "wx" });
    return path;
  } catch {
    return undefined;
  }
}

const count = (lines: number) =>
  `${lines.toLocaleString("en-US")} ${lines === 1 ? "line" : "lines"}`;
const kilobytes = (bytes: number) =>
  `${(bytes / 1024).toLocaleString("en-US", { maximumFractionDigits: 1 })} KB`;

const block = (lines: readonly ShownLine[]): string[] => {
  const [first] = lines;
  const last = lines.at(-1);
  if (!first || !last) return [];
  const label = first.only
    ? `Line ${first.n}, its ${first.only}`
    : first.n === last.n
      ? `Line ${first.n}`
      : `Lines ${first.n}-${last.n}`;
  return [`[${label}]\n${lines.map((l) => l.text).join("\n")}`];
};

function note(
  source: Source,
  excerpt: Excerpt,
  path: string | undefined,
  researcher: string | undefined,
): string {
  const { kind, total, missing, stopped } = source;
  const lines = total?.lines ?? excerpt.lines;
  const bytes = total ? total.bytes : excerpt.bytes;
  const leftLines = lines - (excerpt.lines - excerpt.leftOut.lines);
  const leftBytes =
    bytes === undefined
      ? undefined
      : bytes - (excerpt.bytes - excerpt.leftOut.bytes);
  const size = `${stopped && !total ? "more than " : ""}${count(lines)}${bytes === undefined ? "" : `, ${kilobytes(bytes)}`}`;
  const leftOut = [
    ...(leftLines > 0 ? [count(leftLines)] : []),
    ...(leftBytes === undefined ? [] : [kilobytes(leftBytes)]),
  ].join(" and ");

  const where: string[] = [];
  if (missing === "unverified") {
    where.push(
      "Pi cut this output, and Atelier has no verified copy of what Pi left out.",
      ...(path
        ? [
            `What Pi returned is in ${path}. Its line 1 is line ${source.first} here.`,
          ]
        : []),
    );
  } else if (!path || missing) {
    where.push("The full text could not be saved, so the rest is gone.");
  } else if (stopped) {
    where.push(`What the search returned is in ${path}.`);
  } else where.push(`The full text is in ${path}.`);
  if (stopped) {
    where.push(
      `Pi stopped this search at its own limit${total ? ` and returned only ${count(excerpt.lines)}` : ", so there is more than this"}. Atelier does not have the rest. Search for less, for example with a narrower pattern or path.`,
    );
  }
  if (source.longLines) {
    where.push(
      "Pi also cut long lines of this search to 500 characters. Read them in their file to see them whole.",
    );
  }
  if (path) {
    where.push(
      "- If you know what you are looking for, search in this file, or read certain lines of it with offset and limit.",
      ...(researcher
        ? [
            `- If you have a question about it, send the ${researcher} with the question and this path.`,
          ]
        : []),
      ...(!missing && (kind === "command" || kind === "script")
        ? [
            `Do not run the ${kind === "script" ? "script" : "command"} again to see the rest.`,
          ]
        : []),
    );
  }

  return [
    ...(source.header ? [source.header] : []),
    `This output is too long (${size}), and you see only a part of it.`,
    ...block(excerpt.head),
    ...excerpt.hints.flatMap((hint) => block([hint])),
    ...block(excerpt.tail),
    `[Left out: ${leftOut}.\n${where.join("\n")}]`,
    ...(source.status ? [source.status] : []),
  ].join("\n\n");
}

export const createShortOutputs =
  (host: ShortOutputsHost) => (pi: ExtensionAPI) => {
    /** The details of the last partial result of each command. */
    const updates = new Map<string, CommandDetails | undefined>();
    pi.on(
      "tool_execution_update",
      ({ toolCallId, toolName, partialResult }) => {
        if (toolName !== "bash" && toolName !== "powershell") return;
        // The first one is empty and says nothing yet.
        if (!partialResult?.content?.length) return;
        updates.set(toolCallId, partialResult.details);
      },
    );
    pi.on("tool_execution_end", ({ toolCallId }) => {
      updates.delete(toolCallId);
    });

    const sourceOf = (
      event: ToolResultEvent,
      cwd: string,
    ): Source | undefined => {
      const { toolName, toolCallId } = event;
      if (toolName === "bash" || toolName === "powershell") {
        return commandSource(
          event,
          updates.has(toolCallId)
            ? { details: updates.get(toolCallId) }
            : undefined,
        );
      }
      if (toolName === "codemode") return scriptSource(event);
      if (toolName === "read") {
        return fileSource(event, cwd, host.skillDirs());
      }
      if (toolName === "grep" || toolName === "find" || toolName === "ls") {
        return searchSource(event);
      }
      return undefined;
    };

    /** Moves Pi's /tmp spill file into the task folder so it is cleaned up when the task ends. */
    const moveSpillOnly = async (
      event: ToolResultEvent,
      source: Source | undefined,
    ) => {
      if (!source?.move) return undefined;
      const { dir } = await host.keep(true).catch((): Kept => ({}));
      const path = await save(source, dir);
      if (!path) return undefined;
      const from = source.move;
      return {
        content: event.content.map((c) =>
          c.type === "text" && c.text.includes(from)
            ? { ...c, text: c.text.replaceAll(from, path) }
            : c,
        ),
        details: {
          ...(event.details as object | undefined),
          fullOutputPath: path,
        },
        ...(event.structuredContent !== undefined
          ? { structuredContent: event.structuredContent }
          : {}),
      };
    };

    // If this fails, the agent gets the result as Pi gave it.
    pi.on("tool_result", async (event, ctx) => {
      const source = sourceOf(event, ctx.cwd);
      // A script or researcher gets everything, but Pi's /tmp spill file must still move to the task folder.
      if (event.parentToolCallId || host.shorten === false) {
        return moveSpillOnly(event, source);
      }
      const limits = host.limits?.() ?? outputLimits();
      if (!source || !(source.long || isTooLong(source.body, limits))) {
        return moveSpillOnly(event, source);
      }
      const excerpt = await excerptOf(
        source.file
          ? createReadStream(source.file, { encoding: "utf8" })
          : [source.body],
        limits,
        source.first,
      );
      // With a higher limit, what Pi cut of a file can still be within it.
      if (source.long && !isOverLimit(excerpt, limits)) {
        return moveSpillOnly(event, source);
      }
      // With a low limit for lines, the first and last ones can be all of them.
      const { leftOut } = excerpt;
      if (
        !source.total &&
        !source.missing &&
        !leftOut.lines &&
        !leftOut.bytes
      ) {
        return moveSpillOnly(event, source);
      }
      const { researcher, dir } = await host
        .keep(!source.own)
        .catch((): Kept => ({}));
      const path = await save(source, dir);
      return {
        content: [
          {
            type: "text" as const,
            text: note(source, excerpt, path, researcher),
          },
          ...event.content.filter((c) => c.type !== "text"),
        ],
        ...(source.move && path
          ? {
              details: {
                ...(event.details as object | undefined),
                fullOutputPath: path,
              },
            }
          : {}),
      };
    });
  };
