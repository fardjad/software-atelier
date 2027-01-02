/** Commands that Atelier prints for somebody to run. */

/**
 * The system on which a command runs. With `unknown`, nobody knows it, such as for an agent on
 * another machine.
 */
export type CommandSystem = "windows" | "unix" | "unknown";

/** The system of this program. The browser can run on another one, so it has to ask the server. */
export const ownSystem = (): CommandSystem =>
  process.platform === "win32" ? "windows" : "unix";

const inSingleQuotes = (text: string): string =>
  `'${text.replaceAll("'", "'\\''")}'`;

/** PowerShell also takes the quotes of a text processor. */
const NOT_IN_DOUBLE_QUOTES = /[$`!"“”„]/;
const NOT_IN_SINGLE_QUOTES = /["'‘’‚‛]/;
/** `cmd.exe` puts the value of a variable there. */
const CMD_VARIABLE = /%[^%]+%/;

/**
 * Makes a text one word for a shell, and leaves it as it is if it already is one. On Windows, it
 * works in PowerShell, `cmd.exe`, and Git Bash, unless `shellNote` says something else.
 */
export function shellQuote(text: string, system = ownSystem()): string {
  if (system === "windows") {
    if (/^[\w:./-]+$/.test(text)) return text;
    if (NOT_IN_DOUBLE_QUOTES.test(text)) return inSingleQuotes(text);
    // Git Bash makes one backslash out of the two at the start of a network path.
    const path = text.startsWith("\\\\") ? text.replaceAll("\\", "/") : text;
    // One at the end would belong to the quote.
    return `"${path.replace(/\\$/, "\\\\")}"`;
  }
  if (/^[\w@%+=:,./-]+$/.test(text)) return text;
  // Double quotes work everywhere, but only without what a shell on Linux could run.
  return system === "unknown" && !/[$`"\\%!]/.test(text)
    ? `"${text}"`
    : inSingleQuotes(text);
}

/** Says for which shell a command with this text is, or nothing if it is for each one. */
export function shellNote(text: string, system = ownSystem()): string {
  if (system !== "windows") return "";
  if (NOT_IN_DOUBLE_QUOTES.test(text) && NOT_IN_SINGLE_QUOTES.test(text)) {
    return " (in Git Bash)";
  }
  return NOT_IN_DOUBLE_QUOTES.test(text) || CMD_VARIABLE.test(text)
    ? " (in PowerShell or Git Bash)"
    : "";
}

/** Starts, or after it ended restarts, the server of a workspace. */
export const serveCommand = (workspaceDir: string, options = ""): string =>
  `atelier serve --workspace ${shellQuote(workspaceDir)}${options}${shellNote(workspaceDir)}`;
