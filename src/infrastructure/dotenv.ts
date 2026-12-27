/** Files that can hold secrets: `.env`, `.env.local`, `prod.env`, and folders with such a name. */
export const DOTENV_PATH =
  /(^|[\\/])[^\\/]*\.env([.\\/]|$)|(^|[\\/])\.env[^\\/]*([\\/]|$)/i;

/** Templates that projects share have no secrets. */
const TEMPLATE = /\.env[^\\/]*\.(example|sample|template|dist|defaults)$/i;

/** Whether agents must not read this file. */
export const isSecretDotenv = (path: string): boolean =>
  DOTENV_PATH.test(path) && !TEMPLATE.test(path);
