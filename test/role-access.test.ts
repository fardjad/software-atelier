import { describe, expect, test } from "bun:test";
import type { RoleHere } from "../src/application/access/index.ts";
import type { Access } from "../src/infrastructure/shared/access.ts";
import {
  EDIT,
  EVERYTHING,
  type Lists,
  type RoleLists,
} from "../src/model/index.ts";
import {
  NO_ROLES,
  signInAsYou,
  type TestMachine,
  testMachine,
} from "./support/access.ts";
import { moveTime } from "./support/clock.ts";

const EDITOR = "demo.editor";
const SHOP = "shop-1000";

/** A web app whose role has the lists that `file` has now. */
async function withRole(machine: TestMachine) {
  const file: {
    lists: RoleLists;
    /** What happens right after somebody read the file the next time. */
    meanwhile?: (() => Promise<void>) | undefined;
  } = { lists: {} };
  const access = await machine.open(undefined, {
    roles: {
      ...NO_ROLES,
      save: async (_initiative, _id, lists) => {
        file.lists = lists;
      },
      find: async (_initiative, id): Promise<RoleHere | null> => {
        const { lists, meanwhile } = file;
        file.meanwhile = undefined;
        await meanwhile?.();
        return id === EDITOR
          ? { id, name: "Editor", lists, startsWith: [EDIT] }
          : null;
      },
    },
  });
  const you = await signInAsYou(access);
  const { code, secret } = await access.requestAccess.ask("controller");
  await access.requestAccess.allow(you.key.id, code, { name: "Agents" });
  const controller = await access.requestAccess.collect(secret);
  if (!controller) throw new Error("There is no controller key.");
  const cli = (lists: Lists) =>
    access.manageKeys.make(you.key.id, {
      name: "CLI",
      kind: "cli",
      limits: { lists },
    });
  const token = async (initiative = SHOP) =>
    (
      await access.speakForRoles.issueToken(
        controller.key.id,
        initiative,
        EDITOR,
      )
    ).token;
  return { access, you, controller, file, cli, token };
}

const can = async (
  access: Access,
  token: string,
  need: string,
  initiative = SHOP,
) => {
  const caller = await access.authorize.identify(token);
  return access.authorize.allows(caller ?? undefined, need, initiative);
};

describe("the token of a role", () => {
  test("does what the role may, only in its own initiative", async () => {
    await using machine = await testMachine();
    const { access, token } = await withRole(machine);
    const shop = await token();
    const blog = await token("blog-2000");
    expect(await can(access, shop, "write")).toBe(true);
    expect(await can(access, shop, "decide")).toBe(false);
    expect(await can(access, shop, "admin")).toBe(false);
    expect(await can(access, shop, "person")).toBe(false);
    expect(await can(access, shop, "controller")).toBe(false);
    expect(await can(access, shop, "write", "blog-2000")).toBe(false);
    expect(await can(access, blog, "write", "blog-2000")).toBe(true);
    expect(await can(access, blog, "write")).toBe(false);
    // The id in front can change.
    expect(await can(access, shop, "write", "store-1000")).toBe(true);
    expect((await access.authorize.identify(shop))?.actor).toMatchObject({
      actorId: `role:${EDITOR}`,
      kind: "agent",
      role: EDITOR,
    });
  });

  test("ends soon, and with the key of its controller", async () => {
    await using machine = await testMachine();
    const { access, you, controller, token } = await withRole(machine);
    const old = await token();
    moveTime(16 * 60_000);
    expect(await access.authorize.identify(old)).toBeNull();
    const next = await token();
    expect(await access.authorize.identify(next)).not.toBeNull();
    await access.manageKeys.end(you.key.id, controller.key.id);
    expect(await access.authorize.identify(next)).toBeNull();
    await expect(token()).rejects.toThrow("Only the controller");
  });

  test("only a controller gets one", async () => {
    await using machine = await testMachine();
    const { access, you, cli } = await withRole(machine);
    for (const { key } of [you, await cli(EVERYTHING)]) {
      await expect(
        access.speakForRoles.issueToken(key.id, SHOP, EDITOR),
      ).rejects.toThrow("Only the controller");
    }
  });
});

describe("the file of a role", () => {
  test("takes away at once, and adds only what an admin allows", async () => {
    await using machine = await testMachine();
    const { access, you, file, token } = await withRole(machine);
    const { speakForRoles } = access;
    const role = await token();

    file.lists = { allow: [{ set: EDIT }, { permission: "decide" }] };
    expect(await can(access, role, "decide")).toBe(false);
    const { waiting } = await speakForRoles.permissionsOf(SHOP, EDITOR);
    expect(waiting).toEqual(["decide"]);

    // It asks for more after the admin looked.
    file.lists = { allow: "everything" };
    await expect(
      speakForRoles.allowWaiting(you.key.id, SHOP, EDITOR, waiting),
    ).rejects.toThrow("more now than what you saw");
    file.lists = { allow: [{ set: EDIT }, { permission: "decide" }] };
    await speakForRoles.allowWaiting(you.key.id, SHOP, EDITOR, waiting);
    expect(await can(access, role, "decide")).toBe(true);

    file.lists = { ...file.lists, block: ["comment"] };
    expect(await can(access, role, "comment")).toBe(false);
    file.lists = { allow: [{ set: EDIT }, { permission: "decide" }] };
    expect(await can(access, role, "comment")).toBe(false);
    expect(await can(access, role, "decide")).toBe(true);
  });

  test("takes nothing away that an admin gave back while somebody read it", async () => {
    await using machine = await testMachine();
    const { access, you, file, token } = await withRole(machine);
    const { speakForRoles } = access;
    const role = await token();
    const starts = { allow: [{ set: EDIT }], block: [] };
    const limited = { ...starts, block: ["comment"] };
    const change = (seen: Lists, next: Lists | null) =>
      speakForRoles.changeLists(you.key.id, SHOP, EDITOR, seen, next);
    await change(starts, limited);
    expect(await can(access, role, "comment")).toBe(false);
    file.meanwhile = () => change(limited, null);
    const { counts } = await speakForRoles.permissionsOf(SHOP, EDITOR);
    expect(counts.has("comment")).toBe(true);
    expect(await can(access, role, "comment")).toBe(true);
  });

  test("counts for one initiative, also after its id changed", async () => {
    await using machine = await testMachine();
    const { access, you, file } = await withRole(machine);
    const { speakForRoles } = access;
    file.lists = { allow: "everything" };
    await speakForRoles.allowWaiting(you.key.id, SHOP, EDITOR, [
      "decide",
      "send-work",
      "see-output",
      "take-work",
    ]);
    const waits = async (name: string) =>
      (await speakForRoles.permissionsOf(name, EDITOR)).waiting.length > 0;
    expect(await waits(SHOP)).toBe(false);
    expect(await waits("store-1000")).toBe(false);
    // A new one with the same id was created at another time.
    expect(await waits("shop-2000")).toBe(true);
  });

  test("only an admin in a browser can allow more", async () => {
    await using machine = await testMachine();
    const { access, file, cli, controller } = await withRole(machine);
    file.lists = { allow: "everything" };
    for (const { key } of [await cli(EVERYTHING), controller]) {
      await expect(
        access.speakForRoles.allowWaiting(key.id, SHOP, EDITOR, ["decide"]),
      ).rejects.toThrow("in a browser");
    }
  });

  test("is not saved again if nothing changed", async () => {
    await using machine = await testMachine();
    const { access, file } = await withRole(machine);
    file.lists = {
      allow: [{ permission: "comment" }, { permission: "read" }],
      block: ["comment"],
    };
    await access.speakForRoles.permissionsOf(SHOP, EDITOR);
    const before = await access.registry.read();
    await access.speakForRoles.permissionsOf(SHOP, EDITOR);
    expect(await access.registry.read()).toBe(before);
  });
});

describe("the shell of a role", () => {
  test("is blocked while a CLI of an admin may do more", async () => {
    await using machine = await testMachine();
    const { access, you, cli } = await withRole(machine);
    const blocks = () => access.speakForRoles.shellBlocks(SHOP, EDITOR);
    expect(await blocks()).toEqual([]);

    await cli({ allow: [{ set: EDIT }], block: [] });
    expect(await blocks()).toEqual([]);
    const strong = await cli(EVERYTHING);
    expect(await blocks()).toEqual([
      expect.objectContaining({
        keyId: strong.key.id,
        keyName: "CLI",
        person: "Sam",
        more: expect.arrayContaining(["decide", "send-work"]),
      }),
    ]);
    await access.manageKeys.end(you.key.id, strong.key.id);
    expect(await blocks()).toEqual([]);
  });

  test("works again once an admin widened the role", async () => {
    await using machine = await testMachine();
    const { access, you, cli } = await withRole(machine);
    await cli({ allow: [{ set: EDIT }], block: [] });
    const { speakForRoles } = access;
    const blocks = () => speakForRoles.shellBlocks(SHOP, EDITOR);
    const change = async (next: Lists) => {
      const { lists } = await speakForRoles.permissionsOf(SHOP, EDITOR);
      await speakForRoles.changeLists(you.key.id, SHOP, EDITOR, lists, next);
    };
    await change({ allow: [{ set: EDIT }], block: ["write"] });
    expect((await blocks())[0]?.more).toEqual(["write"]);
    await change({ allow: "everything", block: [] });
    expect(await blocks()).toEqual([]);
  });
});

describe("the project", () => {
  test("is trusted only by an admin, and only this one", async () => {
    await using machine = await testMachine();
    const { access, you, cli, controller } = await withRole(machine);
    const { trustProject } = access;
    expect(await trustProject.isTrusted()).toBeNull();
    for (const { key } of [await cli(EVERYTHING), controller]) {
      await expect(trustProject.answer(key.id, true)).rejects.toThrow(
        "in a browser",
      );
    }
    await trustProject.answer(you.key.id, true);
    expect(await trustProject.isTrusted()).toBe(true);
    const other = await machine.open(await machine.workspaceDir("other"));
    expect(await other.trustProject.isTrusted()).toBeNull();
  });
});
