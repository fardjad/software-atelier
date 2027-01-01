import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { IssuedKey } from "../../src/application/access/index.ts";
import { ensureWorkspaceKey } from "../../src/infrastructure/adapters/access/workspace-id.ts";
import type { Access } from "../../src/infrastructure/shared/access.ts";
import {
  signInAsYou,
  type TestMachine,
  testMachine,
} from "../support/access.ts";

const works = async (access: Access, { token }: IssuedKey) =>
  (await access.authorize.identify(token)) !== null;
describe("two web apps", () => {
  const start = (machine: TestMachine, workspace: string, args: string[]) => {
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "../support/access-process.ts"),
        machine.folder,
        workspace,
        ...args,
      ],
      { stdin: "pipe", stdout: "pipe", stderr: "inherit" },
    );
    const reader = child.stdout.getReader();
    const next = async () =>
      new TextDecoder().decode((await reader.read()).value).trim();
    return {
      next,
      go: () => {
        child.stdin.write("go\n");
        child.stdin.end();
      },
    };
  };

  test("cannot use one link twice", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const workspace = await ensureWorkspaceKey(await machine.workspaceDir());
    const code = await access.signIn.printedLink("Sam");
    const apps = [1, 2, 3, 4].map(() =>
      start(machine, workspace, ["swap", code]),
    );
    for (const app of apps) expect(await app.next()).toBe("ready");
    for (const app of apps) app.go();
    const results = await Promise.all(apps.map((app) => app.next()));
    expect(results.sort()).toEqual([
      "LinkError",
      "LinkError",
      "LinkError",
      "swapped",
    ]);
    const { keys, people } = await access.registry.read();
    expect([Object.keys(keys).length, Object.keys(people).length]).toEqual([
      1, 1,
    ]);
  });

  test("cannot bring back a key that ended", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const you = await signInAsYou(access);
    const make = (name: string) =>
      access.manageKeys.make(you.key.id, { kind: "cli", name });
    const [ended, busy] = [await make("Ended"), await make("Busy")];
    const other = start(
      machine,
      await ensureWorkspaceKey(await machine.workspaceDir()),
      ["rename", you.key.id, busy.key.id],
    );
    expect(await other.next()).toBe("ready");
    other.go();
    await access.manageKeys.end(you.key.id, ended.key.id);
    expect(await other.next()).toBe("changed");
    expect(await works(access, ended)).toBe(false);
    expect((await access.registry.read()).keys[busy.key.id]?.name).toBe(
      "Name 29",
    );
  });
});
