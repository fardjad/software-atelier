/** The programs that Pi needs on this machine, and what to say if one is missing. */

export type NeededTool = "shell" | "ripgrep" | "fd";

/** Finds them in the same places as Pi. It is behind an interface, so tests can say what is there. */
export interface ToolSearch {
  readonly missing: () => Promise<readonly NeededTool[]>;
  /** The system of this machine, for somebody who wants to install a program. */
  readonly system: () => string;
}

/** What a role needs. Without shell commands, it can only search with the tools of Pi. */
export const toolsFor = (hasShell: boolean): readonly NeededTool[] =>
  hasShell ? ["shell"] : ["ripgrep", "fd"];

const nameOf = (tool: NeededTool, system: string): string =>
  tool !== "shell"
    ? tool
    : system.startsWith("Windows")
      ? "Git Bash"
      : "A shell such as bash";

const isMissing = (
  tools: readonly NeededTool[],
  who: string,
  system: string,
): string =>
  `${tools.map((t) => nameOf(t, system)).join(" and ")} ${tools.length > 1 ? "are" : "is"} missing, so ${who} cannot ${tools.includes("shell") ? "run commands" : "search files"}. The system is ${system}.`;

/**
 * For the user. It names no command to install them, because there are many ways. An AI can give the
 * right steps for the system in the text. There is no period at the end.
 */
export const missingToolsText = (
  tools: readonly NeededTool[],
  system: string,
): string =>
  `${isMissing(tools, "this agent", system)} You can ask an AI how to install ${tools.length > 1 ? "them" : "it"}`;

/** For an agent that just tried to use it. */
export const missingToolResult = (tool: NeededTool, system: string): string =>
  `${isMissing([tool], "you", system)} Tell the user, who can install it.`;
