/** The documentation has no broken links, its examples work, and its glossary is the one of the workspace. */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { $, Glob } from "bun";
import { glossaryPage, type Term } from "./testing/glossary-page.ts";

const ROOT = join(import.meta.dir, "..");
const GLOSSARY = join(ROOT, "docs/user/reference/glossary.md");

test("the glossary page matches the glossary of the workspace", async () => {
  const terms: Term[] = [];
  const records = new Glob(
    ".atelier/initiatives/software-atelier/records/glossary/*.json",
  );
  for await (const file of records.scan({ cwd: ROOT, dot: true })) {
    terms.push((await Bun.file(join(ROOT, file)).json()).data);
  }
  expect(terms).not.toBeEmpty();
  const page = glossaryPage(terms);
  if (process.env.WRITE_GLOSSARY) await Bun.write(GLOSSARY, page);
  // If this fails, run `WRITE_GLOSSARY=1 bun test src/docs.test.ts`.
  expect(await Bun.file(GLOSSARY).text()).toBe(page);
});

/** What the address of a heading ends with, as on GitHub. */
const anchorOf = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

const withoutCode = (text: string) =>
  text.replace(/^( *)```[\s\S]*?^\1```/gm, "");

test("every link between the pages of the documentation works", async () => {
  const broken: string[] = [];
  let links = 0;
  for (const pattern of ["*.md", "docs/**/*.md", "references/*.md"]) {
    for await (const file of new Glob(pattern).scan(ROOT)) {
      if (file.startsWith("THIRD_PARTY")) continue;
      const from = join(ROOT, file);
      const text = withoutCode(await Bun.file(from).text());
      for (const [, target = ""] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^[a-z]+:/.test(target)) continue;
        links++;
        const [path = "", anchor] = target.split("#");
        const to = path === "" ? from : join(dirname(from), path);
        const anchors = async () =>
          [
            ...withoutCode(await Bun.file(to).text()).matchAll(/^#+ (.+)$/gm),
          ].map(([, heading = ""]) => anchorOf(heading));
        if (
          !existsSync(to) ||
          (anchor !== undefined && !(await anchors()).includes(anchor))
        ) {
          broken.push(`${relative(ROOT, from)}: ${target}`);
        }
      }
    }
  }
  expect(broken).toEqual([]);
  expect(links).toBeGreaterThan(20);
});

test("the Playbook with records in the extension guide works", async () => {
  const guide = await Bun.file(
    join(ROOT, "docs/user/how-to/extend-atelier.md"),
  ).text();
  const section = guide.split("## A Playbook with records")[1] ?? "";
  const example = (language: string) =>
    section.split(`\`\`\`${language}\n`)[1]?.split("```")[0] ?? "";
  const dir = await mkdtemp(join(tmpdir(), "atelier-guide-"));
  try {
    await Bun.write(join(dir, "extensions/any/server.ts"), example("ts"));
    const run = (command: string) =>
      $`${{ raw: command.replace(/^atelier/, `${process.execPath} src/bin.ts`) }}`
        .cwd(ROOT)
        .env({ ...process.env, ATELIER_WORKSPACE: dir })
        .quiet()
        .nothrow();
    const commands = example("bash").trim().split("\n");
    expect(commands).toHaveLength(3);
    for (const command of commands) {
      const { exitCode, stdout } = await run(command);
      expect([command, exitCode]).toEqual([command, 0]);
      if (command.includes(" get ")) {
        expect(JSON.parse(stdout.toString()).data).toEqual({
          title: "Add an alert",
          owner: "Sam",
        });
      }
    }
    const { exitCode, stderr } = await run(
      'atelier incidents record upsert actions --json \'{"title": "X"}\'',
    );
    expect(exitCode).toBe(1);
    expect(stderr.toString()).toContain(
      "An action needs a title and an owner.",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);
