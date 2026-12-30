/** Makes a text one word for a shell, and leaves it as it is if it already is one. */
export const shellQuote = (text: string): string =>
  /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;

/** Starts, or after it ended restarts, the web app of a workspace. */
export const serveCommand = (workspaceDir: string): string =>
  `atelier serve --workspace ${shellQuote(workspaceDir)}`;
