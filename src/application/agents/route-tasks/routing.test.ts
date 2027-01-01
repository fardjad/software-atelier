import { describe, expect, test } from "bun:test";
import {
  type ActiveAgents,
  type ExternalAgent,
  extendRoleCatalog,
  isTaskClaimable,
  type Role,
  type Signal,
  type Task,
  type TaskNeeds,
} from "../../../model/index.ts";
import { TaskRouting } from "./routing.ts";

const NOW = Date.parse("2026-01-01T12:00:00.000Z");
const LATER = "2026-01-01T12:01:00.000Z";
const EARLIER = "2026-01-01T11:59:00.000Z";

const role = (id: string, editsProjectFiles: boolean): Role => ({
  ...{ id, name: id.toUpperCase(), work: "", systemInstructions: "" },
  editsProjectFiles,
});
const CATALOG = extendRoleCatalog(
  { roles: [role("assistant", false)], auto: {} },
  {
    roles: [role("writer", false), role("planner", false), role("maker", true)],
    auto: { comment: "writer", "update-page": "planner" },
  },
  "team",
);
const BUILT_IN = CATALOG.roles.map((r) => r.id);

const running = (
  ids: readonly string[] = BUILT_IN,
  more: Partial<ActiveAgents> = {},
): ActiveAgents => ({
  roles: ids.map((id) => ({ id })),
  instances: ids,
  expiresAt: LATER,
  ...more,
});
/** An agent that the user runs. It listens, unless the test says something else. */
const agent = (
  id: string,
  more: Partial<ExternalAgent> = {},
): ExternalAgent => ({
  ...{ id, name: id.toUpperCase(), initiativeId: "home" },
  listeningUntil: LATER,
  ...more,
});

/** Who gets these tasks now, and what they wait for. All of them are in one signal. */
function route({
  tasks,
  active,
  external = [],
  steps = {},
}: {
  readonly tasks: readonly (Partial<Task> & { readonly id: string })[];
  readonly active?: ActiveAgents;
  readonly external?: readonly ExternalAgent[];
  /** What the step of a plan needs, by the id of its task. */
  readonly steps?: Readonly<Record<string, TaskNeeds>>;
}) {
  const signal: Signal = {
    ...{ id: "s", signalTarget: "workspace", initiativeId: "home" },
    ...{ createdAt: EARLIER, status: "ready" },
    tasks: tasks.map((task) => ({
      ...{ action: "comment", message: task.id, status: "ready" },
      ...(steps[task.id] ? { origin: { kind: "step", id: task.id } } : {}),
      ...task,
    })),
  };
  const routing = new TaskRouting({
    signals: [signal],
    active: active ? { home: active } : {},
    external,
    load: async () => ({
      catalog: CATALOG,
      needsOf: ({ id }) => steps[id] ?? null,
    }),
    now: NOW,
  });
  /** The ids of the tasks that this agent gets. Without an id, it is one without a name. */
  const given = async (id?: string) => {
    const own = external.find((a) => a.id === id);
    const by = id
      ? own
        ? {
            ...{ external: true as const, initiativeId: "home", agent: id },
            ...(own.roles ? { roles: own.roles } : {}),
          }
        : { agent: id, instance: id, initiativeId: "home" }
      : undefined;
    const ids: string[] = [];
    for (const task of signal.tasks) {
      if (await routing.mayTake(signal, task, by)) ids.push(task.id);
    }
    return ids;
  };
  /** Why tasks wait, without those that somebody can start. */
  const waits = async () => {
    const reasons: Record<string, string> = {};
    for (const task of signal.tasks) {
      if (!isTaskClaimable(task, NOW)) continue;
      const wait = await routing.reasonToWait(signal, task);
      if (wait) reasons[task.id] = wait.reason;
    }
    return reasons;
  };
  return { given, waits };
}

describe("a built-in agent", () => {
  test("gets what Auto or the user gives it, and the assistant gets the rest", async () => {
    const { given } = route({
      active: running(),
      tasks: [
        { id: "comment" },
        { id: "page", action: "update-page" },
        { id: "chat", action: "chat" },
        { id: "chosen", chosenAgent: "team.planner" },
        // The code that sent these named a rule, which has to exist.
        { id: "rule", action: "chat", autoRule: "update-page" },
        { id: "no-rule", autoRule: "unknown" },
      ],
    });
    expect(await given("team.writer")).toEqual(["comment", "no-rule"]);
    expect(await given("team.planner")).toEqual(["page", "chosen", "rule"]);
    expect(await given("assistant")).toEqual(["chat"]);
    expect(await given()).toEqual([]);
  });

  test("gets the answer for an agent of the user only if the user chose it", async () => {
    const { given } = route({
      active: running(),
      tasks: [
        { id: "auto", forExternalAgent: true },
        { id: "chosen", forExternalAgent: true, chosenAgent: "team.writer" },
      ],
    });
    expect(await given("team.writer")).toEqual(["chosen"]);
    expect(await given()).toEqual(["auto"]);
  });

  test("keeps its tasks waiting while it has no model", async () => {
    const { given, waits } = route({
      active: running([], {
        roles: [{ id: "team.writer", problem: "It has no model" }],
      }),
      tasks: [{ id: "a" }],
    });
    expect(await given("team.writer")).toEqual([]);
    expect(await given()).toEqual([]);
    expect(await waits()).toEqual({ a: "It has no model" });
  });

  test("gets nothing once its controller stopped saying that it runs", async () => {
    const { given } = route({
      active: running(BUILT_IN, { expiresAt: EARLIER }),
      tasks: [{ id: "a" }],
    });
    expect(await given("team.writer")).toEqual([]);
    expect(await given()).toEqual(["a"]);
  });
});

describe("an agent that the user runs", () => {
  test("gets only what the user chose it for while built-in agents run", async () => {
    const { given, waits } = route({
      active: running(),
      external: [agent("claude"), agent("other")],
      tasks: [{ id: "chosen", chosenAgent: "claude" }, { id: "auto" }],
    });
    expect(await given("claude")).toEqual(["chosen"]);
    expect(await given("other")).toEqual([]);
    expect(await given("team.writer")).toEqual(["auto"]);
    expect(await waits()).toEqual({});
  });

  test("gets only the work of its roles, unless the user chose it", async () => {
    const { given, waits } = route({
      external: [agent("critic", { roles: ["team.planner"] })],
      tasks: [
        { id: "make" },
        { id: "plan" },
        { id: "comment" },
        { id: "chosen", chosenAgent: "critic" },
      ],
      steps: {
        make: { role: "team.maker", dependencies: [] },
        plan: { role: "team.planner", dependencies: [] },
      },
    });
    expect(await given("critic")).toEqual(["plan", "chosen"]);
    expect(await waits()).toEqual({
      make: "No agent with the role team.maker is there",
      comment: "No agent with the role team.writer is there",
    });
  });
});

test("a task waits for the chosen agent if that one is not there", async () => {
  const chosen = (id: string) => ({ id, chosenAgent: id });
  const { given, waits } = route({
    external: [
      agent("other"),
      agent("away", { listeningUntil: EARLIER }),
      agent("screen", { target: "self-dev" }),
      agent("elsewhere", { initiativeId: "another" }),
    ],
    tasks: [
      ...["away", "screen", "elsewhere", "unknown"].map(chosen),
      chosen("team.planner"),
      // Its agent died while it worked on this.
      {
        ...{ id: "lost", chosenAgent: "dead", agent: "dead" },
        ...{ status: "running", claimId: "c", claimExpiresAt: EARLIER },
      },
    ],
  });
  expect(await given("other")).toEqual([]);
  expect(await waits()).toEqual({
    away: "Waits for AWAY, which is not listening",
    screen: "Waits for SCREEN, which is not listening for this kind of signal",
    elsewhere: "Waits for elsewhere, which is not listening",
    unknown: "Waits for unknown, which is not listening",
    lost: "Waits for dead, which is not listening",
    "team.planner": "Waits for the PLANNER, which does not run",
  });
});

describe("the steps of a plan", () => {
  const after = (id: string, done = false) => ({
    dependencies: [{ id, title: `Step ${id}`, done }],
  });
  const external = [agent("claude"), agent("other")];

  test("go to one agent together if it can do all of them", async () => {
    const { given, waits } = route({
      external,
      tasks: [{ id: "a" }, { id: "b" }, { id: "c" }],
      steps: { a: { dependencies: [] }, b: after("a"), c: after("b") },
    });
    expect(await given("claude")).toEqual(["a", "b", "c"]);
    expect(await waits()).toEqual({});
  });

  test("wait for one that another agent does", async () => {
    const shared = (a: Partial<Task>, done: boolean) =>
      route({
        external,
        tasks: [
          { id: "a", ...a },
          { id: "b", chosenAgent: "other" },
          { id: "c" },
        ],
        steps: { a: { dependencies: [] }, b: after("a", done), c: after("b") },
      });
    const claim = { agent: "claude", claimId: "c", claimExpiresAt: LATER };
    const before = shared({ ...claim, status: "running" }, false);
    expect(await before.given("other")).toEqual([]);
    expect(await before.waits()).toEqual({
      b: 'After "Step a"',
      c: 'After "Step b"',
    });
    const finished = shared({ ...claim, status: "done" }, true);
    expect(await finished.given("other")).toEqual(["b", "c"]);
  });
});

describe("two agents", () => {
  const goals = { kind: "page", id: "goals", label: "Goals" };
  /** The writer works on something, and the planner could start something else. */
  const whileWriterHas = (
    target: NonNullable<Task["target"]>,
    next: NonNullable<Task["target"]>,
  ) =>
    route({
      active: running(),
      tasks: [
        {
          ...{ id: "first", target, status: "running", claimId: "c" },
          ...{ agent: "team.writer", instance: "team.writer" },
          claimExpiresAt: LATER,
        },
        { id: "next", target: next, action: "update-page" },
      ],
    });

  test("do not change the same page at once", async () => {
    const same = whileWriterHas(goals, goals);
    expect(await same.given("team.planner")).toEqual([]);
    expect(await same.waits()).toEqual({
      next: 'Another agent is changing the same page or record for "Goals"',
    });
    const another = whileWriterHas(goals, { ...goals, id: "other" });
    expect(await another.given("team.planner")).toEqual(["next"]);
  });

  test("can both work on comments about the same view", async () => {
    const view = { kind: "view", id: "agents", label: "Agents" };
    const { given, waits } = whileWriterHas(view, view);
    expect(await given("team.planner")).toEqual(["next"]);
    expect(await waits()).toEqual({});
  });
});
