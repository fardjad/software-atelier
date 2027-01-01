/** What an extension adds counts only for those to whom an admin gave it. */
import { describe, expect, test } from "bun:test";
import type {
  InitiativeRoles,
  LeftOut,
} from "../src/application/access/index.ts";
import {
  CORE_PERMISSIONS,
  EVERYTHING,
  type Lists,
  type PermissionCatalog,
  type RoleLists,
} from "../src/model/index.ts";
import {
  signInAsYou,
  swap,
  type TestMachine,
  testMachine,
} from "./support/access.ts";

const PUBLISH = "demo.publish";
const WORK = "demo.work";
const SHOP = "shop-1000";
const WRITER = "demo.writer";
const READER = "demo.reader";
const WITH_WORK: Lists = { allow: [{ set: WORK }], block: [] };

/** The Playbook has the set, and the extension puts its permission into it. */
const catalog = (withExtension: boolean): PermissionCatalog => ({
  permissions: [
    ...CORE_PERMISSIONS.permissions,
    ...(withExtension
      ? [{ name: PUBLISH, description: "Publish it", fromExtension: true }]
      : []),
  ],
  sets: [
    ...CORE_PERMISSIONS.sets,
    {
      name: WORK,
      title: "Work",
      permissions: ["read", "write", ...(withExtension ? [PUBLISH] : [])],
    },
  ],
});

async function setUp(machine: TestMachine) {
  const now = { withExtension: false };
  const files = new Map<string, RoleLists>([
    [WRITER, {}],
    [READER, { allow: [{ permission: "read" }] }],
  ]);
  const roles = (): InitiativeRoles["roles"] =>
    [...files].map(([id, lists]) => ({
      id,
      name: id === WRITER ? "Writer" : "Reader",
      lists,
      startsWith: [WORK],
      hasShell: true,
    }));
  const access = await machine.open(undefined, {
    permissions: () => catalog(now.withExtension),
    roles: {
      find: async (_initiative, id) => roles().find((r) => r.id === id) ?? null,
      all: async () => [{ initiative: SHOP, title: "Shop", roles: roles() }],
      save: async (_initiative, id, lists) => void files.set(id, lists),
    },
  });
  const you = await signInAsYou(access);
  const by = you.key.id;
  const cli = (lists: Lists) =>
    access.manageKeys.make(by, { name: "CLI", kind: "cli", limits: { lists } });
  const kim = await swap(
    access,
    await access.managePeople.invite(by, { name: "Kim" }, { lists: WITH_WORK }),
  );
  const { code, secret } = await access.requestAccess.ask("controller");
  await access.requestAccess.allow(by, code, { name: "Agents" });
  const controller = await access.requestAccess.collect(secret);
  if (!controller) throw new Error("There is no controller key.");
  const may = async (token: string) =>
    access.authorize.allows(
      (await access.authorize.identify(token)) ?? undefined,
      PUBLISH,
      SHOP,
    );
  const roleMay = async (role: string) => {
    const { token } = await access.speakForRoles.issueToken(
      controller.key.id,
      SHOP,
      role,
    );
    return may(token);
  };
  const { confirmAdditions } = access;
  const confirm = async (choose: (refs: readonly string[]) => string[]) => {
    const waiting = await confirmAdditions.look(by);
    if (!waiting) throw new Error("Nothing waits.");
    const leftOut: LeftOut[] = waiting.permissions.flatMap(
      ({ name, gainers }) =>
        choose(gainers.map(({ ref }) => ref)).map((ref) => ({
          permission: name,
          ref,
        })),
    );
    await confirmAdditions.confirm(by, waiting.version, leftOut);
  };
  return {
    access,
    by,
    you,
    kim,
    cli,
    files,
    confirm,
    may,
    roleMay,
    install: () => {
      now.withExtension = true;
    },
  };
}

describe("a new permission of an extension", () => {
  test("nobody has it before an admin confirms it, and then all who are shown", async () => {
    await using machine = await testMachine();
    const { access, by, kim, cli, confirm, may, roleMay, install } =
      await setUp(machine);
    const { token } = await cli(EVERYTHING);
    expect(await access.confirmAdditions.look(by)).toBeNull();
    install();
    expect(await may(token)).toBe(false);
    expect(await may(kim.token)).toBe(false);
    expect(await roleMay(WRITER)).toBe(false);

    const waiting = await access.confirmAdditions.look(by);
    expect(waiting?.permissions).toHaveLength(1);
    expect(
      waiting?.permissions[0]?.gainers.map((g) => `${g.kind} ${g.name}`),
    ).toEqual([
      "person Sam",
      "key CLI",
      "person Kim",
      "key Firefox",
      "role Writer",
    ]);
    await confirm(() => []);
    expect(await may(token)).toBe(true);
    expect(await may(kim.token)).toBe(true);
    expect(await roleMay(WRITER)).toBe(true);
    expect(await roleMay(READER)).toBe(false);
    expect(await access.confirmAdditions.look(by)).toBeNull();
  });

  test("whoever is left out does not get it", async () => {
    await using machine = await testMachine();
    const { you, kim, cli, files, confirm, may, roleMay, install } =
      await setUp(machine);
    const { token } = await cli(EVERYTHING);
    install();
    await confirm((refs) =>
      refs.filter(
        (ref) => ref.startsWith("role:") || ref === `person:${kim.key.person}`,
      ),
    );
    expect(files.get(WRITER)).toEqual({ block: [PUBLISH] });
    expect(await roleMay(WRITER)).toBe(false);
    expect(await may(kim.token)).toBe(false);
    expect(await may(token)).toBe(true);
    expect(await may(you.token)).toBe(true);
  });

  test("an admin who leaves themselves out limits their CLI, and not their browser", async () => {
    await using machine = await testMachine();
    const { you, kim, cli, confirm, may, install } = await setUp(machine);
    const { token } = await cli(EVERYTHING);
    install();
    await confirm((refs) =>
      refs.filter((ref) => ref === `person:${you.key.person}`),
    );
    expect(await may(token)).toBe(false);
    expect(await may((await cli(EVERYTHING)).token)).toBe(false);
    expect(await may(you.token)).toBe(true);
    expect(await may(kim.token)).toBe(true);
  });

  test("one key can be left out alone", async () => {
    await using machine = await testMachine();
    const { cli, confirm, may, install } = await setUp(machine);
    const one = await cli(EVERYTHING);
    const other = await cli(EVERYTHING);
    install();
    await confirm(() => [`key:${one.key.id}`]);
    expect(await may(one.token)).toBe(false);
    expect(await may(other.token)).toBe(true);
  });

  test("names the roles whose shell it would block", async () => {
    await using machine = await testMachine();
    const { access, by, cli, install } = await setUp(machine);
    // The reader may do as much as this key, so its shell works until now.
    await cli({
      allow: [{ permission: "read" }, { permission: PUBLISH }],
      block: [],
    });
    install();
    const waiting = await access.confirmAdditions.look(by);
    const [permission] = waiting?.permissions ?? [];
    expect(permission?.shells).toEqual([
      { ref: `role:${SHOP}:${READER}`, name: "Reader", initiative: "Shop" },
    ]);
    expect(
      permission?.gainers.filter((g) => g.kind === "key" && g.blocksShells),
    ).toHaveLength(1);
  });

  test("confirms only what was shown, and only for an admin", async () => {
    await using machine = await testMachine();
    const { access, by, kim, cli, files, install } = await setUp(machine);
    install();
    const { confirmAdditions } = access;
    await expect(confirmAdditions.look(kim.key.id)).rejects.toThrow("admin");
    const waiting = await confirmAdditions.look(by);
    const version = waiting?.version ?? "";
    await expect(
      confirmAdditions.confirm(kim.key.id, version, []),
    ).rejects.toThrow("admin");
    await cli(EVERYTHING);
    await expect(
      confirmAdditions.confirm(by, version, [
        { permission: PUBLISH, ref: `role:${SHOP}:${WRITER}` },
      ]),
    ).rejects.toThrow("Look at it again");
    expect(files.get(WRITER)).toEqual({});
  });
});
