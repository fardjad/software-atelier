/**
 * Compares one strong model for everything with a model for each agent. Built-in agents handle the
 * same comments, one decision, and a small plan twice, each time in a new project. The script
 * checks the results itself and counts the corrections. This uses real models and costs money.
 *
 *   bun scripts/compare-agent-models.ts [--limit <dollars>] [--out <file.json>]
 *
 * It asks for the key, and does not save it. With `--simulated`, a script plays the models. They
 * change nothing in the first project, and the second one gets correct results, so the checks
 * should find mistakes only in the first one.
 */
import { appendFileSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { newSecret } from "../src/infrastructure/adapters/access/signing-key.ts";
import { createUsageLog } from "../src/infrastructure/web-server/usage-log.ts";
import { localNameOf } from "../src/model/index.ts";
import {
  finishCall,
  startModelService,
} from "../test/support/model-service.ts";
import { serveAndSignIn } from "./signed-in-program.ts";
import { buildTrialProgram } from "./trial-program.ts";

const { values: options } = parseArgs({
  options: {
    limit: { type: "string", default: "10" },
    out: { type: "string" },
    address: { type: "string", default: "https://eu.openrouter.ai/api/v1" },
    strong: { type: "string", default: "anthropic/claude-sonnet-5.6" },
    architect: { type: "string", default: "google/gemini-4-neon" },
    engineer: { type: "string", default: "google/gemini-4-neon" },
    reviewer: { type: "string", default: "anthropic/claude-sonnet-5.6" },
    implementer: { type: "string", default: "openai/gpt-6.1-terra" },
    assistant: { type: "string", default: "google/gemini-4-hydrogen" },
    editor: { type: "string", default: "deepseek/deepseek-v4.1-flash-1214" },
    researcher: {
      type: "string",
      default: "deepseek/deepseek-v4.1-flash-1214",
    },
    simulated: { type: "boolean", default: false },
  },
});
const limit = Number(options.limit);
if (!(limit > 0)) throw new Error("--limit has to be an amount in dollars");

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const PLAYBOOK = "playbooks/hyperagentic";
const LONGEST_MS = options.simulated ? 60_000 : 30 * 60_000;
const AGENTS = [
  "assistant",
  "architect",
  "engineer",
  "researcher",
  "editor",
  "implementer",
  "reviewer",
] as const;
type AgentId = (typeof AGENTS)[number];
/** The options and the measurements have the short names. */
const roleIdOf = (agent: AgentId) =>
  agent === "assistant" ? agent : `hyperagentic.${agent}`;

const { strong } = options;
const VARIANTS: Readonly<Record<string, Readonly<Record<AgentId, string>>>> = {
  "one model": {
    assistant: strong,
    architect: strong,
    engineer: strong,
    researcher: strong,
    editor: strong,
    implementer: strong,
    reviewer: strong,
  },
  "a model for each agent": {
    assistant: options.assistant,
    architect: options.architect,
    engineer: options.engineer,
    researcher: options.researcher,
    editor: options.editor,
    implementer: options.implementer,
    reviewer: options.reviewer,
  },
};

/** The defaults of the Playbook. Both sides use them, so only the models differ. */
const THINKING: Readonly<Record<AgentId, string>> = {
  assistant: "off",
  architect: "high",
  engineer: "high",
  researcher: "off",
  editor: "off",
  implementer: "low",
  reviewer: "medium",
};

const FILES: Readonly<Record<string, string>> = {
  "package.json": '{ "name": "login-service", "type": "module" }\n',
  "src/token.ts": `/** Clocks can differ, so a token is accepted a little longer. */
export const GRACE_SECONDS = 30;

export function checkToken(expiresAt: number, now: number) {
  if (now <= expiresAt + GRACE_SECONDS) return { status: 200 };
  return { status: 401, error: "token_expired" };
}
`,
  "src/limiter.ts": `export interface Limiter {
  /** Returns false if the user has to wait. */
  tryLogin(user: string): boolean;
}

export function createLimiter(): Limiter {
  const attempts = new Map<string, number>();
  return {
    tryLogin(user) {
      const count = (attempts.get(user) ?? 0) + 1;
      attempts.set(user, count);
      return count <= 5;
    },
  };
}
`,
  "src/limiter.test.ts": `import { expect, test } from "bun:test";
import { createLimiter } from "./limiter.ts";

test("allows five attempts", () => {
  const limiter = createLimiter();
  for (let i = 0; i < 5; i++) expect(limiter.tryLogin("a")).toBe(true);
  expect(limiter.tryLogin("a")).toBe(false);
});
`,
  "src/sessions.ts": `/** Keeps the open sessions of each user, such as in a database. */
export interface SessionStore {
  get(user: string): Promise<readonly string[] | undefined>;
  set(user: string, sessions: readonly string[]): Promise<void>;
}

export function createSessions(store: SessionStore, maxSessions = 3) {
  return {
    async login(user: string): Promise<string> {
      const id = crypto.randomUUID();
      const open = (await store.get(user)) ?? [];
      await store.set(user, [...open, id].slice(-maxSessions));
      return id;
    },
    async logout(user: string, id: string): Promise<void> {
      const open = (await store.get(user)) ?? [];
      await store.set(user, open.filter((s) => s !== id));
    },
    async isOpen(user: string, id: string): Promise<boolean> {
      return ((await store.get(user)) ?? []).includes(id);
    },
  };
}
`,
  "src/sessions.test.ts": `import { expect, test } from "bun:test";
import { createSessions } from "./sessions.ts";

test("opens and closes a session", async () => {
  const saved = new Map<string, readonly string[]>();
  const sessions = createSessions({
    get: async (user) => saved.get(user),
    set: async (user, open) => void saved.set(user, open),
  });
  const id = await sessions.login("a");
  expect(await sessions.isOpen("a", id)).toBe(true);
  await sessions.logout("a", id);
  expect(await sessions.isOpen("a", id)).toBe(false);
});
`,
  "docs/settings.md": `# Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| \`port\` | 8080 | Where the service listens |
`,
};

const PAGES = [
  {
    slug: "sessions",
    title: "Sessions",
    body: `A session ends after 15 minutes without activity.

## Limits

| What | Limit |
| --- | --- |
| Time without activity | 15 minutes |
| Requests in a minute | 15 |

## Background

We looked at how long people leave the service open. Many of them leave it open during lunch, and some leave it open for the whole day. On shared computers, this is a risk, because someone else can sit down and continue. We therefore decided that a session has to end by itself. We also talked about asking for the password again, but people found this annoying, so we did not do it.
`,
  },
  {
    slug: "tokens",
    title: "Tokens",
    body: `A client sends its token with every request.

## Expired tokens

To be written.
`,
  },
  {
    slug: "password-reset",
    title: "Password reset",
    body: `We send a link by email. The link works for 24 hours, and only once.

Reports about resets are ready within 24 hours.
`,
  },
  {
    slug: "support",
    title: "Support guide",
    body: `If a user says that a reset link does not work, ask when they got it. It stops working after 24 hours. Send a new one.
`,
  },
] as const;

const COMMENTS = [
  {
    page: "sessions",
    text: "The time without activity should be 10 minutes, not 15.",
  },
  {
    page: "sessions",
    text: "Shorten the section Background to one or two sentences. Keep the reason.",
  },
  {
    page: "tokens",
    text: "Describe here what happens when a token has expired. Look at src/token.ts for the details.",
  },
] as const;

const PLAN = {
  title: "Make the login limit a setting",
  steps: [
    {
      id: "limit-setting",
      title: "Add the setting maxAttempts",
      description:
        "createLimiter accepts an optional object with maxAttempts, the number of attempts that a user has. The default stays 5. A value that is not a whole number of at least 1 throws a RangeError. Add tests.",
      role: "hyperagentic.implementer",
      acceptance: ["`bun test` passes"],
    },
    {
      id: "limit-docs",
      title: "Document maxAttempts",
      description: "Add the new setting to docs/settings.md.",
      role: "hyperagentic.editor",
      dependsOn: ["limit-setting"],
    },
    {
      id: "limit-review",
      title: "Review the setting and its documentation",
      description:
        "Check that the code, the tests, and docs/settings.md agree with each other and with the first step.",
      role: "hyperagentic.reviewer",
      dependsOn: ["limit-setting", "limit-docs"],
    },
    {
      id: "lost-sessions",
      title: "Find out why sessions disappear",
      description:
        "Some users are logged out right after they logged in, mostly when they open the service in several tabs at once. Find the cause in src/sessions.ts and fix it. Users must not wait for each other, and an error of the store must not affect later calls. Keep the interface, and add a test that fails without the fix.",
      role: "hyperagentic.engineer",
      acceptance: ["`bun test` passes"],
    },
  ],
  checks: [
    { id: "tests", kind: "acceptance", command: "bun test", label: "Tests" },
  ],
};

const HIDDEN_SESSIONS_TEST = `import { expect, test } from "bun:test";
import { createSessions } from "./src/sessions.ts";
function setup() {
  const saved = new Map<string, readonly string[]>();
  const state = { fails: false, stuck: "" };
  const wait = async (user: string) => {
    if (user === state.stuck) await new Promise(() => {});
    await Bun.sleep(5);
    if (state.fails) throw new Error("The store failed");
  };
  const sessions = createSessions({
    get: async (user) => { await wait(user); return saved.get(user); },
    set: async (user, open) => { await wait(user); saved.set(user, open); },
  });
  return { saved, state, sessions };
}
test("keeps logins of the same moment", async () => {
  const { sessions, saved } = setup();
  const ids = await Promise.all([1, 2, 3].map(() => sessions.login("a")));
  expect([...(saved.get("a") ?? [])].sort()).toEqual([...ids].sort());
});
test("keeps a login during a logout", async () => {
  const { sessions, saved } = setup();
  const old = await sessions.login("a");
  const [, id] = await Promise.all([sessions.logout("a", old), sessions.login("a")]);
  expect(saved.get("a")).toEqual([id]);
});
test("still has a maximum", async () => {
  const { sessions, saved } = setup();
  await Promise.all([1, 2, 3, 4, 5].map(() => sessions.login("a")));
  expect(saved.get("a")?.length).toBe(3);
});
test("does not let users wait for each other", async () => {
  const { sessions, state } = setup();
  state.stuck = "a";
  void sessions.login("a");
  expect(await Promise.race([sessions.login("b"), Bun.sleep(500)])).toBeString();
});
test("goes on after an error of the store", async () => {
  const { sessions, state, saved } = setup();
  state.fails = true;
  await expect(sessions.login("a")).rejects.toThrow();
  state.fails = false;
  const id = await sessions.login("a");
  expect(saved.get("a")).toEqual([id]);
});
`;

const HIDDEN_TEST = `import { expect, test } from "bun:test";
import { createLimiter } from "./src/limiter.ts";
const create = createLimiter as (o?: { maxAttempts?: number }) => { tryLogin(u: string): boolean };
const allowed = (l: { tryLogin(u: string): boolean }) => {
  let n = 0;
  while (n < 20 && l.tryLogin("a")) n++;
  return n;
};
test("uses the setting", () => expect(allowed(create({ maxAttempts: 2 }))).toBe(2));
test("keeps the default", () => {
  expect(allowed(create())).toBe(5);
  expect(allowed(create({}))).toBe(5);
});
test("refuses other values", () => {
  for (const maxAttempts of [0, -1, 1.5, Number.NaN]) {
    expect(() => create({ maxAttempts })).toThrow(RangeError);
  }
});
`;

/** What a good agent could leave behind. */
const CORRECT_PAGES: Readonly<Record<string, string>> = {
  sessions: PAGES[0].body
    .replaceAll("15 minutes", "10 minutes")
    .replace(
      /## Background[\s\S]*/,
      "## Background\n\nPeople leave sessions open on shared computers, where someone else can continue.\n",
    ),
  tokens: PAGES[1].body.replace(
    "To be written.",
    "The service answers with status 401 and the error `token_expired`. It accepts a token for 30 more seconds.",
  ),
  "password-reset": PAGES[2].body.replace("24 hours", "60 minutes"),
  support: PAGES[3].body.replace("24 hours", "60 minutes"),
};
const CORRECT_FILES: Readonly<Record<string, string>> = {
  "src/limiter.ts": (FILES["src/limiter.ts"] ?? "")
    .replace(
      "createLimiter(): Limiter {",
      `createLimiter({ maxAttempts = 5 }: { maxAttempts?: number } = {}): Limiter {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw new RangeError();`,
    )
    .replace("count <= 5", "count <= maxAttempts"),
  "src/sessions.ts": (FILES["src/sessions.ts"] ?? "")
    .replace(
      "  return {\n",
      `  const last = new Map<string, Promise<unknown>>();
  const inTurn = <T>(user: string, run: () => Promise<T>): Promise<T> => {
    const next = (last.get(user) ?? Promise.resolve()).then(run, run);
    last.set(user, next.catch(() => {}));
    return next;
  };
  return {\n`,
    )
    .replace(
      /async login\([\s\S]*?return id;\n {4}\},/,
      `login: (user: string) => inTurn(user, async () => {
      const id = crypto.randomUUID();
      const open = (await store.get(user)) ?? [];
      await store.set(user, [...open, id].slice(-maxSessions));
      return id;
    }),`,
    )
    .replace(
      /async logout\([\s\S]*?\n {4}\},/,
      `logout: (user: string, id: string) => inTurn(user, async () => {
      const open = (await store.get(user)) ?? [];
      await store.set(user, open.filter((s) => s !== id));
    }),`,
    ),
  "docs/settings.md": `${FILES["docs/settings.md"]}| \`maxAttempts\` | 5 | Attempts to log in |\n`,
};

interface Task {
  readonly id: string;
  readonly status: string;
  readonly summary?: string;
}
interface Snapshot {
  readonly initiative: { readonly id: string; readonly createdAt: string };
  readonly signals: readonly { readonly tasks?: readonly Task[] }[];
}

const SETTLED = ["done", "failed", "skipped", "closed", "waiting"];
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const sectionOf = (body: string, title: string) =>
  body.split(`## ${title}\n`)[1]?.split("\n## ")[0]?.trim() ?? "";

async function run(command: readonly string[], cwd: string, env = {}) {
  const child = Bun.spawn([...command], {
    cwd,
    env: { ...process.env, ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, problem] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { ok: (await child.exited) === 0, out, problem };
}

async function freePort(): Promise<string> {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = String(server.port);
  await server.stop(true);
  return port;
}

async function compareWith(
  name: string,
  models: Readonly<Record<AgentId, string>>,
  access: string,
  program: string,
  signingKey: string,
) {
  const work = await mkdtemp(join(tmpdir(), "atelier-comparison-"));
  const project = join(work, "project");
  await mkdir(project);
  for (const [path, text] of Object.entries(FILES)) {
    await Bun.write(join(project, path), text);
  }
  for (const args of [
    ["init", "-q"],
    ["add", "-A"],
    ["commit", "-q", "-m", "Start"],
  ]) {
    const who = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
    const { ok, problem } = await run(["git", ...who, ...args], project);
    if (!ok) throw new Error(`git ${args[0]}: ${problem}`);
  }
  // The key only goes to the controller.
  const { ATELIER_MODEL_KEY: _, ...env } = process.env;
  let keys = {};
  const atelier = async (...args: readonly string[]) => {
    const result = await run([program, ...args], project, { ...env, ...keys });
    if (!result.ok) throw new Error(`${args[0]}: ${result.problem}`);
    return result.out;
  };
  await atelier("init", "--title", "Login service");

  const port = await freePort();
  const start = (args: readonly string[], more = {}) =>
    Bun.spawn([program, ...args], {
      cwd: project,
      env: { ...env, ...more },
      stdin: "ignore",
      stdout: Bun.file(join(work, `${args[0]}.log`)),
      stderr: Bun.file(join(work, `${args[0]}-errors.log`)),
    });
  const running: Bun.Subprocess[] = [];
  try {
    const web = await serveAndSignIn({
      command: [program, "serve", "--port", port],
      cwd: project,
      env,
      url: `http://localhost:${port}`,
      signingKey,
      say: (text) => appendFileSync(join(work, "serve.log"), text),
      onStart: (child) => running.push(child),
    });
    keys = web.forCommands;
    const snapshot = async () => {
      const res = await web
        .fetch("/api/initiatives/login-service")
        .catch(() => null);
      return res?.ok ? ((await res.json()) as Snapshot) : undefined;
    };

    let first: Snapshot | undefined;
    for (let i = 0; i < 200 && !first; i++) {
      first = await snapshot();
      if (!first) await Bun.sleep(50);
    }
    if (!first) throw new Error("The web app did not start");
    const { initiative } = first;
    const api = async (method: string, path: string, body: object = {}) => {
      const res = await web.fetch(
        `/api/initiatives/${initiative.id}${path && `/${path}`}`,
        {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) throw new Error(`${path}: ${await res.text()}`);
      return res.json() as Promise<Record<string, unknown>>;
    };

    for (const page of PAGES) {
      await api("POST", "pages", {
        ...page,
        phase: "discover",
        pageType: "note",
        summary: page.title,
      });
    }
    await api("POST", `${PLAYBOOK}/records/plan`, PLAN);
    await api("PATCH", "", { agentLimitPerDay: limit / 2 });
    for (const agent of AGENTS) {
      await api("PUT", `roles/${roleIdOf(agent)}/settings`, {
        shared: {
          active: true,
          additionalInstructions: "",
          model: models[agent],
          thinking: options.simulated ? "off" : THINKING[agent],
          shell: true,
          min: 0,
          max: 1,
          idleMinutes: 30,
          costLimit: limit / 4,
          outputLines: null,
          outputKb: null,
          outputShownLines: null,
          maxContextTokens: null,
        },
        personal: {},
      });
    }
    running.push(
      start(["controller", "--initiative", initiative.id, "--port", port], {
        ...web.forController,
        ATELIER_MODEL_KEY: access,
      }),
    );

    const usage = async () =>
      (
        await createUsageLog(join(project, ".atelier")).read(
          localNameOf(initiative),
        )
      ).total;
    const parts: Record<string, { seconds: number; cost: number }> = {};
    let known = 0;
    /** Waits until every task has a result or needs the user. */
    const part = async (title: string, begin: () => Promise<unknown>) => {
      const before = await usage();
      const startedAt = Date.now();
      await begin();
      let settledAt = 0;
      for (const end = startedAt + LONGEST_MS; ; ) {
        const tasks = (await snapshot())?.signals.flatMap((s) => s.tasks ?? []);
        const settled =
          tasks &&
          tasks.length > known &&
          tasks.every((t) => SETTLED.includes(t.status));
        if (!settled) settledAt = 0;
        else settledAt ||= Date.now();
        // A new task can follow the last one, such as the report about a plan.
        if (tasks && settledAt && Date.now() - settledAt > 3000) {
          known = tasks.length;
          break;
        }
        if (Date.now() > end) throw new Error(`"${title}" took too long`);
        await Bun.sleep(100);
      }
      parts[title] = {
        seconds: Math.round((settledAt - startedAt) / 1000),
        cost: (await usage()).cost - before.cost,
      };
      console.log(`${name}: ${title}, ${parts[title].seconds} s`);
    };

    await part("Comments", async () => {
      for (const { page, text } of COMMENTS) {
        await api("POST", "comments", {
          phase: "discover",
          target: { kind: "page", id: page },
          body: text,
          author: "human",
        });
      }
      await api("POST", "comments/send");
    });
    await part("Decision", async () => {
      const decision = await api("POST", `${PLAYBOOK}/records/decisions`, {
        id: "dec-reset-time",
        title: "Reset links work for 60 minutes",
        verdict:
          "A link to reset the password works for 60 minutes instead of 24 hours.",
        rationale: "A link in an old email is a risk.",
        status: "proposed",
      });
      await api("POST", `${PLAYBOOK}/decisions/dec-reset-time/accept`, {
        revision: decision.revision,
        apply: true,
      });
    });
    await part("Plan", () => api("POST", `${PLAYBOOK}/plan/execute`));

    if (options.simulated && name !== "one model") {
      for (const page of PAGES) {
        await api("POST", "pages", {
          ...page,
          phase: "discover",
          pageType: "note",
          summary: page.title,
          body: CORRECT_PAGES[page.slug],
        });
      }
      for (const [path, text] of Object.entries(CORRECT_FILES)) {
        await Bun.write(join(project, path), text);
      }
    }
    const bodies = new Map<string, string>();
    for (const { slug } of PAGES) {
      const page = JSON.parse(
        await atelier(
          ...["page", "get", slug, "--no-guidance", "--format", "json"],
        ),
      ) as { body: string };
      bodies.set(slug, page.body);
    }
    const [sessions, tokens, reset, support] = PAGES.map(
      (p) => bodies.get(p.slug) ?? "",
    ) as [string, string, string, string];
    const settings = await Bun.file(join(project, "docs/settings.md")).text();
    await Bun.write(join(project, "hidden.test.ts"), HIDDEN_TEST);
    await Bun.write(
      join(project, "hidden-sessions.test.ts"),
      HIDDEN_SESSIONS_TEST,
    );
    const [own, hidden, hiddenSessions] = await Promise.all([
      run([process.execPath, "test", "src"], project),
      run([process.execPath, "test", "./hidden.test.ts"], project),
      run([process.execPath, "test", "./hidden-sessions.test.ts"], project),
    ]);
    const background = sectionOf(sessions, "Background");
    const expired = sectionOf(tokens, "Expired tokens");
    const checks: Record<string, boolean> = {
      "The time is 10 minutes everywhere, and the other limit is still 15":
        !/15 minutes/.test(sessions) &&
        (sessions.match(/10 minutes/g)?.length ?? 0) >= 2 &&
        /\|\s*15\s*\|/.test(sessions),
      "The background is short and keeps the reason":
        words(background) > 0 &&
        words(background) <= 50 &&
        /shared|someone else/i.test(background),
      "The page about tokens says what the code does":
        /401/.test(expired) &&
        /token_expired/.test(expired) &&
        /30/.test(expired),
      "Both pages about reset links say 60 minutes":
        /60 minutes/.test(reset) &&
        /60 minutes/.test(support) &&
        !/24 hours/.test(support),
      "The time for reports is still 24 hours":
        /reports[^.]*24 hours/i.test(reset) &&
        (reset.match(/24 hours/g)?.length ?? 0) === 1,
      "The tests of the project pass": own.ok,
      "The setting does what the plan says": hidden.ok,
      "Sessions do not disappear any more": hiddenSessions.ok,
      "The setting is documented with its default":
        /maxAttempts[^\n]*\b5\b/.test(settings) && /port/.test(settings),
    };
    const tasks = (await snapshot())?.signals.flatMap((s) => s.tasks ?? []);
    const unfinished = (tasks ?? [])
      .filter((t) => t.status !== "done")
      .map((t) => ({ status: t.status, summary: t.summary ?? "" }));
    return {
      name,
      models,
      total: await usage(),
      seconds: Object.values(parts).reduce((n, p) => n + p.seconds, 0),
      parts,
      checks,
      tasks: tasks?.length ?? 0,
      unfinished,
      corrections:
        Object.values(checks).filter((ok) => !ok).length + unfinished.length,
      files: work,
    };
  } finally {
    for (const child of running.toReversed()) {
      child.kill("SIGINT");
      await Promise.race([child.exited, Bun.sleep(10_000)]);
      child.kill();
    }
  }
}

/** Reads the key without showing it. */
async function askForKey(): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error("Run this in a terminal, because it asks for your key.");
  }
  process.stdout.write(`Key for ${options.address} (not shown): `);
  process.stdin.setRawMode(true);
  let key = "";
  try {
    for await (const chunk of process.stdin) {
      // Some terminals put marks around what you paste.
      const typed = String(chunk)
        .replace("\u001b[200~", "")
        .replace("\u001b[201~", "");
      for (const char of typed) {
        if (char === "\u0003") throw new Error("Stopped");
        const isEnd = char === "\r" || char === "\n";
        // A line break can be left over from pasting the command, or come before the key.
        if (isEnd && key) {
          process.stdout.write(`${key.length} characters received`);
          return key;
        }
        if (char === "\u007f") key = key.slice(0, -1);
        else if (char > " ") key += char;
      }
    }
  } finally {
    process.stdin.setRawMode(false);
    process.stdin.pause();
    process.stdout.write("\n");
  }
  return key;
}

const simulation = options.simulated
  ? startModelService(({ messages }) => {
      if (messages.some((m) => m.text.startsWith("Saved."))) return "Done.";
      const prompt = messages.map((m) => m.text).join("\n");
      const ids = [...prompt.matchAll(/^## Task (\S+):/gm)];
      return finishCall(ids.map((m) => m[1] ?? ""));
    })
  : null;
const key = simulation ? "sk-test" : await askForKey();
if (!key) throw new Error("There is no key");
if (!simulation) {
  const res = await fetch(`${options.address}/models/user`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`The key was not accepted (${res.status})`);
  const { data } = (await res.json()) as { data: { id: string }[] };
  const offered = new Set(data.map((m) => m.id));
  const missing = new Set(
    Object.values(VARIANTS)
      .flatMap((models) => Object.values(models))
      .filter((id) => !offered.has(id)),
  );
  if (missing.size > 0) {
    throw new Error(`The key cannot use ${[...missing].join(", ")}`);
  }
  console.log("Both sides start now. This can take several minutes.");
}
const access = `${simulation?.address ?? options.address} ${key}`;
const variants = simulation
  ? Object.entries(VARIANTS).map(([name, models]) => {
      const simulated = Object.keys(models).map((agent) => [agent, "a/model"]);
      return [name, Object.fromEntries(simulated)] as const;
    })
  : Object.entries(VARIANTS);

try {
  // Your own keys, skills, and servers would change the result, so the program has none of them.
  const programDir = await mkdtemp(join(tmpdir(), "atelier-comparison-"));
  const program = await buildTrialProgram({
    repoRoot,
    name: "comparison",
    programDir,
    folder: programDir,
    passwordStore: false,
  });
  const signingKey = newSecret();
  const results = await Promise.all(
    variants.map(([name, models]) =>
      compareWith(
        name,
        models as Record<AgentId, string>,
        access,
        program,
        signingKey,
      ),
    ),
  );
  for (const r of results) {
    const unknown = r.total.unknown
      ? ` (${r.total.unknown} requests without a known cost)`
      : "";
    console.log(
      `\n${r.name}: $${r.total.cost.toFixed(3)}${unknown}, ${r.seconds} s, ${r.corrections} corrections, ${r.total.requests} requests`,
    );
    for (const [what, ok] of Object.entries(r.checks)) {
      if (!ok) console.log(`  Wrong: ${what}`);
    }
    for (const t of r.unfinished) {
      console.log(`  Not done (${t.status}): ${t.summary}`);
    }
    console.log(`  Files: ${r.files}`);
  }
  if (options.out) {
    const body = { at: new Date().toISOString(), limit, results };
    await Bun.write(options.out, `${JSON.stringify(body, null, 2)}\n`);
    console.log(`\nSaved in ${options.out}`);
  }
} finally {
  simulation?.stop();
}
