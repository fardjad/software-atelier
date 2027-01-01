import { describe, expect, spyOn, test } from "bun:test";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { IssuedKey } from "../src/application/access/index.ts";
import { accountConfigFolder } from "../src/infrastructure/adapters/access/config-folder.ts";
import { RegistryFile } from "../src/infrastructure/adapters/access/registry-file.ts";
import { newSecret } from "../src/infrastructure/adapters/access/signing-key.ts";
import { ensureWorkspaceKey } from "../src/infrastructure/adapters/access/workspace-id.ts";
import {
  MissingSecretStoreError,
  type SecretStore,
} from "../src/infrastructure/adapters/secret-store.ts";
import type { Access } from "../src/infrastructure/shared/access.ts";
import {
  isSignedBy,
  newNonce,
  proofText,
} from "../src/infrastructure/shared/web-app-proof.ts";
import {
  EVERYTHING,
  type Lists,
  READING_AND_COMMENTING,
} from "../src/model/index.ts";
import {
  ADDRESS,
  signInAsYou,
  swap,
  type TestMachine,
  testMachine,
} from "./support/access.ts";

const DAY = 24 * 60 * 60_000;
const works = async (access: Access, { token }: IssuedKey) =>
  (await access.authorize.identify(token)) !== null;
const can = async (access: Access, { token }: IssuedKey, need: string) => {
  const caller = await access.authorize.identify(token);
  return access.authorize.allows(caller ?? undefined, need);
};
const blocks = (...block: string[]): Lists => ({ allow: "everything", block });

/** You, and Ann with these permissions. */
async function withAnn(machine: TestMachine, lists: Lists) {
  const access = await machine.open();
  const you = await signInAsYou(access);
  const code = await access.managePeople.invite(
    you.key.id,
    { name: "Ann" },
    { lists },
  );
  return { access, you, ann: await swap(access, code) };
}

describe("a sign-in link", () => {
  test("of serve makes you an admin, and later ones sign in the same person", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const code = await access.signIn.printedLink("Sam from Git");
    expect(await access.signIn.preview(code)).toEqual({
      name: "Sam from Git",
      asksForName: true,
    });
    const first = await swap(access, code, " Sam ");
    expect(await can(access, first, "admin")).toBe(true);
    expect(await access.signIn.isSignedIn(ADDRESS)).toBe(true);
    expect(await access.signIn.isSignedIn("http://localhost:4174")).toBe(false);

    // Also in another workspace, where nobody enters a name again.
    const other = await machine.open(await machine.workspaceDir("other"));
    const again = await other.signIn.printedLink("Somebody");
    expect(await other.signIn.preview(again)).toEqual({
      name: "Sam",
      asksForName: false,
    });
    const second = await swap(other, again);
    expect(second.key.person).toBe(first.key.person);
    expect(await works(access, second)).toBe(false);
    expect(await works(other, first)).toBe(false);
  });

  test("works once, for a short time, and only the last one of serve", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const old = await access.signIn.printedLink("Sam");
    const code = await access.signIn.printedLink("Sam");
    await expect(swap(access, old, "Sam")).rejects.toThrow(
      "does not work any more",
    );
    await access.signIn.preview(code);
    await swap(access, code, "Sam");
    await expect(swap(access, code, "Sam")).rejects.toThrow(
      "does not work any more",
    );
    const late = await access.signIn.printedLink("Sam");
    machine.wait(11 * 60_000);
    await expect(swap(access, late)).rejects.toThrow("does not work any more");
  });

  test("replaces the key that the browser had", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const you = await signInAsYou(access);
    const next = await access.signIn.swap({
      code: await access.signIn.printedLink(""),
      browser: "Firefox",
      address: ADDRESS,
      replaces: you.key.id,
    });
    expect(await works(access, you)).toBe(false);
    expect(await works(access, next)).toBe(true);
  });

  test("does not end the key of somebody else", async () => {
    await using machine = await testMachine();
    const { access, you, ann } = await withAnn(machine, READING_AND_COMMENTING);
    await access.signIn.swap({
      code: await access.manageKeys.makeLink(ann.key.id),
      browser: "Firefox",
      address: ADDRESS,
      replaces: you.key.id,
    });
    expect(await works(access, you)).toBe(true);
  });

  test("ends with the key that made it", async () => {
    await using machine = await testMachine();
    const { access, you, ann } = await withAnn(machine, READING_AND_COMMENTING);
    const code = await access.manageKeys.makeLink(ann.key.id);
    await access.manageKeys.end(you.key.id, ann.key.id);
    await expect(swap(access, code)).rejects.toThrow("does not work any more");
  });
});

describe("a key", () => {
  test.each(["setRights", "makeAdmin"] as const)(
    "of somebody whose access ended does not come back with %s",
    async (how) => {
      await using machine = await testMachine();
      const { access, you, ann } = await withAnn(machine, EVERYTHING);
      const { person } = ann.key;
      const endsAt = new Date(machine.clock.now.getTime() + DAY).toISOString();
      await access.managePeople.setRights(you.key.id, person, {
        lists: EVERYTHING,
        endsAt,
      });
      expect(await works(access, ann)).toBe(true);
      machine.wait(2 * DAY);
      expect(await works(access, ann)).toBe(false);
      if (how === "makeAdmin") {
        await access.managePeople.makeAdmin(you.key.id, person);
      } else {
        await access.managePeople.setRights(you.key.id, person, {
          lists: EVERYTHING,
        });
      }
      expect(await works(access, ann)).toBe(false);
    },
  );

  test("of yourself does not come back with a link of serve", async () => {
    await using machine = await testMachine();
    const { access, you, ann } = await withAnn(machine, EVERYTHING);
    const cli = await access.manageKeys.make(you.key.id, {
      kind: "cli",
      name: "Terminal",
    });
    await access.managePeople.makeAdmin(you.key.id, ann.key.person);
    await access.managePeople.removeAdmin(ann.key.id, you.key.person, {
      lists: EVERYTHING,
      endsAt: new Date(machine.clock.now.getTime() + DAY).toISOString(),
    });
    expect(await works(access, cli)).toBe(true);
    machine.wait(2 * DAY);
    const again = await signInAsYou(access);
    expect(again.key.person).toBe(you.key.person);
    expect(await works(access, again)).toBe(true);
    expect(await works(access, cli)).toBe(false);
  });

  test("follows its person, and ends with their access", async () => {
    await using machine = await testMachine();
    const { access, you, ann } = await withAnn(machine, EVERYTHING);
    const cli = await access.manageKeys.make(ann.key.id, {
      kind: "cli",
      name: "Laptop",
    });
    expect(await can(access, cli, "write")).toBe(true);
    const person = ann.key.person;
    await access.managePeople.setRights(you.key.id, person, {
      lists: READING_AND_COMMENTING,
    });
    expect(await can(access, cli, "write")).toBe(false);
    expect(await can(access, cli, "read")).toBe(true);
    await access.managePeople.remove(you.key.id, person);
    expect(await works(access, cli)).toBe(false);
    // Coming back brings no old key back.
    const back = await access.managePeople.invite(you.key.id, { person });
    expect((await swap(access, back)).key.person).toBe(person);
    expect(await works(access, cli)).toBe(false);
  });

  test("ends without use for 30 days, and at its date", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const you = await signInAsYou(access);
    const make = (expiresAt?: string) =>
      access.manageKeys.make(you.key.id, {
        kind: "client",
        name: "Script",
        ...(expiresAt ? { expiresAt } : {}),
      });
    const short = await make(
      new Date(machine.clock.now.getTime() + 2 * DAY).toISOString(),
    );
    const unused = await make();
    machine.wait(3 * DAY);
    expect(await works(access, short)).toBe(false);
    machine.wait(26 * DAY);
    expect(await works(access, you)).toBe(true);
    machine.wait(2 * DAY);
    expect(await works(access, unused)).toBe(false);
    expect(await works(access, you)).toBe(true);
    await expect(make("2020-01-01")).rejects.toThrow("ended already");
  });

  test("of somebody who is no admin gives at most what their browser has", async () => {
    await using machine = await testMachine();
    const { access, you, ann } = await withAnn(machine, EVERYTHING);
    const { manageKeys } = access;
    await manageKeys.change(you.key.id, ann.key.id, {
      limits: { lists: blocks("send-work"), initiatives: ["shop-1"] },
    });
    const cli = await manageKeys.make(ann.key.id, { kind: "cli", name: "CLI" });
    expect(cli.key.limits).toEqual({
      lists: blocks("send-work"),
      initiatives: ["shop-1"],
    });
    // Neither can it give back to itself what an admin took.
    await manageKeys.change(ann.key.id, ann.key.id, {
      limits: { lists: EVERYTHING },
    });
    expect(await can(access, ann, "send-work")).toBe(false);
    const browser = await swap(access, await manageKeys.makeLink(ann.key.id));
    expect(browser.key.limits?.lists).toEqual(blocks("send-work"));
  });

  test("that is no browser key of the person changes nothing", async () => {
    await using machine = await testMachine();
    const { access, you, ann } = await withAnn(machine, EVERYTHING);
    const { manageKeys, managePeople } = access;
    const cli = await manageKeys.make(you.key.id, { kind: "cli", name: "CLI" });
    const annId = ann.key.person;
    const refused = [
      () => manageKeys.make(cli.key.id, { kind: "cli", name: "More" }),
      () => manageKeys.makeLink(cli.key.id),
      () => manageKeys.end(cli.key.id, you.key.id),
      () => managePeople.makeAdmin(cli.key.id, annId),
      () => access.signingKey.replace(cli.key.id),
      () => manageKeys.make(ann.key.id, { kind: "controller", name: "Mine" }),
      () => manageKeys.makeLink(ann.key.id, { person: you.key.person }),
      () => managePeople.invite(ann.key.id, { name: "Eve" }),
      () => managePeople.list(ann.key.id),
      () => managePeople.makeAdmin(ann.key.id, annId),
      () => access.signingKey.replace(ann.key.id),
    ];
    const before = await access.registry.read();
    for (const attempt of refused) {
      expect(await attempt().catch((e: Error) => e.name)).toBe(
        "AccessDeniedError",
      );
    }
    await expect(manageKeys.end(ann.key.id, you.key.id)).rejects.toThrow(
      "no such key",
    );
    expect(await access.registry.read()).toEqual(before);
    expect((await manageKeys.list(ann.key.id)).map((e) => e.key.id)).toEqual([
      ann.key.id,
    ]);
  });

  test("that was logged out can still be ended because somebody stole it", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const you = await signInAsYou(access);
    const cli = await access.manageKeys.make(you.key.id, {
      kind: "cli",
      name: "CLI",
    });
    const endedBy = async () =>
      (await access.registry.read()).keys[cli.key.id]?.endedBy;
    await access.manageKeys.logout(cli.key.id);
    expect(await endedBy()).toBe("logout");
    await access.manageKeys.end(you.key.id, cli.key.id);
    expect(await endedBy()).toBe("person");
    await access.manageKeys.logout(cli.key.id);
    expect(await endedBy()).toBe("person");
  });
});

test("removing an admin ends their controllers and links, and no other key", async () => {
  await using machine = await testMachine();
  const { access, you, ann } = await withAnn(machine, READING_AND_COMMENTING);
  const { manageKeys, managePeople } = access;
  await managePeople.makeAdmin(you.key.id, ann.key.person);
  expect(await can(access, ann, "admin")).toBe(true);
  const controller = await manageKeys.make(ann.key.id, {
    kind: "controller",
    name: "Agents",
  });
  const cli = await manageKeys.make(ann.key.id, { kind: "cli", name: "CLI" });
  const invitation = await managePeople.invite(ann.key.id, { name: "Eve" });
  expect(await can(access, controller, "controller")).toBe(true);

  await managePeople.removeAdmin(you.key.id, ann.key.person);
  await managePeople.makeAdmin(you.key.id, ann.key.person);
  expect(await works(access, controller)).toBe(false);
  await expect(swap(access, invitation)).rejects.toThrow(
    "does not work any more",
  );
  expect(await works(access, cli)).toBe(true);
});

test("two people cannot have the same name", async () => {
  await using machine = await testMachine();
  const { access, you, ann } = await withAnn(machine, READING_AND_COMMENTING);
  const { managePeople } = access;
  await expect(
    managePeople.invite(you.key.id, { name: "ann" }),
  ).rejects.toThrow("already somebody");
  await expect(
    managePeople.rename(ann.key.id, ann.key.person, "SAM"),
  ).rejects.toThrow("already somebody");
  await expect(
    managePeople.rename(ann.key.id, ann.key.person, "Sa\u200bm"),
  ).rejects.toThrow("cannot be seen");
  await managePeople.rename(ann.key.id, ann.key.person, "Anna");
  // Somebody can take the name of an invitation before it is used.
  const code = await managePeople.invite(you.key.id, { name: "Eve" });
  await managePeople.rename(ann.key.id, ann.key.person, "Eve");
  await swap(access, code);
  expect(
    (await managePeople.list(you.key.id)).map((p) => p.person.name).sort(),
  ).toEqual(["Eve", "Eve 2", "Sam"]);
});

describe("two web apps", () => {
  const start = (machine: TestMachine, workspace: string, args: string[]) => {
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "support/access-process.ts"),
        machine.folder,
        workspace,
        machine.clock.now.toISOString(),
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

describe("the registry", () => {
  test("keeps what a newer version saved", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const you = await signInAsYou(access);
    const file = Bun.file(join(machine.machine.configFolder, "access.json"));
    const saved = await file.json();
    saved.later = { a: 1 };
    saved.keys[you.key.id].later = true;
    saved.people[you.key.person].later = true;
    saved.workspaces[you.key.workspace].later = true;
    await Bun.write(file, JSON.stringify(saved));
    await access.manageKeys.change(you.key.id, you.key.id, { name: "Phone" });
    await access.managePeople.rename(you.key.id, you.key.person, "Samuel");
    await access.managePeople.invite(you.key.id, { name: "Ann" });
    await access.managePeople.setRights(you.key.id, you.key.person, {
      lists: blocks("send-work"),
    });
    const after = await file.json();
    expect(after.later).toEqual({ a: 1 });
    expect(after.keys[you.key.id]).toMatchObject({
      later: true,
      name: "Phone",
    });
    expect(after.people[you.key.person].later).toBe(true);
    expect(after.workspaces[you.key.workspace].later).toBe(true);
  });

  test("is only for its user, and is not replaced if it is damaged", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    await signInAsYou(access);
    const path = join(machine.machine.configFolder, "access.json");
    if (process.platform !== "win32") {
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }
    for (const damaged of ["", "[]", '{"keys":[]}']) {
      await Bun.write(path, damaged);
      await expect(access.signIn.printedLink("Sam")).rejects.toThrow(
        "is damaged",
      );
      expect(await Bun.file(path).text()).toBe(damaged);
    }
  });

  test("holds no code and no key", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const code = await access.signIn.printedLink("Sam");
    const { folder } = machine;
    const saved = () => Bun.file(join(folder, "config/access.json")).text();
    expect(await saved()).not.toContain(code);
    const { token } = await swap(access, code, "Sam");
    expect(await saved()).not.toContain(token);
    expect(await saved()).not.toContain(token.split(".")[2] ?? "");
  });

  test("tells other web apps that it changed", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const { promise, resolve } = Promise.withResolvers<void>();
    const stop = access.registry.watch(resolve);
    await signInAsYou(await machine.open());
    await promise;
    stop();
  });
});

describe("a workspace", () => {
  test("is another one if another project is put in its folder", async () => {
    await using machine = await testMachine();
    const dir = await machine.workspaceDir();
    const away = join(machine.folder, "away");
    const first = await machine.open(dir);
    const you = await signInAsYou(first);
    const invitation = await first.managePeople.invite(you.key.id, {
      name: "Ann",
    });
    await rename(dir, away);

    await mkdir(dir);
    const second = await machine.open(dir);
    expect(await works(second, you)).toBe(false);
    await expect(swap(second, invitation)).rejects.toThrow(
      "does not work any more",
    );
    await expect(second.managePeople.list(you.key.id)).rejects.toThrow(
      "Only a person",
    );
    expect(await second.signIn.isSignedIn(ADDRESS)).toBe(false);

    // The first one comes back, with everything that it had.
    await rm(dir, { recursive: true });
    await rename(away, dir);
    const back = await machine.open(dir);
    expect(await works(back, you)).toBe(true);
    await swap(back, invitation);
    expect(await back.managePeople.list(you.key.id)).toHaveLength(2);

    // In another folder, it is another one too.
    await rename(dir, away);
    expect(await works(await machine.open(away), you)).toBe(false);
  });

  test("gets one id, also if two programs start at once", async () => {
    await using machine = await testMachine();
    const dir = await machine.workspaceDir();
    const keys = await Promise.all(
      Array.from({ length: 8 }, () => ensureWorkspaceKey(dir)),
    );
    expect(new Set(keys).size).toBe(1);
    expect((await readdir(join(dir, ".local"))).sort()).toEqual([
      ".gitignore",
      "workspace-id",
    ]);
  });
});

describe("the signing key", () => {
  test("is asked for without stopping other web apps", async () => {
    await using machine = await testMachine();
    const { secrets } = machine.machine;
    const dir = await machine.workspaceDir();
    const running = await machine.open(dir);
    const you = await signInAsYou(running);
    machine.wait(2 * 60 * 60_000);
    const asked = Promise.withResolvers<void>();
    const answered = Promise.withResolvers<void>();
    const starting = await machine.connect(
      {
        secrets: {
          ...secrets,
          get: async (name) => {
            asked.resolve();
            await answered.promise;
            return secrets.get(name);
          },
        },
      },
      dir,
    );
    const opened = starting.signingKey.open();
    await asked.promise;
    // This saves that the key was used, for which it needs the lock.
    expect(await works(running, you)).toBe(true);
    answered.resolve();
    await opened;
    expect(await works(starting, you)).toBe(true);
  });

  test("stays the same if a new one cannot be saved", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const you = await signInAsYou(access);
    const failing = spyOn(RegistryFile.prototype, "change").mockImplementation(
      async function (this: RegistryFile, apply) {
        await apply(await this.read());
        throw new Error("The disk is full");
      },
    );
    try {
      await expect(access.signingKey.replace(you.key.id)).rejects.toThrow(
        "The disk is full",
      );
      // The key works, although nobody can save that it was used.
      machine.wait(2 * 60 * 60_000);
      expect(await works(access, you)).toBe(true);
    } finally {
      failing.mockRestore();
    }
    const again = await machine.open();
    expect(await works(again, you)).toBe(true);
  });

  const noStore: SecretStore = {
    get: () => Promise.reject(new MissingSecretStoreError()),
    set: () => Promise.reject(new MissingSecretStoreError()),
    delete: () => Promise.reject(new MissingSecretStoreError()),
  };

  test("signs tokens that hold no permission", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const { token, key } = await signInAsYou(access);
    const [header = "", payload = ""] = token.split(".");
    const parse = (part: string) =>
      JSON.parse(Buffer.from(part, "base64url").toString());
    expect(parse(header)).toEqual({ alg: "EdDSA", typ: "JWT" });
    const claims = parse(payload);
    expect(Object.keys(claims).sort()).toEqual(
      ["exp", "iat", "jti", "kind", "name", "sub"].sort(),
    );
    const forged = (change: object, head: object = parse(header)) =>
      [
        Buffer.from(JSON.stringify(head)).toString("base64url"),
        Buffer.from(JSON.stringify({ ...claims, ...change })).toString(
          "base64url",
        ),
        token.split(".")[2],
      ].join(".");
    for (const wrong of [
      "",
      "a.b.c",
      `${token}.x`,
      token.slice(0, -4),
      forged({ kind: "user", jti: "other" }),
      forged({}, { alg: "none", typ: "JWT" }),
      key.id,
    ]) {
      expect(await access.authorize.identify(wrong)).toBeNull();
    }
  });

  test("proves the web app with a text that never works as a token", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const you = await signInAsYou(access);
    const nonce = newNonce();
    const prove = (address: string, text = nonce) =>
      access.proveWebApp.prove({ nonce: text, address }, [ADDRESS]);
    const { publicKey, workspace, signature } = await prove(ADDRESS);
    expect(publicKey).toBe(you.publicKey);
    expect(workspace).toBe(you.key.workspace);
    const text = proofText({ nonce, address: ADDRESS, workspace });
    expect(isSignedBy(you.publicKey, text, signature)).toBe(true);
    const others = [
      { nonce: newNonce(), address: ADDRESS, workspace },
      { nonce, address: "http://localhost:4174", workspace },
      { nonce, address: ADDRESS, workspace: "other" },
    ];
    for (const other of others) {
      expect(isSignedBy(you.publicKey, proofText(other), signature)).toBe(
        false,
      );
    }
    expect(text.startsWith("eyJ")).toBe(false);
    const asToken = `${Buffer.from(text).toString("base64url")}.${signature}`;
    for (const token of [`${text}.${signature}`, asToken]) {
      expect(await access.authorize.identify(token)).toBeNull();
    }
    // A client cannot choose a text that would be the start of a token, or another address.
    await expect(prove("http://localhost:3000")).rejects.toThrow("is not at");
    await expect(prove(ADDRESS, "short")).rejects.toThrow("random");
  });

  test("ends all keys when it is replaced, also if the old one comes back", async () => {
    await using machine = await testMachine();
    const access = await machine.open();
    const running = await machine.open();
    const you = await signInAsYou(access);
    const cli = await access.manageKeys.make(you.key.id, {
      kind: "cli",
      name: "CLI",
    });
    await access.manageKeys.logout(cli.key.id);
    const old = (await machine.machine.secrets.get("signing-key")) ?? "";
    const link = await access.signIn.printedLink("");
    await access.signingKey.replace(you.key.id);
    expect(await works(access, you)).toBe(false);
    await expect(swap(access, link)).rejects.toThrow("does not work any more");
    // Another web app that runs already uses the new one.
    const next = await signInAsYou(running);
    expect(await works(access, next)).toBe(true);

    await machine.machine.secrets.set("signing-key", old);
    await expect(machine.open()).rejects.toThrow(
      "not the one that Atelier used",
    );
    await access.signingKey.open({ accept: true });
    expect(await works(access, you)).toBe(false);
    const { keys } = await access.registry.read();
    expect([keys[you.key.id]?.endedBy, keys[cli.key.id]?.endedBy]).toEqual([
      "signing-key",
      "signing-key",
    ]);
    expect(await works(access, next)).toBe(false);
  });

  test("comes from the variable only where there is no password store", async () => {
    await using machine = await testMachine();
    const [one, two] = [newSecret(), newSecret()];
    const dir = await machine.workspaceDir();
    const withStore = await machine.open(dir, { signingKeyVariable: one });
    const you = await signInAsYou(withStore);
    expect((await withStore.registry.read()).signingKey?.from).toBe("store");

    // The store is gone: nothing ends before somebody accepts it.
    const variable = (signingKeyVariable: string) =>
      machine.open(dir, { secrets: noStore, signingKeyVariable });
    await expect(variable(one)).rejects.toThrow("now comes from a variable");
    expect(await works(withStore, you)).toBe(true);
    await expect(variable("")).rejects.toThrow("no password store");
    await expect(variable("abc")).rejects.toThrow("is no signing key");
    const broken: SecretStore = {
      ...noStore,
      get: () => Promise.reject(new Error("The store is locked.")),
    };
    await expect(
      machine.open(dir, { secrets: broken, signingKeyVariable: one }),
    ).rejects.toThrow("The store is locked.");
    expect(await works(withStore, you)).toBe(true);

    await using bare = await testMachine();
    const first = await bare.open(undefined, {
      secrets: noStore,
      signingKeyVariable: one,
    });
    const me = await signInAsYou(first);
    await expect(first.signingKey.replace(me.key.id)).rejects.toThrow(
      "variable",
    );
    await expect(first.signingKey.open({ accept: true })).rejects.toThrow(
      "still",
    );
    const changed = { secrets: noStore, signingKeyVariable: two };
    await expect(bare.open(undefined, changed)).rejects.toThrow("not the one");
    expect(await works(first, me)).toBe(true);

    // Accepting it ends the key for good, also after the variable is changed back.
    const accept = async (signingKeyVariable: string) => {
      const access = await bare.connect({
        secrets: noStore,
        signingKeyVariable,
      });
      await access.signingKey.open({ accept: true });
      return access;
    };
    await accept(two);
    await expect(works(first, me)).rejects.toThrow("Another web app uses");
    expect(await works(await accept(one), me)).toBe(false);
  });

  test("of a program for trying out touches neither your account nor your password store", async () => {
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
});
