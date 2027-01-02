/** Files that can hold secrets: `.env`, `.env.local`, `prod.env`, and folders with such a name. */
export const DOTENV_PATH =
  /(^|[\\/])[^\\/]*\.env([.\\/]|$)|(^|[\\/])\.env[^\\/]*([\\/]|$)/i;

/** Templates that projects share have no secrets. */
const TEMPLATE = /\.env[^\\/]*\.(example|sample|template|dist|defaults)$/i;

/**
 * The file that Windows opens for a path. It leaves out dots and spaces at the end of a name, and
 * what comes after a colon is a part of the file, such as `::$DATA`.
 */
export const asWindowsOpens = (path: string): string =>
  path.replace(/[^\\/]+/g, (name, at: number) => {
    const drive = at === 0 ? (/^[a-z]:/i.exec(name)?.[0] ?? "") : "";
    const rest = name.slice(drive.length);
    return /^\.\.?$/.test(rest)
      ? name
      : drive + rest.replace(/:.*$/, "").replace(/[. ]+$/, "");
  });

const isSecret = (path: string): boolean =>
  DOTENV_PATH.test(path) && !TEMPLATE.test(path);

/** Whether agents must not read this file. */
export const isSecretDotenv = (
  path: string,
  platform: NodeJS.Platform = process.platform,
): boolean =>
  isSecret(path) || (platform === "win32" && isSecret(asWindowsOpens(path)));
