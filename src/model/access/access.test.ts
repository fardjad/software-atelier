import { describe, expect, test } from "bun:test";
import {
  type AccessContribution,
  type AccessKey,
  type AccessSource,
  type Addition,
  type Asker,
  allowChange,
  CORE_PERMISSIONS,
  confirmedCatalog,
  confirmedStart,
  covers,
  DECIDE_AND_SEND_WORK,
  defaultKeyEnd,
  EDIT,
  EVERYTHING,
  extendPermissions,
  type KeyKind,
  keyProblem,
  type Limits,
  type Lists,
  limitsOfNewKey,
  may,
  meets,
  type PermissionCatalog,
  permissionsOf,
  READING_AND_COMMENTING,
  type RoleLists,
  rememberTaken,
  rolePermissions,
  strongerKeys,
  waitingAdditions,
  withRenames,
} from "./index.ts";

const CORE = CORE_PERMISSIONS;
const ALL = CORE.permissions.map((p) => p.name);
const only = (...names: string[]): Lists => ({
  allow: names.map((permission) => ({ permission })),
  block: [],
});
const names = (catalog: PermissionCatalog, lists: Lists) =>
  [...permissionsOf(catalog, lists)].sort();
const asker = (
  kind: Exclude<KeyKind, "controller">,
  key: Lists,
  person: Lists,
  more: { admin?: boolean; keyIn?: string[]; personIn?: string[] } = {},
): Asker => ({
  kind,
  key: { lists: key, initiatives: more.keyIn },
  person: {
    lists: person,
    initiatives: more.personIn,
    admin: more.admin ?? false,
  },
});

describe("the permission rule", () => {
  test("a key does no more than its person, and follows them", () => {
    const person = only("read", "comment");
    expect(may(CORE, asker("cli", EVERYTHING, person), "comment")).toBe(true);
    expect(may(CORE, asker("cli", EVERYTHING, person), "write")).toBe(false);
    expect(
      may(CORE, asker("cli", EVERYTHING, only("read", "write")), "write"),
    ).toBe(true);
    // Its person may, but the key itself may not.
    expect(
      may(CORE, asker("client", READING_AND_COMMENTING, EVERYTHING), "write"),
    ).toBe(false);
  });

  test("an admin who blocks a permission for themselves blocks it for their CLI, not for their browser", () => {
    const own: Lists = { allow: "everything", block: ["send-work"] };
    const admin = { admin: true };
    expect(may(CORE, asker("cli", EVERYTHING, own, admin), "send-work")).toBe(
      false,
    );
    expect(
      may(CORE, asker("client", EVERYTHING, own, admin), "send-work"),
    ).toBe(false);
    expect(may(CORE, asker("user", own, own, admin), "send-work")).toBe(true);
  });

  test("a block wins, also over a set that gains the permission later", () => {
    const lists: Lists = {
      allow: [{ set: "rfc.author" }],
      block: ["rfc.publish"],
    };
    const before = extendPermissions(
      CORE,
      {
        permissions: [{ name: "draft", description: "" }],
        sets: [{ name: "author", title: "Author", permissions: ["draft"] }],
      },
      { id: "rfc" },
    );
    expect(names(before, lists)).toEqual(["rfc.draft"]);
    const after = extendPermissions(
      CORE,
      {
        permissions: [
          { name: "draft", description: "" },
          { name: "publish", description: "" },
          { name: "number", description: "" },
        ],
        sets: [
          {
            name: "author",
            title: "Author",
            permissions: ["draft", "publish", "number"],
          },
        ],
      },
      { id: "rfc" },
    );
    expect(names(after, lists)).toEqual(["rfc.draft", "rfc.number"]);
  });

  test("only the browser key of an admin has admin rights, and only a browser is a person", () => {
    const admin = { admin: true };
    for (const kind of ["cli", "client"] as const) {
      const key = asker(kind, EVERYTHING, EVERYTHING, admin);
      expect(meets(CORE, key, "admin")).toBe(false);
      expect(meets(CORE, key, "person")).toBe(false);
    }
    const role: Asker = {
      kind: "agent",
      permissions: new Set(ALL),
      initiative: "shop-1",
    };
    for (const other of [role, { kind: "controller" } as const]) {
      expect(meets(CORE, other, "admin")).toBe(false);
      expect(meets(CORE, other, "person")).toBe(false);
    }
    expect(
      meets(CORE, asker("user", EVERYTHING, EVERYTHING, admin), "admin"),
    ).toBe(true);
    const guest = asker("user", EVERYTHING, READING_AND_COMMENTING);
    expect(meets(CORE, guest, "admin")).toBe(false);
    expect(meets(CORE, guest, "person")).toBe(true);
  });

  test("without a key, only what is public is open", () => {
    expect(meets(CORE, undefined, "public")).toBe(true);
    for (const need of ["read", "person", "admin", "controller"]) {
      expect(meets(CORE, undefined, need)).toBe(false);
    }
  });

  test("a controller key has no permission of its own", () => {
    const controller: Asker = { kind: "controller" };
    expect(meets(CORE, controller, "controller")).toBe(true);
    for (const name of ALL) expect(may(CORE, controller, name)).toBe(false);
  });

  test("a key and its person can be limited to initiatives, also after one got another id", () => {
    const key = asker("cli", EVERYTHING, EVERYTHING, {
      keyIn: ["shop-20260101T000000000Z", "blog-20260202T000000000Z"],
      personIn: ["shop-20260101T000000000Z"],
    });
    const mayRead = (name: string) => may(CORE, key, "read", name);
    expect(mayRead("shop-20260101T000000000Z")).toBe(true);
    expect(mayRead("store-20260101T000000000Z")).toBe(true);
    expect(mayRead("blog-20260202T000000000Z")).toBe(false);
    // Deleted and created again with the same id.
    expect(mayRead("shop-20260303T000000000Z")).toBe(false);
  });

  test("a role only works in the initiative of its controller", () => {
    const role: Asker = {
      kind: "agent",
      permissions: new Set(["read"]),
      initiative: "shop-1",
    };
    expect(may(CORE, role, "read", "shop-1")).toBe(true);
    expect(may(CORE, role, "read", "blog-2")).toBe(false);
    expect(may(CORE, role, "write", "shop-1")).toBe(false);
  });

  test("who may send work sees what comes of it, unless that is blocked", () => {
    expect(names(CORE, only("send-work"))).toEqual(["see-output", "send-work"]);
    expect(
      names(CORE, { ...only("send-work"), block: ["see-output"] }),
    ).toEqual(["send-work"]);
    expect(names(CORE, { ...only("send-work"), block: ["send-work"] })).toEqual(
      [],
    );
  });
});

describe("permissions from outside Core", () => {
  const add = (
    access: AccessContribution,
    source: AccessSource,
    base: PermissionCatalog = CORE,
  ) => extendPermissions(base, access, source);
  const rfc = add(
    {
      permissions: [{ name: "publish", description: "" }],
      sets: [{ name: "author", title: "Author", permissions: ["publish"] }],
    },
    { id: "rfc" },
  );
  const numbering = {
    permissions: [{ name: "number", description: "" }],
    sets: [{ name: "author", title: "", permissions: ["number"] }],
  };

  test("an extension adds to a set of the Playbook that it extends", () => {
    const catalog = add(numbering, { id: "numbers", extendsId: "rfc" }, rfc);
    const lists: Lists = { allow: [{ set: "rfc.author" }], block: [] };
    expect(names(catalog, lists)).toEqual(["numbers.number", "rfc.publish"]);
    // Without extending it, the set is its own.
    expect(names(add(numbering, { id: "numbers" }, rfc), lists)).toEqual([
      "rfc.publish",
    ]);
  });

  test.each(["publish", "rfc.publish", "send-work"])(
    "a set cannot name the permission %s of another source",
    (name) => {
      expect(() =>
        add(
          { sets: [{ name: "mine", title: "", permissions: [name] }] },
          { id: "numbers", extendsId: "rfc" },
          rfc,
        ),
      ).toThrow();
    },
  );

  const extension = (access: AccessContribution) =>
    extendPermissions(CORE, access, { id: "rfc", fromExtension: true });
  const PUBLISH = {
    permissions: [{ name: "publish", description: "" }],
    sets: [{ name: "author", title: "Author", permissions: ["publish"] }],
  };

  test("nobody has one of an extension before it is confirmed", () => {
    const catalog = extension(PUBLISH);
    const waiting = waitingAdditions(catalog, [], []);
    expect(waiting).toEqual([
      { permission: "rfc.publish" },
      { set: "rfc.author", permission: "rfc.publish" },
    ]);
    const author: Lists = { allow: [{ set: "rfc.author" }], block: [] };
    for (const lists of [EVERYTHING, author]) {
      const has = (confirmed: readonly Addition[]) =>
        covers(confirmedCatalog(catalog, confirmed), lists, "rfc.publish");
      expect(has([])).toBe(false);
      expect(has(waiting)).toBe(true);
    }
    expect(waitingAdditions(catalog, [], waiting)).toEqual([]);
    // What comes with Atelier reaches everybody with an update.
    expect(waitingAdditions(rfc, [], [])).toEqual([]);
  });

  test("a known one that an extension puts into another set waits there", () => {
    const before = waitingAdditions(extension(PUBLISH), [], []);
    const wider = extension({
      ...PUBLISH,
      sets: [
        ...PUBLISH.sets,
        { name: "reader", title: "Reader", permissions: ["publish"] },
      ],
    });
    const waiting = { set: "rfc.reader", permission: "rfc.publish" };
    expect(waitingAdditions(wider, [], before)).toEqual([waiting]);
    const counting = confirmedCatalog(wider, before);
    const reader: Lists = { allow: [{ set: "rfc.reader" }], block: [] };
    expect(covers(counting, reader, "rfc.publish")).toBe(false);
    expect(covers(counting, EVERYTHING, "rfc.publish")).toBe(true);
  });

  test("the sets of a role from an extension wait, except the smallest ones", () => {
    const role = {
      id: "rfc.critic",
      startsWith: [EDIT, DECIDE_AND_SEND_WORK],
      fromExtension: true,
    };
    const waiting = { role: "rfc.critic", set: DECIDE_AND_SEND_WORK };
    expect(waitingAdditions(CORE, [role, role], [])).toEqual([waiting]);
    expect(confirmedStart(role, [])).toEqual([EDIT]);
    expect(confirmedStart(role, [waiting])).toEqual(role.startsWith);
    const own = { ...role, fromExtension: false };
    expect(confirmedStart(own, [])).toEqual(role.startsWith);
  });

  test("a rename or a split lifts no block, and nothing waits", () => {
    const after = add(
      {
        permissions: [
          { name: "release", description: "", replaces: ["publish"] },
          { name: "announce", description: "", replaces: ["publish"] },
        ],
        sets: [
          {
            name: "author",
            title: "Author",
            permissions: ["release", "announce"],
          },
        ],
      },
      { id: "rfc" },
    );
    const both = ["rfc.announce", "rfc.release"];
    const asExtension = {
      ...after,
      permissions: after.permissions.map((p) => ({
        ...p,
        ...(p.source ? { fromExtension: true } : {}),
      })),
    };
    expect(
      waitingAdditions(
        asExtension,
        [],
        [
          { permission: "rfc.publish" },
          { set: "rfc.author", permission: "rfc.publish" },
        ],
      ),
    ).toEqual([]);
    expect(names(after, only("rfc.publish"))).toEqual(both);
    for (const allow of ["everything", [{ set: "rfc.author" }]] as const) {
      const lists: Lists = { allow, block: ["rfc.publish"] };
      expect(names(after, lists).filter((n) => both.includes(n))).toEqual([]);
      // The saved list keeps the old name for a web app that was not updated.
      expect(withRenames(after, lists).block).toEqual([
        "rfc.publish",
        "rfc.release",
        "rfc.announce",
      ]);
    }
    // Also for a role, whose file and allowance both have the old name.
    const file: RoleLists = { ...only("read", "rfc.publish"), block: [] };
    expect(rolePermissions(after, file, file, [EDIT])).toEqual({
      counts: new Set(["read", ...both.toReversed()]),
      waiting: [],
    });
  });
});

describe("keys", () => {
  const now = new Date("2026-06-01T00:00:00.000Z");
  const here = { workspace: "w", signingKey: "s", now };
  const key: AccessKey = {
    id: "k",
    person: "p",
    name: "Laptop",
    kind: "user",
    workspace: "w",
    signingKey: "s",
    madeBy: "serve",
    createdAt: "2026-01-01T00:00:00.000Z",
    lastUsedAt: "2026-05-31T00:00:00.000Z",
    expiresAt: defaultKeyEnd(new Date("2026-01-01T00:00:00.000Z")),
  };

  test("work in their workspace until they end", () => {
    expect(key.expiresAt).toBe("2027-01-01T00:00:00.000Z");
    expect(keyProblem(key, here)).toBeNull();
    expect(keyProblem({ ...key, workspace: "v" }, here)).toBe(
      "other-workspace",
    );
    expect(keyProblem({ ...key, expiresAt: now.toISOString() }, here)).toBe(
      "expired",
    );
    expect(
      keyProblem({ ...key, lastUsedAt: "2026-05-02T00:00:00.000Z" }, here),
    ).toBe("unused");
    expect(keyProblem({ ...key, signingKey: "t" }, here)).toBe(
      "other-signing-key",
    );
  });

  test("an ended key stays ended, also with the signing key that it had", () => {
    const ended = {
      ...key,
      endedAt: "2026-05-31T00:00:00.000Z",
      endedBy: "signing-key",
    } as const;
    expect(keyProblem(ended, here)).toBe("ended");
  });

  test("made by somebody who is no admin have at most what their browser has", () => {
    const own: Limits = {
      lists: { allow: [{ set: EDIT }], block: ["comment"] },
      initiatives: ["shop-1"],
    };
    const made = limitsOfNewKey(
      CORE,
      { lists: EVERYTHING },
      { admin: false, key: own },
    );
    expect(made).toEqual(own);
    const more = limitsOfNewKey(
      CORE,
      {
        lists: { allow: [{ set: DECIDE_AND_SEND_WORK }], block: ["read"] },
        initiatives: ["shop-1", "blog-2"],
      },
      { admin: false, key: own },
    );
    expect(names(CORE, more.lists)).toEqual(["write"]);
    expect(more.initiatives).toEqual(["shop-1"]);
    expect(
      limitsOfNewKey(CORE, { lists: EVERYTHING }, { admin: true, key: own }),
    ).toEqual({ lists: EVERYTHING });
  });
});

describe("the lists of a role", () => {
  const starts = [EDIT];
  const counts = (file: RoleLists, allowed: RoleLists) => {
    const { counts, waiting } = rolePermissions(CORE, file, allowed, starts);
    return { counts: [...counts], waiting };
  };
  const edit = ["read", "comment", "write"];

  test("start with the sets of the Playbook", () => {
    expect(counts({}, {})).toEqual({ counts: edit, waiting: [] });
  });

  test("a wider one waits, and nothing later is allowed along with it", () => {
    const file: RoleLists = { allow: "everything" };
    expect(counts(file, {})).toEqual({
      counts: edit,
      waiting: ["decide", "send-work", "see-output", "take-work"],
    });
    expect(rememberTaken(CORE, file, {}, starts)).toEqual({
      allow: [{ set: EDIT }],
    });
    expect(counts(file, file).waiting).toEqual([]);
  });

  test("what the file took away stays away after it disappears from the file", () => {
    const narrower: RoleLists = {
      allow: [{ permission: "read" }, { permission: "comment" }],
      block: ["comment"],
    };
    expect(counts(narrower, {}).counts).toEqual(["read"]);
    const allowed = rememberTaken(CORE, narrower, {}, starts);
    expect(counts({}, allowed)).toEqual({
      counts: ["read"],
      waiting: ["comment", "write"],
    });
  });

  test("a change in the web app allows only what was changed", () => {
    // `send-work` came with a pull and waits.
    const before: RoleLists = {
      allow: [{ set: EDIT }, { permission: "send-work" }],
      block: ["comment"],
    };
    const allowed = rememberTaken(CORE, before, {}, starts);
    const after: RoleLists = {
      allow: [
        { set: EDIT },
        { permission: "send-work" },
        { permission: "decide" },
      ],
      block: [],
    };
    const next = allowChange(CORE, before, after, allowed, starts);
    expect(counts(after, next)).toEqual({
      counts: ["read", "comment", "write", "decide"],
      waiting: ["send-work", "see-output"],
    });
  });

  test("going back to the sets of the Playbook is a change like others", () => {
    const starts = [EDIT];
    const none: RoleLists = { allow: [] };
    // An admin took everything away, and now gives it back.
    expect(allowChange(CORE, none, {}, none, starts)).toEqual({});
    // What waited before still waits.
    const waits = { allow: [{ set: EDIT }] };
    const next = allowChange(CORE, waits, {}, none, starts);
    expect(rolePermissions(CORE, {}, next, starts).waiting).toEqual([
      "read",
      "comment",
      "write",
    ]);
  });

  test("an update of the Playbook reaches a role without lists of its own", () => {
    const { counts } = rolePermissions(CORE, {}, { block: ["comment"] }, [
      DECIDE_AND_SEND_WORK,
    ]);
    expect([...counts]).toEqual(ALL.filter((p) => p !== "comment"));
  });

  test("the shell is blocked by each key that may do more", () => {
    const cli = (keyId: string, lists: Lists) => ({
      keyId,
      permissions: permissionsOf(CORE, lists),
    });
    const role = permissionsOf(CORE, only(...edit));
    expect(
      strongerKeys(role, [
        cli("mine", EVERYTHING),
        cli("reader", only("read")),
        cli("sender", only("read", "send-work")),
      ]),
    ).toEqual([
      {
        keyId: "mine",
        more: ["decide", "send-work", "see-output", "take-work"],
      },
      { keyId: "sender", more: ["send-work", "see-output"] },
    ]);
    expect(strongerKeys(role, [])).toEqual([]);
  });
});
