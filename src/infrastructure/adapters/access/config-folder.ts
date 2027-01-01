/** Where Atelier keeps what belongs to a user of this machine and not to a workspace. */
import { join } from "node:path";
import { account } from "../account.ts";

/**
 * It comes from the account and not from `HOME` or `XDG_CONFIG_HOME`, so that every program finds
 * the same people and keys, and an agent that starts one cannot choose others. Null if the user
 * has no account, as in some containers.
 */
export function accountConfigFolder(): string | null {
  const home = account()?.home;
  if (!home) return null;
  return process.platform === "win32"
    ? join(home, "AppData", "Roaming", "atelier")
    : join(home, ".config", "atelier");
}
