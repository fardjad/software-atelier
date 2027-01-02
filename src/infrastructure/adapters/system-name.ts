/** Says which system this machine has, so that somebody can find out how to install a program. */
import { readFileSync } from "node:fs";
import { machine, release, version } from "node:os";

export interface SystemFacts {
  readonly platform: NodeJS.Platform;
  /** What the system says about itself, such as `Windows 11 Pro`. */
  readonly version: string;
  readonly release: string;
  /** Of the processor, and not of this program, which can run on another one. */
  readonly machine: string;
  /** The text of a file, or "" if it cannot be read. */
  readonly read: (path: string) => string;
}

const THIS_MACHINE = (): SystemFacts => ({
  platform: process.platform,
  version: version(),
  release: release(),
  machine: machine(),
  read: (path) => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return "";
    }
  },
});

const PROCESSORS: Readonly<Record<string, string>> = {
  x86_64: "x64",
  amd64: "x64",
  aarch64: "arm64",
};

export function systemName(facts: SystemFacts = THIS_MACHINE()): string {
  const { platform, read } = facts;
  const processor = facts.machine.toLowerCase();
  const on = ` on ${PROCESSORS[processor] ?? processor}`;
  if (platform === "win32") return `${facts.version} (${facts.release})${on}`;
  if (platform === "darwin") {
    const found =
      /<key>ProductVersion<\/key>\s*<string>([^<]+)/.exec(
        read("/System/Library/CoreServices/SystemVersion.plist"),
      )?.[1] ?? "";
    return `macOS ${found}`.trim() + on;
  }
  if (platform === "linux") {
    const text = read("/etc/os-release");
    const fact = (name: string) =>
      new RegExp(`^${name}=["']?([^"'\\n]*)`, "m").exec(text)?.[1];
    const like = fact("ID_LIKE");
    const name = fact("PRETTY_NAME") ?? "an unknown distribution";
    return `Linux, ${name}${like ? ` (like ${like})` : ""},${on}`;
  }
  return `${platform} ${facts.release}${on}`;
}
