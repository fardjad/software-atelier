/** What the page "Keys and people" does, through the web app. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { IssuedKey } from "../src/application/access/index.ts";
import type {
  AccessOverview,
  NewKey,
  NewLink,
} from "../src/infrastructure/protocol/access.ts";
import {
  ME_PATH,
  SIGN_IN_PATH,
} from "../src/infrastructure/protocol/sign-in.ts";
import { EVERYTHING, READING_AND_COMMENTING } from "../src/model/index.ts";
import { webAppWithLogin } from "./support/web-app.ts";

let web: Awaited<ReturnType<typeof webAppWithLogin>>;
beforeEach(async () => {
  web = await webAppWithLogin({ second: "Second" });
});
afterEach(() => web[Symbol.asyncDispose]());

type Token = Pick<IssuedKey, "token">;
const ask = (who: Token, method: string, path: string, body?: object) =>
  web.ask(who as IssuedKey, method, `/api/access${path}`, body);

const overview = async (who: Token): Promise<AccessOverview> =>
  (await ask(who, "GET", "")).json();

/** Does it, or fails with what the web app says. */
async function done<T>(
  who: Token,
  method: string,
  path: string,
  body?: object,
): Promise<T> {
  const answer = await ask(who, method, path, body);
  if (!answer.ok) throw new Error(await answer.text());
  return answer.json();
}

const works = async ({ token }: Token) =>
  (await web.ask({ token } as IssuedKey, "GET", ME_PATH)).status === 200;

const read = async (who: Token, initiative: string) =>
  (await web.ask(who as IssuedKey, "GET", `/api/initiatives/${initiative}`))
    .status;

/** Opens a link in a browser of its own. */
async function open({ link }: NewLink, name?: string): Promise<Token> {
  const answer = await web.ask(null, "POST", SIGN_IN_PATH, {
    code: link.split("#token=")[1],
    ...(name ? { name } : {}),
  });
  if (!answer.ok) throw new Error(await answer.text());
  return { token: ((await answer.json()) as { key: string }).key };
}

const invite = async (by: Token, name: string, rights: object) =>
  open(await done<NewLink>(by, "POST", "/people", { who: { name }, rights }));

const personIn = async (by: Token, name: string) => {
  const person = (await overview(by)).people.find((p) => p.name === name);
  if (!person) throw new Error(`There is no ${name}.`);
  return person;
};

describe("Keys and people", () => {
  test("an admin invites, limits, and removes a second person", async () => {
    const { admin } = web.keys;
    const kim = await invite(admin, "Kim", {
      lists: READING_AND_COMMENTING,
      initiatives: ["first"],
    });
    expect(await read(kim, "first")).toBe(200);
    expect(await read(kim, "second")).not.toBe(200);

    const { id, rights } = await personIn(admin, "Kim");
    expect(rights.initiatives).toEqual(["first"]);
    await done(admin, "PATCH", `/people/${id}`, {
      rights: { lists: rights.lists, initiatives: ["second"] },
    });
    expect(await read(kim, "first")).not.toBe(200);
    expect(await read(kim, "second")).toBe(200);

    await done(admin, "DELETE", `/people/${id}`);
    expect(await works(kim)).toBe(false);
    // Atelier still knows them, so they can come back.
    const { people, others } = await overview(admin);
    expect(people.map((p) => p.name)).not.toContain("Kim");
    expect(others).toEqual([{ id, name: "Kim" }]);
  });

  test("somebody else sees only what is theirs, and changes nobody", async () => {
    const { admin } = web.keys;
    const kim = await invite(admin, "Kim", { lists: READING_AND_COMMENTING });
    const seen = await overview(kim);
    expect(seen.people.map((p) => p.name)).toEqual(["Kim"]);
    expect(seen.keys).toHaveLength(1);
    expect(seen.keys[0]).toMatchObject({ isThis: true, kind: "user" });
    const you = seen.me.id;
    const adminId = (await overview(admin)).me.id;
    const all = { rights: { lists: EVERYTHING } };
    for (const [method, path, body] of [
      ["POST", "/people", { who: { name: "Lee" }, ...all }],
      ["PATCH", `/people/${you}`, all],
      ["PATCH", `/people/${adminId}`, { name: "Nobody" }],
      ["PUT", `/people/${you}/admin`, undefined],
      ["DELETE", `/people/${adminId}`, undefined],
      ["DELETE", `/people/${adminId}/admin`, all],
      ["POST", "/end-keys", { person: adminId }],
      ["POST", "/links", { person: adminId }],
      ["POST", "/keys", { kind: "controller", name: "Agents" }],
      ["POST", "/signing-key", undefined],
      ["GET", "/new-permissions", undefined],
    ] as const) {
      const { status } = await ask(kim, method, path, body);
      expect(`${method} ${path} ${status}`).toBe(`${method} ${path} 403`);
    }
    await done(kim, "PATCH", `/people/${you}`, { name: "Kim B" });
    expect((await overview(kim)).people[0]?.name).toBe("Kim B");
  });

  test("a CLI key cannot use the page", async () => {
    expect((await ask(web.keys.cli, "GET", "")).status).toBe(403);
  });

  test("an admin does everything also to another admin, whose controllers stop with the role", async () => {
    const { admin } = web.keys;
    const lee = await invite(admin, "Lee", { lists: READING_AND_COMMENTING });
    const { id } = await personIn(admin, "Lee");
    await done(admin, "PUT", `/people/${id}/admin`);
    const agents = await done<NewKey>(lee, "POST", "/keys", {
      kind: "controller",
      name: "Agents",
    });
    const cli = await done<NewKey>(admin, "POST", "/keys", {
      kind: "cli",
      name: "Laptop",
      person: id,
    });
    const link = await done<NewLink>(lee, "POST", "/links", {});
    const keyWorks = async ({ token }: NewKey) =>
      (await web.ask({ token } as IssuedKey, "GET", "/api/key")).ok;
    expect(await keyWorks(agents)).toBe(true);

    // Lee is an admin like you, so this works in both directions.
    const you = (await overview(admin)).me.id;
    await done(lee, "PATCH", `/people/${you}`, { name: "You" });
    await done(admin, "DELETE", `/people/${id}/admin`, {
      rights: { lists: READING_AND_COMMENTING },
    });
    expect(await keyWorks(agents)).toBe(false);
    expect(await keyWorks(cli)).toBe(true);
    await expect(open(link)).rejects.toThrow();
    expect((await personIn(admin, "Lee")).isAdmin).toBe(false);
    await done(admin, "POST", "/end-keys", { person: id });
    expect(await works(lee)).toBe(false);
    expect(await keyWorks(cli)).toBe(false);
  });

  test("a key that a limited browser makes has its limits", async () => {
    const { admin } = web.keys;
    const lists = { allow: [{ permission: "read" }], block: [] };
    const kim = await invite(admin, "Kim", { lists: EVERYTHING });
    const small = await open(
      await done<NewLink>(kim, "POST", "/links", {
        limits: { lists, initiatives: ["first"] },
      }),
    );
    const made = await done<NewKey>(small, "POST", "/keys", {
      kind: "cli",
      name: "Laptop",
      limits: { lists: EVERYTHING },
    });
    const shown = (await overview(kim)).keys.find((k) => k.name === "Laptop");
    expect(shown?.limits).toEqual({ lists, initiatives: ["first"] });
    expect(await read(made, "first")).toBe(200);
    expect(await read(made, "second")).not.toBe(200);
  });

  test("a key can be changed without a new one, and ended", async () => {
    const { admin, cli } = web.keys;
    const { id } = cli.key;
    await done(admin, "PATCH", `/keys/${id}`, {
      name: "Old laptop",
      limits: { lists: READING_AND_COMMENTING, initiatives: ["second"] },
    });
    expect(await read(cli, "first")).not.toBe(200);
    expect(await read(cli, "second")).toBe(200);
    await done(admin, "DELETE", `/keys/${id}`);
    const ended = (await overview(admin)).keys.find((k) => k.id === id);
    expect(ended).toMatchObject({
      name: "Old laptop",
      ended: "Ended by its person",
      canEnd: false,
    });
  });

  test("a link that nobody used can be cancelled", async () => {
    const { admin } = web.keys;
    const link = await done<NewLink>(admin, "POST", "/people", {
      who: { name: "Kim" },
      rights: { lists: READING_AND_COMMENTING },
    });
    const { links } = await overview(admin);
    expect(links).toMatchObject([{ person: "Kim", isInvitation: true }]);
    // What is shown does not sign in anybody.
    expect(JSON.stringify(links)).not.toContain(link.link.split("=")[1]);
    await done(
      admin,
      "DELETE",
      `/links/${encodeURIComponent(links[0]?.id ?? "")}`,
    );
    await expect(open(link)).rejects.toThrow();
  });

  test("signing out ends the key of the browser with its own reason", async () => {
    const { admin } = web.keys;
    const kim = await invite(admin, "Kim", { lists: READING_AND_COMMENTING });
    const { token } = kim;
    await web.ask({ token } as IssuedKey, "DELETE", "/api/key");
    expect(await works(kim)).toBe(false);
    const { id } = await personIn(admin, "Kim");
    const key = (await overview(admin)).keys.find((k) => k.person === id);
    expect(key).toMatchObject({ ended: "Signed out", canEnd: true });
  });

  test("a new signing key ends every key", async () => {
    const { admin, cli, controller } = web.keys;
    await done(admin, "POST", "/signing-key");
    for (const key of [admin, cli, controller]) {
      expect(await works(key)).toBe(false);
    }
    for (let i = 0; i < 200 && web.signingKeys.new === 0; i++) {
      await Bun.sleep(10);
    }
    expect(web.signingKeys.new).toBe(1);
  });
});

test("a limit under a wrong name is refused, and not ignored", async () => {
  const { admin } = web.keys;
  const ann = await invite(admin, "Ann", { lists: EVERYTHING });
  const { people } = await overview(admin);
  const id = people.find((person) => person.name === "Ann")?.id;
  const answers = await Promise.all([
    ask(admin, "PATCH", `/people/${id}`, { lists: READING_AND_COMMENTING }),
    ask(admin, "PATCH", `/people/${id}`, {
      rights: { lists: READING_AND_COMMENTING, initiative: ["first"] },
    }),
    ask(ann, "POST", "/keys", { kind: "cli", name: "A", expires: "2027" }),
  ]);
  expect(answers.map((answer) => answer.status)).toEqual([400, 400, 400]);
});

test("no key, no code of a link, and no signing key is saved in the workspace", async () => {
  const { admin, cli, controller } = web.keys;
  const invitation = await done<NewLink>(admin, "POST", "/people", {
    who: { name: "Ann" },
    rights: { lists: EVERYTHING },
  });
  const used = await web.web.signInLinks.make();
  const browser = await open({ link: used });
  const made = await done<NewKey>(browser, "POST", "/keys", {
    kind: "client",
    name: "Script",
  });
  // What they do is saved there, with a name and no key.
  await web.json(
    browser as IssuedKey,
    "POST",
    "/api/initiatives/first/comments",
    {
      phase: "discover",
      target: { kind: "page", id: "goals" },
      body: "Look at this",
      author: "human",
    },
  );
  const signing = Object.values(
    JSON.parse(
      await readFile(join(web.machine.folder, "secrets.json"), "utf8"),
    ) as Record<string, string>,
  );
  expect(signing.length).toBeGreaterThan(0);
  const secrets = [
    ...[admin, cli, controller, browser, made].map((key) => key.token),
    ...[invitation.link, used].map((link) => link.split("#token=")[1] ?? ""),
    ...signing,
  ];
  expect(secrets.every((secret) => secret.length > 20)).toBe(true);
  let files = 0;
  for (const entry of await readdir(web.dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    files++;
    const text = await readFile(join(entry.parentPath, entry.name), "utf8");
    for (const secret of secrets) expect(text).not.toContain(secret);
  }
  expect(files).toBeGreaterThan(3);
});
