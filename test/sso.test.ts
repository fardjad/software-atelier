/** Signing in through an extension, which says who somebody is and what they may do. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { IssuedKey, RoleHere } from "../src/application/access/index.ts";
import type { AccessOverview } from "../src/infrastructure/protocol/access.ts";
import {
  DECIDE_AND_SEND_WORK,
  EVERYTHING,
  externalAgentIdOf,
  READ_AND_COMMENT,
  type SignedInRights,
} from "../src/model/index.ts";
import { NO_ROLES, swap as swapCode } from "./support/access.ts";
import { copyExtension } from "./support/extension.ts";
import { webAppWithLogin } from "./support/web-app.ts";

type Web = Awaited<ReturnType<typeof webAppWithLogin>>;
let web: Web;
const FIRST = "/api/initiatives/first";
const READING: SignedInRights = {
  lists: { allow: [{ set: READ_AND_COMMENT }], block: [] },
};
const WORKING: SignedInRights = {
  lists: {
    allow: [{ set: READ_AND_COMMENT }, { set: DECIDE_AND_SEND_WORK }],
    block: [],
  },
};

const EDITOR = "hyperagentic.editor";
/** What the provider says about each account now. */
let accounts: Readonly<Record<string, SignedInRights>>;
let isDown: boolean;
function setAccounts(
  rights: Readonly<Record<string, SignedInRights>>,
  down = false,
): void {
  accounts = rights;
  isDown = down;
}
let provider: Bun.Server<unknown>;

beforeEach(async () => {
  provider = Bun.serve({
    hostname: "login.acme.example",
    port: 443,
    fetch: ({ url }) => {
      if (isDown) return new Response(null, { status: 503 });
      const rights = accounts[new URL(url).pathname.split("/").at(-1) ?? ""];
      return rights
        ? Response.json(rights)
        : new Response(null, { status: 404 });
    },
  });
  web = await webAppWithLogin({ second: "Second", ssoLastsMs: 0 });
  await copyExtension(web.dir, ["sso-extension", "acme"], ["server.ts"]);
  setAccounts({ ann: READING });
  const { waiting } = await web.json(web.keys.admin, "GET", "/api/extensions");
  await web.json(web.keys.admin, "POST", "/api/extensions/acme/allow", {
    digest: waiting[0].digest,
  });
});
afterEach(async () => {
  await web[Symbol.asyncDispose]();
  await provider.stop(true);
});

const overview = (key: IssuedKey = web.keys.admin): Promise<AccessOverview> =>
  web.json(key, "GET", "/api/access");
const choose = (extension: string | null, key = web.keys.admin) =>
  web.json(key, "PUT", "/api/access/sso", { extension });

/** What a browser does. Returns where it ends, with the code of a link or a problem. */
async function comeBack(
  account: string,
  name: string,
  options: { readonly form?: boolean; readonly cookie?: string } = {},
): Promise<string> {
  const start = await fetch(new URL("/api/sso/start", web.url), {
    redirect: "manual",
  });
  const provider = new URL(start.headers.get("Location") ?? "");
  expect(provider.host).toBe("login.acme.example");
  const callback = new URL(provider.searchParams.get("redirect_uri") ?? "");
  expect(callback.origin).toBe(web.url.origin);
  const cookie =
    options.cookie ?? start.headers.get("Set-Cookie")?.split(";")[0] ?? "";
  const answer = new URLSearchParams({
    account,
    name,
    state: provider.searchParams.get("state") ?? "",
  });
  if (!options.form) callback.search = answer.toString();
  const back = await fetch(callback, {
    redirect: "manual",
    headers: {
      Cookie: cookie,
      ...(options.form ? { Origin: "https://login.acme.example" } : {}),
    },
    ...(options.form ? { method: "POST", body: answer } : {}),
  });
  expect(back.status).toBe(303);
  return new URL(back.headers.get("Location") ?? "").hash;
}

const swap = (hash: string) =>
  web.ask(null, "POST", "/api/sign-in", { code: hash.split("=")[1] });

/** The key behind a token, in the form that the helpers of the tests use. */
async function keyOf(token: string): Promise<IssuedKey> {
  const id = JSON.parse(atob(token.split(".")[1] ?? "")).jti as string;
  const key = (await web.access.registry.read()).keys[id];
  if (!key) throw new Error("There is no such key.");
  return { key, token, publicKey: web.keys.admin.publicKey };
}

/** What the web app uses, with a role that can send work. */
const accessWithRole = (issuer = "https://login.acme.example") =>
  web.machine.open(web.dir, {
    now: () => new Date(),
    ssoLastsMs: 0,
    ssoExtensions: {
      list: () => ["acme-login"],
      find: () => ({
        issuer,
        startSignIn: () => Promise.reject(new Error("Not used")),
        finishSignIn: async () => ({ externalId: "ann", name: "Mallory" }),
        rightsOf: async (externalId) => {
          if (isDown) throw new Error("The provider does not answer.");
          return accounts[externalId];
        },
      }),
      initiatives: async () => new Map(),
    },
    roles: {
      ...NO_ROLES,
      find: async (_initiative, id): Promise<RoleHere> => ({
        id,
        name: "Editor",
        lists: {},
        startsWith: [DECIDE_AND_SEND_WORK],
      }),
    },
  });

/** Through the web app, because only that has the extension. */
const makeKey = async (kind: "cli" | "controller", by: IssuedKey) =>
  keyOf(
    (await web.json(by, "POST", "/api/access/keys", { kind, name: kind }))
      .token,
  );

async function signIn(account: string, name: string): Promise<IssuedKey> {
  const answer = await swap(await comeBack(account, name));
  expect(answer.status).toBe(200);
  const { key: token } = (await answer.json()) as { key: string };
  return keyOf(token);
}
const statusOf = async (key: IssuedKey, path = FIRST) =>
  (await web.ask(key, "GET", path)).status;

test("nobody signs in with an extension before an admin chose it", async () => {
  expect(await (await web.ask(null, "GET", "/api/sso")).json()).toEqual({
    sso: null,
  });
  expect((await overview()).sso).toEqual({
    chosen: null,
    available: [{ id: "acme-login", title: "Acme", isLoaded: true }],
  });
  const start = await fetch(new URL("/api/sso/start", web.url), {
    redirect: "manual",
  });
  expect(start.headers.get("Location")).toBe(
    `${web.url.origin}/#sso-problem=no-answer`,
  );
  const ann = await web.invite("Ann", { lists: EVERYTHING });
  expect(
    (await web.ask(ann, "PUT", "/api/access/sso", { extension: "acme-login" }))
      .status,
  ).toBe(403);
  expect(
    (
      await web.ask(web.keys.admin, "PUT", "/api/access/sso", {
        extension: "other",
      })
    ).ok,
  ).toBe(false);
});

describe("while an extension signs people in", () => {
  beforeEach(() => choose("acme-login"));

  test("it lets a new person in, and refuses another", async () => {
    expect(await (await web.ask(null, "GET", "/api/sso")).json()).toEqual({
      sso: { id: "acme-login", title: "Acme", isLoaded: true },
    });
    const ann = await signIn("ann", "Ann");
    expect(await web.json(ann, "GET", "/api/me")).toMatchObject({
      name: "Ann",
      isAdmin: false,
      permissions: ["read", "comment"],
    });
    const before = Object.keys((await web.access.registry.read()).people);
    expect(await comeBack("bob", "Bob")).toBe("#sso-problem=refused");
    // A stranger leaves nothing behind.
    expect(Object.keys((await web.access.registry.read()).people)).toEqual(
      before,
    );
    // Another sign-in is the same person, also with another name there.
    const again = await signIn("ann", "Ann Smith");
    expect(again.key.person).toBe(ann.key.person);
  });

  test("the provider can send a form, and a browser that did not start is refused", async () => {
    const hash = await comeBack("ann", "Ann", { form: true });
    expect((await swap(hash)).status).toBe(200);
    // It works once.
    expect((await swap(hash)).ok).toBe(false);
    expect(await comeBack("ann", "Ann", { cookie: "acme-state=x" })).toBe(
      "#sso-problem=refused",
    );
    // Only this address takes something from other websites.
    const other = await fetch(new URL("/api/sso", web.url), {
      headers: { Origin: "https://login.acme.example" },
    });
    expect(other.status).toBe(403);
  });

  test("nobody becomes somebody else because of a name", async () => {
    const sam = await signIn("ann", "Sam");
    expect(sam.key.person).not.toBe(web.keys.admin.key.person);
    expect((await web.json(sam, "GET", "/api/me")).name).toBe("Sam 2");
  });

  test("nobody becomes somebody else who has the same id at another provider", async () => {
    const ann = await signIn("ann", "Ann");
    const access = await accessWithRole("https://login.other.example");
    const code = await access.useSso.finish(new Request(web.url));
    const other = await swapCode(access, code);
    expect(other.key.person).not.toBe(ann.key.person);
    // The other provider cannot say anything about Ann.
    expect(await access.authorize.identify(ann.token)).toBeNull();
  });

  test("a CLI key never has admin rights, also of somebody whom it makes an admin", async () => {
    setAccounts({ ann: { ...READING, admin: true } });
    const ann = await signIn("ann", "Ann");
    expect((await web.json(ann, "GET", "/api/me")).isAdmin).toBe(true);
    const cli = await makeKey("cli", ann);
    expect(
      (await web.ask(cli, "PUT", "/api/access/sso", { extension: null }))
        .status,
    ).toBe(403);
    // The lists of the extension limit it, and not her browser.
    expect((await web.ask(cli, "POST", `${FIRST}/pages`, {})).status).toBe(403);
    expect((await web.ask(cli, "GET", FIRST)).status).toBe(200);
  });

  test("a link works only for an admin who is named here", async () => {
    const { access, keys } = web;
    await expect(
      access.managePeople.invite(keys.admin.key.id, { name: "Bob" }),
    ).rejects.toThrow("An extension signs people in here");
    expect(
      (
        await web.ask(keys.admin, "POST", "/api/access/people", {
          who: { name: "Bob" },
          rights: READING,
        })
      ).ok,
    ).toBe(false);
    const own = await web.json(keys.admin, "POST", "/api/access/links", {});
    expect((await swap(own.link)).status).toBe(200);
  });

  test("somebody who signs in only sees the initiatives that it names", async () => {
    setAccounts({ ann: { ...WORKING, initiatives: ["second", "gone"] } });
    const ann = await signIn("ann", "Ann");
    expect(await statusOf(ann, "/api/initiatives/second")).toBe(200);
    expect(await statusOf(ann)).toBe(404);
    const { initiatives } = await web.json(ann, "GET", "/api/initiatives");
    expect(initiatives.map((i: { id: string }) => i.id)).toEqual(["second"]);
    // The CLI of the same person, which does not see the others either.
    const cli = await makeKey("cli", ann);
    expect(await statusOf(cli, "/api/initiatives/second")).toBe(200);
    expect(await statusOf(cli)).toBe(404);
  });

  test("what an admin turned off here stays off", async () => {
    setAccounts({ ann: WORKING });
    const ann = await signIn("ann", "Ann");
    const permissions = async () =>
      (await web.json(ann, "GET", "/api/me")).permissions;
    expect(await permissions()).toContain("send-work");
    const { person } = ann.key;
    await web.json(
      web.keys.admin,
      "PUT",
      `/api/access/people/${person}/block`,
      {
        block: ["send-work"],
      },
    );
    expect(await permissions()).not.toContain("send-work");
    await signIn("ann", "Ann");
    expect(await permissions()).not.toContain("send-work");
    const entry = (await overview()).people.find(({ id }) => id === person);
    expect(entry?.sso).toEqual({ block: ["send-work"], access: "works" });
    // Nobody gives them more here.
    expect(
      (
        await web.ask(web.keys.admin, "PATCH", `/api/access/people/${person}`, {
          rights: { lists: EVERYTHING },
        })
      ).ok,
    ).toBe(false);
  });

  test("its keys end when it says so, and it can take access away", async () => {
    const soon = new Date(Date.now() + 60_000).toISOString();
    setAccounts({ ann: { ...WORKING, keysEndAt: soon } });
    const ann = await signIn("ann", "Ann");
    expect(ann.key.expiresAt).toBe(soon);
    const cli = await makeKey("cli", ann);
    expect(cli.key.expiresAt).toBe(soon);
    setAccounts({
      ann: { ...WORKING, keysEndAt: new Date(Date.now() - 1).toISOString() },
    });
    expect(await statusOf(ann)).toBe(401);
    setAccounts({ ann: WORKING });
    expect(await statusOf(ann)).toBe(200);
    setAccounts({});
    expect(await statusOf(ann)).toBe(401);
    expect(await statusOf(cli)).toBe(401);
  });

  test("without an answer nobody gets in but the admins who are named here", async () => {
    const ann = await signIn("ann", "Ann");
    setAccounts({ ann: READING }, true);
    const answer = await web.ask(ann, "GET", FIRST);
    // The browser keeps its key, because it can work again.
    expect(answer.status).toBe(503);
    expect((await answer.json()).error).toContain("Try again in a moment");
    expect(await comeBack("ann", "Ann")).toBe("#sso-problem=no-answer");
    expect(await statusOf(web.keys.admin)).toBe(200);
    expect(await statusOf(web.keys.cli)).toBe(200);
    const entry = (await overview()).people.find((p) => p.name === "Ann");
    expect(entry?.sso?.access).toBe("no-answer");
    setAccounts({ ann: READING });
    expect(await statusOf(ann)).toBe(200);
  });

  test("a wrong answer gives nothing", async () => {
    const ann = await signIn("ann", "Ann");
    for (const wrong of [
      {},
      { lists: { allow: "all", block: [] } },
      { lists: { allow: "everything" } },
      { ...WORKING, admin: "yes" },
      { ...WORKING, initiatives: "second" },
    ]) {
      setAccounts({ ann: wrong as SignedInRights });
      expect([wrong, await statusOf(ann)]).toEqual([wrong, 503]);
    }
  });

  test("work of somebody goes on by itself after a time without an answer, and a no lets it wait", async () => {
    const { cli } = web.keys;
    setAccounts({ ann: WORKING });
    const ann = await signIn("ann", "Ann");
    const send = async (body: string) => {
      await web.json(ann, "POST", `${FIRST}/comments`, {
        phase: "discuss",
        target: { kind: "phase", id: "discuss" },
        body,
        agent: externalAgentIdOf("owl", web.keys.admin.key.person),
      });
      await web.json(ann, "POST", `${FIRST}/comments/send`, {});
    };
    const listen = () => web.listen(cli, { shared: true });
    const waits = async () =>
      (await web.json(web.keys.admin, "GET", FIRST)).signals
        .flatMap((s: { tasks: object[] }) => s.tasks)
        .filter((t: object) => "waitsForSenderSince" in t).length;

    await send("One");
    setAccounts({ ann: WORKING }, true);
    expect(await listen()).toBeNull();
    expect(await waits()).toBe(0);
    setAccounts({ ann: WORKING });
    const work = await listen();
    expect(JSON.stringify(work)).toContain("One");

    await send("Two");
    setAccounts({ ann: READING });
    expect(await listen()).toBeNull();
    expect(await waits()).toBe(1);
    // Somebody has to send it again then.
    setAccounts({ ann: WORKING });
    expect(await listen()).toBeNull();
  });

  test("whoever it no longer makes an admin loses what only an admin has", async () => {
    setAccounts({ ann: { ...WORKING, admin: true } });
    const ann = await signIn("ann", "Ann");
    const controller = await makeKey("controller", ann);
    expect(await statusOf(controller, "/api/saved-keys")).toBe(200);
    const link = await web.json(ann, "POST", "/api/access/links", {
      person: web.keys.admin.key.person,
    });
    const { speakForRoles, checkActors } = await accessWithRole();
    const localName =
      (await web.useCases.manageInitiatives.findInitiative("first"))
        ?.localName ?? "";
    const roleToken = () =>
      speakForRoles.issueToken(controller.key.id, localName, EDITOR);
    const roleMaySend = () =>
      checkActors.stillMay(
        {
          actorId: `role:${EDITOR}`,
          name: "Editor",
          kind: "agent",
          role: EDITOR,
          keyId: controller.key.id,
        },
        "send-work",
        localName,
      );
    const { token } = await roleToken();
    const asRole = () =>
      fetch(new URL(FIRST, web.url), {
        headers: { Authorization: `Bearer ${token}` },
      });
    expect((await asRole()).status).toBe(200);
    expect(await roleMaySend()).toBe(true);
    setAccounts({}, true);
    expect(await roleMaySend()).toBe("no-answer");

    setAccounts({ ann: WORKING });
    expect(await roleMaySend()).toBe(false);
    await expect(roleToken()).rejects.toThrow("Only the controller");
    expect((await asRole()).status).toBe(401);
    expect(await statusOf(controller, "/api/saved-keys")).toBe(401);
    expect((await swap(link.link)).ok).toBe(false);
    expect(await statusOf(ann)).toBe(200);
  });
});

describe("turning it on and off", () => {
  test("ends the keys of everybody who is no admin here, and their work waits", async () => {
    const ann = await web.invite("Ann", { lists: EVERYTHING });
    const cli = await makeKey("cli", ann);
    const invitation = await web.json(
      web.keys.admin,
      "POST",
      "/api/access/people",
      { who: { name: "Bob" }, rights: READING },
    );
    await web.json(ann, "POST", `${FIRST}/comments`, {
      phase: "discuss",
      target: { kind: "phase", id: "discuss" },
      body: "Hello",
    });
    await web.json(ann, "POST", `${FIRST}/comments/send`, {});
    await choose("acme-login");
    expect([await statusOf(ann), await statusOf(cli)]).toEqual([401, 401]);
    expect(await statusOf(web.keys.admin)).toBe(200);
    expect(await statusOf(web.keys.cli)).toBe(200);
    expect((await swap(invitation.link)).ok).toBe(false);
    expect(await web.listen(web.keys.cli)).toBeNull();
    const entry = (await overview()).people.find((p) => p.name === "Ann");
    expect(entry?.isShutOut).toBe(true);
    // She signs in as a new person.
    const next = await signIn("ann", "Ann");
    expect(next.key.person).not.toBe(ann.key.person);
    expect((await web.json(next, "GET", "/api/me")).name).toBe("Ann 2");

    await choose(null);
    expect(await statusOf(next)).toBe(401);
    expect(await statusOf(web.keys.admin)).toBe(200);
    // The old keys stay ended, and she can be invited again.
    expect(await statusOf(ann)).toBe(401);
    expect((await overview()).people.map((p) => p.name).sort()).toEqual([
      "Ann",
      "Sam",
    ]);
  });

  test("an admin who is named here keeps everything, also one who came through it", async () => {
    await choose("acme-login");
    const ann = await signIn("ann", "Ann");
    await web.json(
      web.keys.admin,
      "PUT",
      `/api/access/people/${ann.key.person}/admin`,
    );
    setAccounts({});
    expect((await web.json(ann, "GET", "/api/me")).isAdmin).toBe(true);
    await choose(null, ann);
    expect(await statusOf(ann)).toBe(200);
    // Without admin rights, the extension decides again.
    await choose("acme-login");
    await web.json(
      web.keys.admin,
      "DELETE",
      `/api/access/people/${ann.key.person}/admin`,
      { rights: { lists: EVERYTHING } },
    );
    expect(await statusOf(ann)).toBe(401);
  });

  test("an extension whose code is gone leaves only the admins who are named here", async () => {
    await choose("acme-login");
    const ann = await signIn("ann", "Ann");
    const other = await web.machine.open(web.dir);
    // This program has no extensions.
    await expect(other.authorize.identify(ann.token)).rejects.toThrow(
      "does not say",
    );
    expect(await other.authorize.identify(web.keys.admin.token)).not.toBeNull();
  });
});
