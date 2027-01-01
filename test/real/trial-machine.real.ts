import { expect, spyOn, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { accountConfigFolder } from "../../src/infrastructure/adapters/access/config-folder.ts";
import { signInAsYou, testMachine } from "../support/access.ts";

test("a program for trying out touches neither your account nor your password store", async () => {
  const folder = accountConfigFolder() ?? "";
  const look = async () => {
    const names = await readdir(folder).catch(() => []);
    return Promise.all(
      names.map(async (n) => [n, (await stat(join(folder, n))).mtimeMs]),
    );
  };
  const before = await look();
  const used = [
    spyOn(Bun.secrets, "get"),
    spyOn(Bun.secrets, "set"),
    spyOn(Bun.secrets, "delete"),
  ];
  try {
    await using machine = await testMachine();
    const access = await machine.open();
    await signInAsYou(access);
    expect((await readdir(machine.folder)).sort()).toEqual([
      "config",
      "project",
      "secrets.json",
    ]);
    expect(await look()).toEqual(before);
    for (const spy of used) expect(spy).not.toHaveBeenCalled();
  } finally {
    for (const spy of used) spy.mockRestore();
  }
});
