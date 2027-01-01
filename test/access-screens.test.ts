/**
 * What a person sees and clicks when they let somebody or something in, and what the web app saves
 * then. Which rights count is in the tests of the web app.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  ACCESS_PAGE,
  ACCESS_PATH,
  type AccessOverview,
} from "../src/infrastructure/protocol/access.ts";
import {
  ACCESS_REQUEST_PATH,
  type Asked,
} from "../src/infrastructure/protocol/keys.ts";
import { READING_AND_COMMENTING } from "../src/model/index.ts";
import { openBrowser, type TestBrowser } from "./support/browser.ts";
import { openAsSam, signInTo } from "./support/signed-in.ts";
import { startWebAppOfSam, webAppWithLogin } from "./support/web-app.ts";
import { newWorkspace, savedFile } from "./support/workspace.ts";

let web: Awaited<ReturnType<typeof webAppWithLogin>>;
const open: TestBrowser[] = [];
beforeEach(async () => {
  web = await webAppWithLogin({ second: "Second" });
});
afterEach(async () => {
  for (const browser of open.splice(0)) await browser.close();
  await web[Symbol.asyncDispose]();
});

const browse = async (path: string, key?: string) => {
  const browser = await openBrowser(web.url, path, key);
  open.push(browser);
  return browser;
};
const asSam = (path: string) => browse(path, web.keys.admin.token);
const invited = (name: string) =>
  web.access.managePeople.invite(
    web.keys.admin.key.id,
    { name },
    { lists: READING_AND_COMMENTING },
  );
const overview = (): Promise<AccessOverview> =>
  web.json(web.keys.admin, "GET", ACCESS_PATH);
const keyNamed = async (name: string) =>
  (await overview()).keys.find((k) => k.name === name);

describe("signing in", () => {
  test("says who you become, and uses the link only after a click", async () => {
    const link = `/#token=${await invited("Kim")}`;
    await (await browse(link)).sees("This signs you in as Kim.");
    await open.pop()?.close();

    const browser = await browse(link);
    await browser.click("Sign in");
    await browser.sees("Waits for you");
    expect(browser.address()).not.toContain("token");
    await open.pop()?.close();
    await (await browse(link)).sees("Use another link");
  });

  test("somebody without a link is told how to get one, and can paste it", async () => {
    const browser = await browse("/");
    await browser.sees("atelier serve --bootstrap-token");
    await browser.fill("Your sign-in link", "http://localhost/first");
    await browser.click("Continue");
    await browser.sees("This is no sign-in link.");
    const code = await invited("Kim");
    await browser.fill("Your sign-in link", `${web.url}#token=${code}`);
    await browser.click("Continue");
    await browser.sees("This signs you in as Kim.");
  });

  test("a link for somebody else says whose key it replaces, and you can stay", async () => {
    const browser = await asSam(`/#token=${await invited("Kim")}`);
    await browser.sees("This browser is signed in as Sam already.");
    await browser.click("Stay signed in as Sam");
    await browser.sees("Waits for you");
    expect((await overview()).people.map((p) => p.name)).not.toContain("Kim");
  });
});

describe("allowing a program", () => {
  const asked = async (kind: "cli" | "controller"): Promise<Asked> =>
    (await web.ask(null, "POST", ACCESS_REQUEST_PATH, { kind })).json();

  test("names who it acts as and where, and takes away what you leave out", async () => {
    const { code, secret } = await asked("cli");
    const browser = await asSam("/allow");
    await browser.fill("Code", "BCDF-GHJK");
    await browser.click("Continue");
    await browser.sees("code");
    expect(await browser.has("Allow")).toBe(false);

    await browser.fill("Code", code);
    await browser.click("Continue");
    await browser.sees("The command line wants to act as Sam");
    await browser.sees(web.dir);
    await browser.sees("It never gets admin rights");
    const { permissions } = await web.json(
      web.keys.admin,
      "POST",
      `${ACCESS_REQUEST_PATH}/look`,
      { code },
    );
    const [left] = permissions;
    await browser.click(left.description);
    await browser.fill("Name of the key", "Laptop");
    await browser.click("Allow");
    await browser.sees("Access allowed");
    // The key is made when the program comes for it.
    await web.ask(null, "POST", `${ACCESS_REQUEST_PATH}/collect`, { secret });
    expect((await keyNamed("Laptop"))?.limits?.lists.block).toEqual([
      left.name,
    ]);
  });

  test("a controller looks different from a command line, and Cancel allows nothing", async () => {
    const { code, secret } = await asked("controller");
    const browser = await asSam("/allow");
    await browser.fill("Code", code);
    await browser.click("Continue");
    await browser.sees("A controller wants to run the built-in agents");
    await browser.click("Cancel");
    await browser.sees("Type only a code that you or your agent asked for");
    const answer = await web.ask(
      null,
      "POST",
      `${ACCESS_REQUEST_PATH}/collect`,
      { secret },
    );
    expect(await answer.json()).toEqual({ key: null });
  });
});

describe("giving a key or a link", () => {
  test("a program starts with reading and commenting, and its key is shown once", async () => {
    const browser = await asSam(ACCESS_PAGE);
    await browser.click("Make a key");
    await browser.click(/^Another program/);
    await browser.fill("Name of the key", "Report");
    await browser.click("In all initiatives, also later ones");
    await browser.click("Second");
    await browser.click("Make the key");
    await browser.sees("Atelier does not show it again");
    const made = await keyNamed("Report");
    expect(made?.kind).toBe("client");
    expect(made?.limits).toEqual({
      lists: READING_AND_COMMENTING,
      initiatives: ["second"],
    });
    await browser.click("Done");
    expect(browser.text()).not.toContain("does not show it again");
  });

  test("an invitation gives what the dialog showed, and nobody is in before it is used", async () => {
    const browser = await asSam(ACCESS_PAGE);
    await browser.click("Invite somebody");
    await browser.fill("Their name", "Lee");
    await browser.click("Make the invitation");
    await browser.click("Copy: Link, which works once");
    const { hash } = new URL(browser.copied());
    expect((await overview()).people.map((p) => p.name)).not.toContain("Lee");
    await open.pop()?.close();

    const ofLee = await browse(`/${hash}`);
    await ofLee.click("Sign in");
    await ofLee.sees("Waits for you");
    const lee = (await overview()).people.find((p) => p.name === "Lee");
    expect(lee?.isAdmin).toBe(false);
    expect(lee?.rights.lists).toEqual(READING_AND_COMMENTING);
  });
});

describe("an extension that waits", () => {
  test("says what it is and where it runs, and then who gets what it adds", async () => {
    const dir = newWorkspace();
    const server = savedFile(dir, "extensions", "notes", "server.ts");
    await server.write(`export const access = {
      permissions: [{ name: "publish", description: "Publish notes" }],
      sets: [],
    };`);
    const events = new InMemoryEventBus();
    const useCases = openAsSam(dir, events);
    await useCases.manageInitiatives.createInitiative({ title: "First" });
    const app = await startWebAppOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
      assetsDir: dir,
    });
    try {
      const { admin } = await signInTo(dir);
      const waiting = async () =>
        (await app.fetch(`${ACCESS_PATH}/new-permissions`)).json();
      const browser = await openBrowser(app.server.url, "/", admin.token);
      open.push(browser);
      await browser.sees('The extension "notes" waits for you');
      await browser.click("Show");
      await browser.sees("can do everything that you can do on this machine");
      await browser.sees("notes is new");
      await browser.sees("Runs on your machine");
      expect(browser.text()).not.toContain("in this browser");
      await browser.click("Allow notes");

      // The page loads again, because the extension can bring code for it.
      await browser.sees("Extensions add permissions that nobody has yet");
      await browser.click("Show");
      await browser.sees("Who gets these permissions?");
      await browser.sees("Publish notes");
      const { permissions } = await waiting();
      const names = permissions[0].gainers.map(
        ({ name }: { readonly name: string }) => name,
      );
      expect(names).toContain("cli");
      await browser.click('The key "cli" of Sam');
      await browser.click("Confirm");
      await browser.gone("Who gets these permissions?");
      const answer = await app.fetch(ACCESS_PATH);
      const { keys } = (await answer.json()) as AccessOverview;
      const cli = keys.find((k) => k.kind === "cli");
      expect(cli?.limits?.lists.block).toEqual(["notes.publish"]);
    } finally {
      await open.pop()?.close();
      await app.close();
    }
  });
});
