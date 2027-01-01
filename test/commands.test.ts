/** The commands and routes have the names that the help, the instructions, and the docs give them. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Glob } from "bun";
import {
  actionsOf,
  allOperationsOf,
  CONTRIBUTOR_COMMANDS,
  CORE_COMMANDS,
  isCoreCommand,
} from "../src/application/extending/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { registerExtensionPlaybooks } from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { loadExtensions, testProgram } from "./support/allowed-extensions.ts";
import { oldNamesIn } from "./support/old-names.ts";
import { openAsSam } from "./support/signed-in.ts";
import { appOfSam, closeWebApps, webAppFor } from "./support/web-app.ts";

const ROOT = join(import.meta.dir, "..");
const PLAYBOOK = "hyperagentic";

const bundle = (id: string, extendsPlaybookId?: string) => `{
  manifest: {
    id: "${id}", name: "${id}", description: "", version: "1.0.0", source: "custom", templates: [],
    ${extendsPlaybookId ? `extendsPlaybookId: "${extendsPlaybookId}",` : ""}
    phases: ${
      extendsPlaybookId
        ? "[]"
        : `[{ id: "draft", label: "Draft", shortLabel: "Draft", order: 1, defaultEnabled: true,
            cover: { goal: "", instructions: "", outcomes: [] }, completionCriteria: [] }]`
    },
  },
  collections: [{
    id: "${id}-notes", label: "Notes", cardinality: "list",
    validate: (data) => data,
    summarize: (data, id) => ({ title: id, searchText: "" }),
  }],
}`;
const operation = (name: string) =>
  `{ name: "${name}", description: "Does ${name}.", input: {}, output: {}, run: async () => ({ checked: [], conflicts: [] }) }`;
const routes = (
  first = "ping",
) => `export const registerRoutes = ({ router, id }) => {
  router.get("/${first}", (c) => c.json({ id }));
};`;

const EXTENSIONS = {
  // The folder of this one differs from its id.
  "some-folder": `export const id = "reviews"; export const operations = [${operation("count-reviews")}]; ${routes()}`,
  plain: `export const operations = [${operation("say-plain")}];`,
  translations: `export const playbookBundle = ${bundle("translations", PLAYBOOK)}; ${routes()}`,
  rfc: `export const playbookBundle = ${bundle("rfc")}; ${routes()}`,
  page: `export const operations = [${operation("never")}];`,
  "two-ids": `export const id = "one"; export const playbookBundle = ${bundle("other")};`,
  "taken-name": `export const operations = [${operation("record")}];`,
  "taken-route": routes("records/x"),
};

async function cli(dir: string, ...args: readonly string[]) {
  await webAppFor(dir);
  const proc = Bun.spawn(
    [
      ...[process.execPath, ...testProgram(...args)],
      ...["--format", "json", "--workspace", dir],
    ],
    { cwd: ROOT, stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

/** One initiative with the embedded Playbook, one with another, and all kinds of extensions. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-commands-"));
  for (const [name, code] of Object.entries(EXTENSIONS)) {
    await mkdir(join(dir, "extensions", name), { recursive: true });
    await Bun.write(join(dir, "extensions", name, "server.js"), code);
  }
  const events = new InMemoryEventBus();
  const useCases = openAsSam(dir, events);
  const extensions = await loadExtensions(dir);
  registerExtensionPlaybooks(useCases.loadPlaybooks, extensions);
  await useCases.manageInitiatives.createInitiative({
    title: "Rfc",
    playbookId: "rfc",
  });
  await useCases.manageInitiatives.createInitiative({ title: "Login" });
  await useCases.savePage.upsertPage({
    slug: "spec",
    phase: "discuss",
    title: "Spec",
    summary: "",
    body: "## A\n\nText",
  });
  const { app, routes } = await appOfSam({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
    extensions,
  });
  return { dir, useCases, app, routes };
}

let ws: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ws = await setup();
});
afterAll(async () => {
  await closeWebApps();
  await rm(ws.dir, { recursive: true, force: true });
});
const run = (...args: readonly string[]) => cli(ws.dir, ...args);

describe("commands in texts", () => {
  const [playbook] = EMBEDDED_PLAYBOOK_BUNDLES;
  const operations = playbook?.operations?.map((o) => o.name) ?? [];
  const ofPlaybook: Readonly<Record<string, readonly string[]>> =
    CONTRIBUTOR_COMMANDS;

  /** What is wrong with a command in a text, or null. A `<list|get>` stands for each of them. */
  function problemOf(words: readonly string[]): string | null {
    const [command = "", ...rest] = words;
    const all = (word = "") => word.replace(/^<|>$/g, "").split("|");
    const isKnown = (
      actions: readonly string[],
      [word]: readonly string[],
    ): boolean =>
      // Without an action, the text is about the command as a whole.
      actions.length === 0 ||
      word === undefined ||
      all(word).every((w) => actions.includes(w));
    if (command === PLAYBOOK) {
      const [first = ""] = rest;
      if (first === "" || first === "<command>" || first === "<operation>") {
        return null;
      }
      if (operations.includes(first)) return null;
      return Object.hasOwn(ofPlaybook, first) &&
        isKnown(ofPlaybook[first] ?? [], rest.slice(1))
        ? null
        : words.join(" ");
    }
    // The command of any Playbook or extension, or of one in the guide.
    if (["<id>", "reviews", "incidents"].includes(command)) return null;
    if (!isCoreCommand(command)) return words.join(" ");
    return isKnown(actionsOf(command), rest) ? null : words.join(" ");
  }

  function problemsIn(text: string): string[] {
    const plain = text.replaceAll("\\`", "`").replaceAll("\\|", "|");
    // After `atelier`, where a command starts: in code, on a line of its own, or after a word.
    const named = [
      ...plain.matchAll(
        /(?:`|^\s*|\b(?:run|with|via|with:|bun run) )atelier ((?:[a-z][a-z-]*|<[a-z|]+>)(?: (?:[a-z][a-z-]*|<[a-z|]+>))*)/gm,
      ),
    ].map((m) => m[1] ?? "");
    // Without `atelier`, such as `page get <slug>`, if the first word has actions.
    const short = [
      ...plain.matchAll(/`([a-z]+) ([a-z-]+|<[a-z|]+>)(?=[ `])[^`\n]*`/g),
    ]
      .filter(([, first = ""]) => actionsOf(first).length > 0)
      .map((m) => `${m[1]} ${m[2]}`);
    return [...named, ...short]
      .map((found) => problemOf(found.split(" ")))
      .filter((p) => p !== null);
  }

  test("finds a command that does not exist", () => {
    expect(problemsIn("Run `atelier get-page spec`.")).toEqual([
      "get-page spec",
    ]);
    expect(problemsIn("Use `page fetch <slug>`.")).toEqual(["page fetch"]);
    expect(problemsIn("`atelier hyperagentic record show x`")).toHaveLength(1);
    expect(problemsIn("`atelier hyperagentic start-grilling`")).toEqual([]);
    expect(problemsIn("\\`atelier signal <renew|release>\\`")).toEqual([]);
  });

  test("each command in the instructions, the docs, and the code exists", async () => {
    const problems: string[] = [];
    let commands = 0;
    for (const pattern of [
      "*.md",
      "references/*.md",
      "docs/**/*.md",
      "src/**/*.{ts,tsx}",
    ]) {
      for await (const file of new Glob(pattern).scan(ROOT)) {
        // Notes of earlier releases name commands that existed then.
        if (
          /^CHANGELOG\.md$|\.test\.ts$|old-names|core-upgrades|\/upgrades\.ts$/.test(
            file,
          )
        ) {
          continue;
        }
        const text = await Bun.file(join(ROOT, file)).text();
        commands += text.match(/atelier [a-z<]/g)?.length ?? 0;
        problems.push(...problemsIn(text).map((p) => `${file}: ${p}`));
      }
    }
    expect(problems).toEqual([]);
    expect(commands).toBeGreaterThan(80);
  });
});

test("the help lists every command with its actions, and each of them exists", async () => {
  const { stdout } = await run("--help");
  const names = Object.entries(CORE_COMMANDS).flatMap(([command, actions]) =>
    actions.length > 0
      ? (actions as readonly string[]).map((a) => `${command} ${a}`)
      : [command],
  );
  for (const name of names)
    expect(stdout).toMatch(new RegExp(`^  ${name}\\b`, "m"));
  expect(oldNamesIn("src/infrastructure/composition/help.ts", stdout)).toEqual(
    [],
  );

  // These two run until somebody stops them.
  const others = names.filter((n) => n !== "serve" && n !== "controller");
  const results = await Promise.all(
    others.map((name) =>
      // Without the option, it ends the login that the other tests need.
      run(...name.split(" "), ...(name === "auth logout" ? ["--help"] : [])),
    ),
  );
  for (const [i, { stderr }] of results.entries()) {
    expect([others[i], stderr]).not.toEqual([
      others[i],
      expect.stringContaining("Unknown command"),
    ]);
  }
}, 30_000);

test("an unknown command points to the help and the instructions", async () => {
  const unknown = [
    ["get-page", "spec"],
    ["record", "list"],
    ["page", "fetch"],
    [PLAYBOOK, "show"],
    [PLAYBOOK, "record", "show"],
  ];
  const results = await Promise.all(unknown.map((args) => run(...args)));
  for (const { code, stdout, stderr } of results) {
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("atelier --help");
    expect(stderr).toContain("atelier --skill");
    // There is no list of what the old ones are called now.
    expect(stderr).not.toContain("page get");
  }
}, 20_000);

describe("the command of a Playbook", () => {
  test("lists everything that it registers", async () => {
    const { stdout } = await run(PLAYBOOK, "--help");
    const own = ws.useCases.loadPlaybooks.registry
      .contributors()
      .find((c) => c.id === PLAYBOOK);
    if (!own) throw new Error("No Playbook");
    expect(allOperationsOf(own)).not.toBeEmpty();
    for (const { name } of allOperationsOf(own)) expect(stdout).toContain(name);
    for (const { id } of own.collections) expect(stdout).toContain(`    ${id}`);
    for (const { id } of own.phases) expect(stdout).toContain(id);
    expect(stdout).toContain("template list");
  });

  test("has its records and operations, and Core does not", async () => {
    const [list, core, shared, found] = await Promise.all([
      run(PLAYBOOK, "record", "list", "decisions"),
      run("operation", "run", "start-grilling", "--json", "{}"),
      run("operation", "list"),
      run("artifact", "get", "page:spec"),
    ]);
    expect(JSON.parse(list.stdout)).toEqual([]);
    expect(core.code).toBe(1);
    expect(core.stderr).toContain("atelier hyperagentic start-grilling");
    expect(shared.stdout).not.toContain("grilling");
    expect(found.code).toBe(0);
  });

  test("refuses an initiative that uses another Playbook, and names that one", async () => {
    const [refused, own] = await Promise.all([
      run(PLAYBOOK, "record", "list", "decisions", "--initiative", "rfc"),
      run("rfc", "record", "list", "rfc-notes", "--initiative", "rfc"),
    ]);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("`atelier rfc`");
    expect(JSON.parse(own.stdout)).toEqual([]);
    const at = (path: string) => ws.app.request(`/api/initiatives/${path}`);
    expect((await at("rfc/playbooks/rfc/ping")).status).toBe(200);
    const route = await at("rfc/playbooks/hyperagentic/records/decisions");
    expect(route.status).toBe(400);
    expect(await route.text()).toContain("atelier rfc");
  });
});

test("a decision gets a readable id from its title", async () => {
  const save = (title: string, ...more: readonly string[]) =>
    run(
      ...[PLAYBOOK, "record", "upsert", "decisions", ...more, "--json"],
      JSON.stringify({ title, verdict: "Yes" }),
    );
  const first = await save("Retry a payment twice!");
  expect(JSON.parse(first.stdout)).toMatchObject({
    id: "retry-a-payment-twice",
  });
  const again = await save("Retry a payment, twice");
  expect(again.code).toBe(1);
  expect(again.stderr).toContain("retry-a-payment-twice");
  expect(again.stderr).toContain("--id");
  expect((await save("Another title", "--id", "other")).code).toBe(0);
  // A new title does not change it.
  const renamed = await save("Never", "--id", "retry-a-payment-twice");
  expect(JSON.parse(renamed.stdout).id).toBe("retry-a-payment-twice");
}, 20_000);

describe("extensions", () => {
  const get = async (path: string) => {
    const res = await ws.app.request(`/api/initiatives/${path}`);
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  test("one without a Playbook has one id for its command, routes, and results", async () => {
    const [help, ran, byFolder] = await Promise.all([
      run("reviews", "--help"),
      run("reviews", "count-reviews", "--json", "{}"),
      run("some-folder", "--help"),
    ]);
    expect(help.stdout).toContain("The extension: reviews");
    expect(JSON.parse(ran.stdout)).toMatchObject({ ok: true });
    expect(byFolder.code).toBe(1);
    expect((await get("login/extensions/reviews/ping")).body).toEqual({
      id: "reviews",
    });
    // It belongs to no Playbook, so it works in every initiative.
    expect((await get("rfc/extensions/reviews/ping")).status).toBe(200);
    expect((await get("login/extensions/some-folder/ping")).status).toBe(404);
  });

  test("one that adds to the embedded Playbook works where that is used", async () => {
    const save = await run(
      ...["translations", "record", "upsert", "translations-notes"],
      ...["--id", "a", "--json", '{"text":"Hallo"}'],
    );
    expect(save.stderr).not.toContain('"translations" was not loaded');
    expect(save.code).toBe(0);
    expect((await get("login/extensions/translations/ping")).status).toBe(200);
    const records = "extensions/translations/records/translations-notes";
    expect((await get(`login/${records}`)).body.records).toHaveLength(1);
    expect((await get(`rfc/${records}`)).status).toBe(400);
  });

  test("one with an id or a name that is taken is not loaded, and says why", async () => {
    const { stderr } = await run("playbook", "list");
    expect(stderr).toContain('"page" was not loaded');
    expect(stderr).toContain("`atelier page` is a command of Atelier");
    expect(stderr).toContain('two ids, "one" and "other"');
    expect(stderr).toContain('operation cannot be called "record"');
    // The others still work, and so does the command of Atelier.
    expect((await run("page", "get", "spec")).code).toBe(0);
    expect((await run("plain", "say-plain", "--json", "{}")).code).toBe(0);
    const taken = await get("login/extensions/taken-route/records/x");
    expect(taken.body.id).toBeUndefined();
  });
});

describe("routes", () => {
  /** What is about all initiatives, or about none. */
  const SHARED = [
    "/api/me",
    "/api/*",
    "/api/docs",
    "/api/initiatives",
    "/api/saved-keys",
    "/api/dev-reload",
    "/api/extensions",
    "/api/extensions/:name/allow",
  ];
  const LOGIN = /^\/api\/(access|access-requests|key|sign-in|sso)(\/|$)/;

  test("each one for the content of an initiative names it", async () => {
    const paths = [...new Set(ws.routes().map((r) => r.path))].filter((p) =>
      p.startsWith("/api"),
    );
    expect(paths.length).toBeGreaterThan(40);
    expect(
      paths.filter(
        (p) =>
          !SHARED.includes(p) &&
          !LOGIN.test(p) &&
          !p.startsWith("/api/initiatives/:initiative"),
      ),
    ).toEqual([]);
    for (const old of ["snapshot", "pages", "records/decisions", "config"]) {
      expect((await ws.app.request(`/api/${old}`)).status).toBe(404);
    }
    const unknown = await ws.app.request("/api/initiatives/nope/outline");
    expect(unknown.status).toBe(404);
  });

  test("what the Playbook registers has routes", async () => {
    const at = (path: string, init?: RequestInit) =>
      ws.app.request(
        `/api/initiatives/login/playbooks/${PLAYBOOK}/${path}`,
        init,
      );
    const [records, operations, templates, phases] = await Promise.all(
      ["records/questions", "operations", "templates", "phases"].map(
        async (path) => (await at(path)).json(),
      ),
    );
    expect(records).toEqual({ collection: "questions", records: [] });
    expect(operations.operations[0]).toHaveProperty("input");
    expect(templates.templates).not.toBeEmpty();
    expect(phases.phases.map((p: { id: string }) => p.id)).toContain("discuss");
    const refused = await at("operations/apply-change-set", {
      method: "POST",
      body: "{}",
    });
    expect(refused.status).toBe(404);
  });
});

test("results have no old names in their fields and fixed values", async () => {
  await ws.useCases.savePage.upsertPage({
    slug: "login",
    phase: "model",
    title: "Login",
    summary: "",
    body: "Text",
    dependsOn: ["page:spec"],
  });
  await ws.useCases.savePage.patchPage("spec", [
    { find: "Text", replace: "More" },
  ]);
  await ws.useCases.sendSignal.send({
    tasks: [{ action: "x", message: "Go" }],
  });

  const outputs = await Promise.all(
    [
      ["outline"],
      ["drift", "--all"],
      ["validate", "--format", "json"],
      ["search", "Login", "--format", "json"],
      ["initiative", "list"],
      ["initiative", "get"],
      ["page", "list"],
      ["page", "get", "login"],
      ["artifact", "get", "page:login"],
      ["iteration", "list"],
      ["impact", "get"],
      ["result", "list", "--format", "json"],
      ["role", "list", "--format", "json"],
      ["role", "tools", "--format", "json"],
      ["agent", "list", "--format", "json"],
      ["playbook", "list"],
      ["operation", "list"],
      ["reconcile", "--id", "page:login"],
      ["listen", "--agent", "t", "--initiative", "login", "--once"],
    ].map(async (args) => [args.join(" "), (await run(...args)).stdout]),
  );
  for (const path of ["", "/outline", "/validation"]) {
    const res = await ws.app.request(`/api/initiatives/login${path}`);
    outputs.push([path, await res.text()]);
  }

  /** Texts of the user, of templates, and of roles are not names. */
  const TEXTS =
    /^(templates|roles|tools|title|label|description|body|message)$/;
  const FIXED = /^(kind|status|state|action|code|type|origin|source)$/;
  const old = new Set<string>();
  const look = (from: string, value: unknown, key = "") => {
    if (Array.isArray(value)) {
      for (const each of value) look(from, each, key);
    } else if (value !== null && typeof value === "object") {
      for (const [name, each] of Object.entries(value)) {
        for (const { old: found } of oldNamesIn("src/model/x.ts", name)) {
          old.add(`${from}: ${name} (${found})`);
        }
        if (!TEXTS.test(name)) look(from, each, name);
      }
    } else if (typeof value === "string" && FIXED.test(key)) {
      for (const { old: found } of oldNamesIn("src/model/x.ts", value)) {
        old.add(`${from}: ${key} is ${value} (${found})`);
      }
    }
  };
  for (const [from = "", text = ""] of outputs) {
    expect([from, text]).not.toEqual([from, ""]);
    look(from, JSON.parse(text));
  }
  expect([...old]).toEqual([]);
}, 30_000);
