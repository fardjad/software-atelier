/** What the file tools of Pi open on this system, and what Atelier keeps them away from. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createLsToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { DISK } from "../../src/infrastructure/adapters/persistence/disk.ts";
import { protectFiles } from "../../src/infrastructure/controller/instance/secrets.ts";
import { deleteFolder } from "../support/delete-folder.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

type OnCall = (
  event: { toolName: string; input: Record<string, unknown> },
  ctx: { cwd: string },
) => Promise<{ reason: string } | undefined>;

const TOOLS = {
  read: createReadToolDefinition,
  write: createWriteToolDefinition,
  ls: createLsToolDefinition,
};

/** A project next to a folder with logins. `use` is a tool with the guard in front of it. */
async function setup() {
  // With the names that somebody would write, and not the short ones of Windows.
  const base = await realpath(await mkdtemp(join(tmpdir(), "atelier-guard-")));
  cleanups.push(() => deleteFolder(base));
  const project = join(base, "project");
  const logins = join(base, "the logins");
  await mkdir(join(project, ".atelier"), { recursive: true });
  await mkdir(logins);
  await Bun.write(join(logins, "key"), "a login");
  await Bun.write(join(project, ".env"), "A=secret");
  await Bun.write(join(project, "prod.env"), "A=secret");
  await Bun.write(join(project, "notes.txt"), "a note");

  let onCall: OnCall | undefined;
  protectFiles(
    { privateDirs: [logins], workspaceDir: join(project, ".atelier") },
    DISK,
  )({
    on: (name: string, handler: OnCall) => {
      if (name === "tool_call") onCall = handler;
    },
  } as unknown as ExtensionAPI);

  const use = async (
    toolName: keyof typeof TOOLS,
    path: string,
    cwd = project,
  ): Promise<string> => {
    const input = { path, ...(toolName === "write" ? { content: "x" } : {}) };
    const refused = await onCall?.({ toolName, input }, { cwd });
    if (refused) return `refused: ${refused.reason}`;
    const { content } = await TOOLS[toolName](cwd).execute(
      "call",
      input as never,
      undefined,
      undefined,
      { cwd } as never,
    );
    return content.map((c) => ("text" in c ? c.text : "")).join("");
  };
  return { project, logins, use };
}

const LOGINS = "has the logins of the user";
const DOTENV = "does not let agents open .env files";
const WORKSPACE = "does not let agents write files in its workspace";
const NETWORK = "does not let agents open network paths";

describe.if(process.platform === "win32")("on Windows", () => {
  /** `C:\a\b` as `/c/a/b`, with something in front. */
  const asShell = (path: string, before = "") =>
    `${before}/${path[0]?.toLowerCase()}${path.slice(2).replaceAll("\\", "/")}`;
  const asShare = (path: string) =>
    `\\\\localhost\\${path[0]}$${path.slice(2)}`;

  test("refuses network paths, and every spelling of a .env file", async () => {
    const { project, logins, use } = await setup();
    const key = join(logins, "key");
    for (const path of [
      asShare(key),
      asShare(key).replaceAll("\\", "/"),
      // A URL leaves `localhost` out, and Pi then finds nothing.
      `file:${asShare(key).replaceAll("\\", "/").replace("localhost", "127.0.0.1")}`,
      `\\\\.\\${key}`,
      `\\\\?\\${key}`,
      key,
    ]) {
      expect([path, await use("read", path)]).toEqual([
        path,
        expect.stringMatching(`${NETWORK}|${LOGINS}`),
      ]);
    }
    const page = join(project, ".atelier", "page.md");
    for (const path of [asShare(page), `\\\\?\\${page}`]) {
      expect([path, await use("write", path)]).toEqual([
        path,
        expect.stringMatching(`${NETWORK}|${WORKSPACE}`),
      ]);
    }
    for (const name of [
      ...[".env::$DATA", "ENV~1", ".ENV", ".env.", ".env "],
      ...["prod.env::$DATA", "prod.env:$DATA", "prod.env ", "prod.env. ."],
      ...["prod.env\u00a0", "PROD~1.ENV"],
    ]) {
      expect([name, await use("read", name)]).toEqual([
        name,
        expect.stringContaining(DOTENV),
      ]);
    }
  });

  test("opens the paths of Git Bash, and checks the same ones", async () => {
    const { project, logins, use } = await setup();
    for (const before of ["", "/mnt", "/cygdrive"]) {
      const inShell = (...names: string[]) => asShell(join(...names), before);
      const notes = inShell(project, "notes.txt");
      expect(await use("read", notes)).toContain("a note");
      expect(await use("ls", inShell(project))).toContain("notes.txt");
      expect(await use("read", inShell(logins, "key"))).toContain(LOGINS);
      expect(await use("ls", inShell(logins))).toContain(LOGINS);
      expect(await use("read", inShell(project, ".env"))).toContain(DOTENV);
      const page = inShell(project, ".atelier", "page.md");
      expect(await use("write", page)).toContain(WORKSPACE);
    }
  });

  test("reads in a project that is on a network drive", async () => {
    const { project, logins, use } = await setup();
    const cwd = asShare(project);
    expect(await use("read", "notes.txt", cwd)).toContain("a note");
    expect(await use("read", join(cwd, "notes.txt"), cwd)).toContain("a note");
    expect(await use("read", ".env", cwd)).toContain(DOTENV);
    expect(await use("read", "..\\logins\\key", cwd)).toContain(NETWORK);
    expect(await use("read", join(logins, "key"), cwd)).toContain(LOGINS);
  });
});

test("refuses other spellings that Pi also tries", async () => {
  const { logins, use } = await setup();
  for (const space of [" ", "\u00a0", "\u202f"]) {
    const key = join(logins, "key").replace("the logins", `the${space}logins`);
    expect(await use("read", key)).toContain(LOGINS);
  }
});

test.skipIf(process.platform === "win32")(
  "two slashes at the start mean nothing on other systems",
  async () => {
    const { project, logins, use } = await setup();
    const notes = `/${join(project, "notes.txt")}`;
    expect(await use("read", notes)).toContain("a note");
    expect(await use("read", `/${join(logins, "key")}`)).toContain(LOGINS);
  },
);
