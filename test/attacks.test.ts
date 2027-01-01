/** What people with some rights tried in the security review, and must not reach. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { IssuedKey } from "../src/application/access/index.ts";
import type {
  AccessOverview,
  NewLink,
} from "../src/infrastructure/protocol/access.ts";
import { ME_PATH } from "../src/infrastructure/protocol/sign-in.ts";
import {
  EVERYTHING,
  type Limits,
  READING_AND_COMMENTING,
} from "../src/model/index.ts";
import { swap } from "./support/access.ts";
import { webAppWithLogin } from "./support/web-app.ts";

let web: Awaited<ReturnType<typeof webAppWithLogin>>;
beforeEach(async () => {
  web = await webAppWithLogin({ second: "Second", onDisk: true });
});
afterEach(() => web[Symbol.asyncDispose]());

const READING: Limits = { lists: READING_AND_COMMENTING };
const works = async (key: IssuedKey) =>
  (await web.ask(key, "GET", ME_PATH)).status === 200;
const makeLink = async (by: IssuedKey, wanted: object = {}) => {
  const { link }: NewLink = await web.json(
    by,
    "POST",
    "/api/access/links",
    wanted,
  );
  return link.split("#token=")[1] ?? "";
};
const nameOf = async (id: string) =>
  (await web.useCases.manageInitiatives.findInitiative(id))?.localName ?? "";

describe("the slug of a page", () => {
  const page = (slug: string) => ({
    slug,
    phase: "discuss",
    title: "Notes",
    body: "By Kim",
  });
  /** May write in the first initiative only. */
  const kim = async () =>
    web.invite("Kim", {
      lists: {
        allow: [{ permission: "read" }, { permission: "write" }],
        block: [],
      },
      initiatives: [await nameOf("first")],
    });
  const allFiles = async () =>
    (await readdir(dirname(web.dir), { recursive: true }))
      .filter((name) => name.endsWith(".md"))
      .sort();

  test("does not lead to another folder", async () => {
    const writer = await kim();
    await web.json(
      web.keys.admin,
      "POST",
      "/api/initiatives/second/pages",
      page("secret"),
    );
    await Bun.write(join(dirname(web.dir), "AGENTS.md"), "Of the project");
    const before = await allFiles();
    expect(before.length).toBeGreaterThan(2);
    for (const slug of [
      "../../second/pages/secret",
      "../../../../AGENTS",
      "..\\..\\second\\pages\\secret",
      "/tmp/notes",
      ".hidden",
      "..",
    ]) {
      const path = "/api/initiatives/first/pages";
      const saved = await web.ask(writer, "POST", path, page(slug));
      expect([slug, saved.ok]).toEqual([slug, false]);
      const deleted = await web.ask(
        writer,
        "DELETE",
        `${path}/${encodeURIComponent(slug)}`,
      );
      expect([slug, deleted.ok]).toEqual([slug, false]);
    }
    expect(await allFiles()).toEqual(before);
    expect(await readFile(join(dirname(web.dir), "AGENTS.md"), "utf8")).toBe(
      "Of the project",
    );
  });

  test("names a page that is there, or nothing is deleted", async () => {
    const { error } = await web.command(web.keys.cli, [
      "page",
      "delete",
      "nowhere",
    ]);
    expect(error).toContain("nowhere");
  });
});

describe("somebody whose access ended", () => {
  const people = () => web.access.managePeople;
  const admin = () => web.keys.admin.key.id;

  test.each(["name", "person"] as const)(
    "does not come back with an earlier invitation by %s",
    async (by) => {
      const known = await web.invite("Kim", READING);
      await people().remove(admin(), known.key.person);
      const who =
        by === "name" ? { name: "Lee" } : { person: known.key.person };
      const first = await people().invite(admin(), who, READING);
      const second = await people().invite(admin(), who, READING);
      await expect(swap(web.access, first)).rejects.toThrow("link");
      const signedIn = await swap(web.access, second);
      await people().remove(admin(), signedIn.key.person);
      await expect(swap(web.access, second)).rejects.toThrow("link");
    },
  );

  test("does not use a link from before once they have access again", async () => {
    const kim = await web.invite("Kim", READING);
    const code = await makeLink(web.keys.admin, { person: kim.key.person });
    await people().remove(admin(), kim.key.person);
    await swap(
      web.access,
      await people().invite(admin(), { person: kim.key.person }, READING),
    );
    await expect(swap(web.access, code)).rejects.toThrow("link");
  });
});

test("a browser that is signed in for a short time makes no key that works longer", async () => {
  const soon = new Date(Date.now() + 60 * 60_000).toISOString();
  const short = await swap(
    web.access,
    await makeLink(web.keys.admin, { keyExpiresAt: soon }),
  );
  expect(short.key.expiresAt).toBe(soon);
  const other = await swap(web.access, await makeLink(short));
  const cli = await web.make("cli", undefined, short);
  const { requestAccess } = web.access;
  const { code, secret } = await requestAccess.ask("cli");
  await requestAccess.allow(short.key.id, code, { name: "Agents" });
  const asked = await requestAccess.collect(secret);
  expect([other, cli, asked].map((issued) => issued?.key.expiresAt)).toEqual([
    soon,
    soon,
    soon,
  ]);

  // One that lasts as long as any other makes others of the same kind, also through a link.
  const usual = await swap(web.access, await makeLink(web.keys.admin));
  const ofUsual = await web.make("cli", undefined, usual);
  expect(ofUsual.key.expiresAt >= usual.key.expiresAt).toBe(true);
});

test("you see a link that an admin made in your name, and can end it", async () => {
  const kim = await web.invite("Kim", READING);
  const links = async (): Promise<AccessOverview["links"]> =>
    (await web.json(kim, "GET", "/api/access")).links;
  const wanted = { person: kim.key.person };
  const code = await makeLink(web.keys.admin, wanted);
  const [link] = await links();
  expect(link).toMatchObject({ person: "Kim", madeBy: "Sam" });
  await web.json(kim, "DELETE", `/api/access/links/${link?.id}`);
  await expect(swap(web.access, code)).rejects.toThrow("link");

  // Somebody who ends all keys wants nobody else to get one.
  const next = await makeLink(web.keys.admin, wanted);
  await web.access.manageKeys.endAll(kim.key.id, { exceptThis: true });
  await expect(swap(web.access, next)).rejects.toThrow("link");
  expect(await works(kim)).toBe(true);
});

test("an error does not name an initiative that somebody cannot see", async () => {
  const signal = await web.json(
    web.keys.admin,
    "POST",
    "/api/initiatives/second/signals",
    { tasks: [{ action: "comment", phase: "discuss", message: "Secret" }] },
  );
  const kim = await web.invite("Kim", {
    lists: EVERYTHING,
    initiatives: [await nameOf("first")],
  });
  const answer = await web.ask(
    kim,
    "POST",
    `/api/initiatives/first/signals/${signal.id}/release`,
    {},
  );
  expect(answer.ok).toBe(false);
  const text = await answer.text();
  expect(text).toContain("does not belong to this initiative");
  expect(text).not.toContain("second");
});
