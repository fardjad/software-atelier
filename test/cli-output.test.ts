/** What the commands print: short text, and all of it as JSON with `--format json`. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  CONTRIBUTOR_COMMANDS,
  CORE_COMMANDS,
} from "../src/application/extending/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  COMMAND_PATH,
  commandResponseSchema,
} from "../src/infrastructure/protocol/commands.ts";
import { runHere } from "./support/program.ts";
import { closeServers, serverFor } from "./support/server.ts";
import { openAsSam, signInTo } from "./support/signed-in.ts";
import { newWorkspace } from "./support/workspace.ts";

const PLAYBOOK = "hyperagentic";
afterAll(closeServers);

async function workspace() {
  const dir = newWorkspace();
  const useCases = openAsSam(dir, new InMemoryEventBus());
  await useCases.manageInitiatives.createInitiative({ title: "Tickets" });
  /** These do something on the machine of whoever runs them. */
  const isLocal = (args: readonly string[]) =>
    ["listen", "export", "init", "recovery"].includes(args[0] ?? "");
  const run = (...args: readonly string[]) =>
    isLocal(args) ? start(...args) : ask(...args);
  /** Asks the server, as a command does, without the time that a process takes to start. */
  const ask = async (...args: readonly string[]) => {
    const web = await serverFor(dir);
    const { commandSession } = await (await web.fetch("/api/server")).json();
    const answer = await web.fetch(COMMAND_PATH, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${(await signInTo(dir)).cli.token}`,
      },
      body: JSON.stringify({
        argv: [...args, "--workspace", dir],
        session: commandSession,
        workspace: dir,
      }),
    });
    const { stdout, stderr, error, failed } = commandResponseSchema.parse(
      await answer.json(),
    );
    return {
      out: stdout.trimEnd(),
      err: [stderr.trimEnd(), error].filter(Boolean).join("\n"),
      code: failed || error !== undefined ? 1 : 0,
    };
  };
  /** Runs the program itself, with its exit code and its two outputs. */
  const start = async (...args: readonly string[]) => {
    await serverFor(dir);
    const { out, err, code } = await runHere([...args, "--workspace", dir]);
    return { out: out.trimEnd(), err: err.trimEnd(), code };
  };
  /** The output of a command that has to work. */
  const text = async (...args: readonly string[]) => {
    const { out, err, code } = await run(...args);
    expect([args.join(" "), code, err]).toEqual([args.join(" "), 0, ""]);
    return out;
  };
  return { dir, useCases, run, start, text };
}

test("every command that printed JSON prints all of it with --format json", async () => {
  const { dir, useCases, run, text } = await workspace();
  await useCases.savePage.upsertPage({
    slug: "refunds",
    phase: "discover",
    title: "Refunds",
    summary: "Slow",
    body: "## Today\n\nTwo weeks.",
  });
  // What an agent found on this machine, so that a tool can be turned off.
  await useCases.manageRoles.changeKnownTools(() => ({
    skills: ["test-hygiene"],
    extensions: [],
    mcpTools: {},
  }));
  await useCases.saveRecord.upsertRecord(
    "plan",
    { title: "Refunds", steps: [{ id: "faster", title: "Faster" }] },
    "default",
  );
  await useCases.sendSignal.send({
    tasks: [
      { action: "x", message: "One" },
      { action: "x", message: "Two" },
    ],
  });

  const covered = new Set<string>();
  const json = async (command: string, ...args: readonly string[]) => {
    covered.add(command);
    return JSON.parse(
      await text(...command.split(" "), ...args, "--format", "json"),
    );
  };
  const keys = async (
    expected: string,
    command: string,
    ...args: readonly string[]
  ) => {
    const value = await json(command, ...args);
    expect([command, Object.keys(value).sort().join(" ")]).toEqual([
      command,
      expected.split(" ").sort().join(" "),
    ]);
    return value;
  };

  const signal = await json(
    "listen",
    ...["--agent", "tester", "--initiative", "tickets", "--once"],
  );
  const claim = ["--claim", signal.claimId];
  await keys("ok id claimExpiresAt", "signal renew", signal.id, ...claim);
  await keys(
    "ok finished withdrawn remaining",
    "finish",
    ...[signal.tasks[0].id, ...claim, "--as", "done", "--summary", "Done"],
  );
  await keys("ok id status", "signal release", signal.id, ...claim);
  const again = await json(
    "listen",
    ...["--agent", "tester", "--initiative", "tickets", "--once"],
  );
  await keys(
    "ok id status listenAgain",
    "signal finish",
    ...[signal.id, "--claim", again.claimId, "--summary", "Done"],
  );

  await keys("initiative pages collections drift iterations", "outline");
  const listed = await json("page list");
  expect(listed.map((p: { slug: string }) => p.slug)).toContain("refunds");
  expect((await json("page get", "refunds")).body).toContain("Two weeks.");
  await keys(
    "artifact driftNode directUpstreams directDownstreams relatedComments",
    "artifact get",
    "page:refunds",
  );
  await keys("ok slug phase updatedAt revision", "page upsert", ...newPage);
  await keys(
    "ok slug applied updatedAt revision",
    "page patch",
    ...["extra", "--find", "b", "--replace", "c"],
  );
  await keys(
    "effects keptPages ok pages preview revision",
    "page delete",
    "extra",
  );
  await keys("ok createdSlugs", "page scaffold");
  await keys("driftedCount upToDateCount drifted", "drift");
  expect((await json("drift", "--all")).nodes).not.toBeEmpty();
  await keys("ok reconciled driftedCount upToDateCount", "reconcile");
  await keys("valid checkedAt summary issues", "validate");
  await keys("query count filter hits", "search", "refunds");
  expect((await json("initiative get")).initiative.id).toBe("tickets");
  await keys("initiatives", "initiative list");
  await keys("playbooks", "playbook list");
  expect((await json("initiative update", "--goal", "Fast")).goal).toBe("Fast");
  expect((await json("initiative create", "--title", "Other")).id).toBe(
    "other",
  );
  expect((await json("initiative open", "--id", "tickets")).id).toBe("tickets");
  expect((await json("operation list"))[0].name).toBe("apply-change-set");
  await keys(
    "name description input output permission",
    "operation describe",
    "apply-change-set",
  );
  await keys(
    "ok checked conflicts data",
    "operation run",
    ...[
      "apply-change-set",
      "--json",
      '{"pages":[{"slug":"a","phase":"discover","title":"A"}]}',
    ],
  );
  expect((await json("result list"))[0].id).toBe("faster");
  // These two printed text before.
  covered.add("result get");
  expect(await text("result", "get", "faster")).toContain("faster: Faster");
  await keys("roles auto", "role list");
  expect((await json("role tools", "hyperagentic.editor"))[0].role).toBe(
    "hyperagentic.editor",
  );
  expect(
    (
      await json(
        "role set-tools",
        "hyperagentic.editor",
        "--disable",
        "skill:*",
      )
    )[0].role,
  ).toBe("hyperagentic.editor");
  await keys("agents", "agent list");
  await keys(
    "ok id number closedAt summary",
    "page archive",
    ...["refunds", "--summary", "First"],
  );
  const [{ id, number }] = await json("iteration list");
  expect(number).toBe(1);
  await keys("ok pages iterations removed", "iteration unarchive", id);
  await json("page archive", "refunds");
  await keys("ok pages iterations removed", "page unarchive", "refunds");
  await keys("ok outDir", "export", "--out", join(dir, "site"));
  await keys("ok message", "recovery activate");
  covered.add("init");
  const second = await run("init", "--title", "No", "--format", "json");
  expect([second.code, second.out]).toEqual([1, ""]);

  // Every command of Core, except the two that run until somebody stops them, and those of `auth`,
  // which `command-login.test.ts` has.
  const commands = Object.entries(CORE_COMMANDS).flatMap(
    ([command, actions]) =>
      actions.length > 0
        ? (actions as readonly string[]).map((a) => `${command} ${a}`)
        : [command],
  );
  expect([...covered].sort()).toEqual(
    commands.filter((c) => !/^(serve|controller|auth .*)$/.test(c)).sort(),
  );

  covered.clear();
  const own = `${PLAYBOOK} record`;
  const decision = JSON.stringify({ title: "Pay fast", verdict: "Yes" });
  await keys(
    "ok collection id updatedAt revision",
    `${own} upsert`,
    ...["decisions", "--json", decision],
  );
  expect((await json(`${own} list`, "decisions"))[0].data.verdict).toBe("Yes");
  expect((await json(`${own} get`, "decisions", "pay-fast")).revision).toEqual(
    expect.any(String),
  );
  await keys(
    "ok collection id deleted",
    `${own} delete`,
    ...["decisions", "pay-fast"],
  );
  await keys("templates", `${PLAYBOOK} template list`);
  await keys("phases", `${PLAYBOOK} phase list`);
  expect([...covered].sort()).toEqual(
    Object.entries(CONTRIBUTOR_COMMANDS)
      .flatMap(([command, actions]) =>
        actions.map((a) => `${PLAYBOOK} ${command} ${a}`),
      )
      .sort(),
  );
  await keys("ok checked conflicts data", `${PLAYBOOK} list-chains`);

  // Without the option, what is read and what is saved is text.
  for (const args of [
    ["outline"],
    ["page", "list"],
    ["page", "get", "a"],
    ["drift"],
    ["search", "pay"],
    [PLAYBOOK, "list-chains"],
  ]) {
    const out = await text(...args);
    expect([args, /^[[{]/.test(out)]).toEqual([args, false]);
  }
});

const newPage = [
  ...["--slug", "extra", "--phase", "discover"],
  ...["--title", "Extra", "--body", "b"],
];

test("saving says so with the revision, and errors go to the error output", async () => {
  const { useCases, start: run, text } = await workspace();
  const saved = await text("page", "upsert", ...newPage);
  const revision =
    (await useCases.readContent.getPage("extra"))?.revision ?? "?";
  expect(saved).toBe(`Saved page:extra. revision: ${revision}`);
  expect(await text("page", "get", "extra")).toContain(
    `revision: ${revision}\n`,
  );
  const upsert = [PLAYBOOK, "record", "upsert", "decisions", "--json"];
  expect(await text(...upsert, '{"title":"Pay fast","verdict":"Yes"}')).toMatch(
    /^Saved record:decisions:pay-fast\. revision: \w+$/,
  );
  // The data of a record stays JSON, with its revision.
  const get = [PLAYBOOK, "record", "get", "decisions", "pay-fast"];
  expect(await text(...get)).toBe(await text(...get, "--format", "json"));

  const change = [
    "operation",
    "run",
    "apply-change-set",
    "--json",
    '{"pages":[{"slug":"extra","revision":"old","body":"x"}]}',
  ];
  const refused = await run(...change);
  expect([refused.code, refused.out]).toEqual([1, ""]);
  expect(refused.err).toContain("Nothing was changed.\n- page:extra: ");
  expect(refused.err).toContain("run the operation again");
  const asJson = await run(...change, "--format", "json");
  expect([asJson.code, JSON.parse(asJson.out).ok]).toEqual([1, false]);

  const missing = await run("page", "get", "nope");
  expect([missing.code, missing.out]).toEqual([1, ""]);
  expect(missing.err).toContain("atelier outline");
  expect((await run("outline", "--format", "yaml")).code).toBe(1);
});

describe("a long list", () => {
  /** Enough for more than 10 KB. The tools of the roles are more than 350 lines. */
  const COUNT = 200;
  const STEPS = 400;
  let ws: Awaited<ReturnType<typeof workspace>>;
  beforeAll(async () => {
    ws = await workspace();
    const numbers = Array.from({ length: COUNT }, (_, i) => i);
    await ws.useCases.saveRecord.upsertRecord(
      "decisions",
      { title: "Base", verdict: "Yes", status: "proposed" },
      "base",
    );
    await ws.useCases.runOperation.runOperation("apply-change-set", {
      pages: numbers.map((i) => ({
        slug: `p-${i}`,
        phase: "discover",
        pageType: "problem-brief",
        title: `Refund page ${i}`,
        dependsOn: ["base"],
        body: `[gone](page:gone-${i})`,
      })),
      records: numbers.map((i) => ({
        collection: "decisions",
        id: `d-${i}`,
        data: { title: `Refund decision ${i}`, verdict: "Yes" },
      })),
    });
    await ws.useCases.saveRecord.upsertRecord(
      "decisions",
      { title: "Base", verdict: "No", status: "proposed" },
      "base",
    );
    await ws.useCases.saveRecord.upsertRecord(
      "plan",
      {
        title: "Refunds",
        steps: Array.from({ length: STEPS }, (_, i) => ({
          id: `s-${i}`,
          title: `Step ${i}`,
        })),
      },
      "default",
    );
    for (let i = 0; i < 30; i++) {
      await ws.useCases.comments.addComment({
        phase: "discover",
        target: { kind: "page", id: "p-1", label: "p-1" },
        body: `Comment ${i}. ${"Long. ".repeat(100)}`,
      });
    }
    await ws.useCases.manageRoles.changeKnownTools(() => ({
      skills: numbers.slice(0, 100).map((i) => `skill-${i}`),
      extensions: [],
      mcpTools: {},
    }));
  });

  test.each([
    ["outline", "Pages", "page:p-", COUNT],
    ["page list", "Pages", "page:p-", COUNT],
    ["page list --verbose", "Pages", "=== page:p-", COUNT],
    [
      `${PLAYBOOK} record list decisions`,
      "Records in decisions",
      "record:decisions:d-",
      COUNT,
    ],
    [
      `${PLAYBOOK} record list decisions --verbose`,
      "Records in decisions",
      "=== record:decisions:d-",
      COUNT,
    ],
    ["search refund --collection decisions", "Places", "record:", COUNT],
    ["drift", "Drifted pages and records", "page:p-", COUNT],
    ["drift --all", "All pages and records", "page:p-", COUNT],
    ["validate", "Issues", "error  page:p-", COUNT],
    ["result list", "Origins", "todo s-", STEPS],

    ["artifact get page:p-1", "Open comments", "comment cmt-", 30],
    ["role tools all", "Tools of the roles", "  on   skill:", 700],
  ])(
    "%s says how many there are, and that there is more",
    async (command, what, start, count) => {
      const args = command.split(" ");
      const shown = (out: string) =>
        out.split("\n").filter((line) => line.startsWith(start)).length;
      const short = (await ws.run(...args, "--from", "3")).out;
      const list = short.slice(short.indexOf(what));
      expect(list).toMatch(
        new RegExp(`${what}[^\\n]*\\(\\d+\\)\\. Here are number 3 to \\d+:`),
      );
      expect(list).toContain("--no-limit");
      expect(shown(list)).toBeGreaterThan(0);
      expect(shown(list)).toBeLessThan(count);
      expect(list.split("\n").length).toBeLessThanOrEqual(352);
      expect(Buffer.byteLength(list)).toBeLessThanOrEqual(11 * 1024);
      expect(list).toMatch(/add --from \d+/);
    },
    30_000,
  );

  test("the rest of a list comes with what it says", async () => {
    const args = ["page", "list"];
    const short = (await ws.run(...args)).out;
    const [, next = ""] = /add --from (\d+)/.exec(short) ?? [];
    const rest = (await ws.run(...args, "--from", next)).out;
    expect(rest).toContain(`Here are number ${next} to `);
    const all = (await ws.run(...args, "--no-limit")).out;
    expect(all.match(/^page:p-/gm)).toHaveLength(COUNT);
  });

  test("the result of an operation says how many lines it has", async () => {
    const short = await ws.text(PLAYBOOK, "list-chains");
    // One more than the pages here, for the page that a new initiative has.
    expect(short).toStartWith(`Chains (${COUNT + 1}):\n`);
    expect(short).toMatch(/These are \d+ of 202 lines. --no-limit shows all/);
    expect(Buffer.byteLength(short)).toBeLessThanOrEqual(11 * 1024);
    const all = await ws.text(PLAYBOOK, "list-chains", "--no-limit");
    expect(all.split("\n")).toHaveLength(COUNT + 2);
  });

  test("a confirmation that is too long says so too", async () => {
    const out = await ws.text("reconcile");
    expect(out).toMatch(/^Reconciled \(\d+\)\. Here are number 1 to \d+:\n/);
    expect(out).toContain("reconciled as well");
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(11 * 1024);
  });
});
