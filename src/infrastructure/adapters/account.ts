/** The account of the user on this machine. Whoever starts a program cannot choose it. */
import { userInfo } from "node:os";
import { withLibc } from "./libc.ts";

export interface Account {
  readonly name: string;
  readonly home: string;
}

let found: Account | null | undefined;

/** Null if the user has none, as in some containers. */
export function account(): Account | null {
  found ??= readAccount();
  return found;
}

function readAccount(): Account | null {
  // Without an account, Bun says what `HOME` and `USER` have, which anybody can set.
  if (process.platform === "linux" && !hasAccount()) return null;
  try {
    const { username, homedir } = userInfo();
    return homedir ? { name: username, home: homedir } : null;
  } catch {
    return null;
  }
}

const hasAccount = (): boolean =>
  withLibc(({ getpwuid }) => getpwuid(process.getuid?.() ?? 0) !== null);
