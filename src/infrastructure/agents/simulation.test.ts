import { describe, expect, test } from "bun:test";
import type { FromInstance, ToInstance } from "./instance-protocol.ts";
import { settingsOf } from "./model.ts";
import { createAgentSimulation } from "./simulation.ts";

/** The simulation with processes that do nothing by themselves. */
function setUp() {
  const running = new Map<
    string,
    {
      readonly sent: ToInstance[];
      stopped: boolean;
      readonly say: (message: FromInstance) => void;
      readonly crash: () => void;
    }[]
  >();
  const simulation = createAgentSimulation({
    cwd: "/",
    onChange: () => {},
    startInstance: (setup, events) => {
      const own = {
        sent: [] as ToInstance[],
        stopped: false,
        say: events.onMessage,
        crash: () => events.onExit("It broke"),
      };
      const id = setup.agent.id;
      running.set(id, [...(running.get(id) ?? []), own]);
      return {
        send: (message) => own.sent.push(message),
        stop: () => {
          own.stopped = true;
        },
      };
    },
  });
  const process = (agentId: string, n = 0) => {
    const found = running.get(agentId)?.[n];
    if (!found) throw new Error(`No process ${n} of ${agentId}`);
    return found;
  };
  return { simulation, process, running };
}

const wait = async (check: () => boolean) => {
  for (let i = 0; !check(); i++) {
    if (i > 300) throw new Error("Never happened");
    await Bun.sleep(10);
  }
};

const group = (s: ReturnType<typeof setUp>["simulation"], id: string) => {
  const found = s.state().groups.find((g) => g.id === id);
  if (!found) throw new Error(`No task ${id}`);
  return found;
};

describe("simulated agents", () => {
  test("routes a task when an instance is ready, and ends it with its result", async () => {
    const { simulation, process } = setUp();
    simulation.start();
    try {
      expect(group(simulation, "w-code").status).toBe("ready");
      process("implementer").say({ type: "ready" });
      await wait(() => group(simulation, "w-code").status === "running");
      expect(process("implementer").sent.at(-1)?.type).toBe("task");
      process("implementer").say({
        type: "end",
        result: { kind: "result", status: "done", text: "Ready" },
      });
      expect(group(simulation, "w-code").status).toBe("done");
      // The next step waited for this one.
      await wait(() => group(simulation, "w-code-2").status === "running");
    } finally {
      simulation.stop();
    }
  });

  test("puts a task back in line if a person was faster", async () => {
    const { simulation, process } = setUp();
    simulation.start();
    try {
      process("architect").say({ type: "ready" });
      await wait(() => group(simulation, "w-decide").status === "running");
      process("architect").say({ type: "chat", text: "Hello" });
      expect(group(simulation, "w-decide").status).toBe("ready");
      process("architect").say({
        type: "end",
        result: { kind: "result", status: "done", text: "" },
      });
      await wait(() => group(simulation, "w-decide").status === "running");
    } finally {
      simulation.stop();
    }
  });

  test("reports a crash, and stops trying after several failed starts", async () => {
    const { simulation, process, running } = setUp();
    simulation.start();
    try {
      for (let n = 0; n < 3; n++) {
        await wait(() => (running.get("architect")?.length ?? 0) > n);
        process("architect", n).crash();
      }
      await wait(() =>
        (group(simulation, "w-decide").reason ?? "").includes(
          "could not start",
        ),
      );
      expect(running.get("architect")).toHaveLength(3);
      process("implementer").say({ type: "ready" });
      await wait(() => group(simulation, "w-code").status === "running");
      process("implementer").crash();
      expect(group(simulation, "w-code").status).toBe("failed");
    } finally {
      simulation.stop();
    }
  });

  test("ends every process and keeps the tasks when the controller stops", async () => {
    const { simulation, process, running } = setUp();
    simulation.start();
    try {
      process("implementer").say({ type: "ready" });
      await wait(() => group(simulation, "w-code").status === "running");
      simulation.act({ type: "set-connected", connected: false });
      expect(simulation.state().instances).toEqual([]);
      expect(group(simulation, "w-code").status).toBe("ready");
      expect([...running.values()].flat().every((p) => p.stopped)).toBe(true);
    } finally {
      simulation.stop();
    }
  });

  test("restarts after the task, or right away if you ask for it", async () => {
    const { simulation, process, running } = setUp();
    simulation.start();
    const target = { agentId: "implementer" };
    try {
      process("implementer").say({ type: "ready" });
      await wait(() => group(simulation, "w-code").status === "running");
      const own = () =>
        simulation.state().instances.find((i) => i.agentId === "implementer");
      let ended = 0;
      const viewer = { draw: () => {}, end: () => void ended++ };
      simulation.open("implementer-1", viewer)?.resize(80, 24);
      simulation.act({ type: "restart", target, now: false });
      expect(own()?.next).toBe("restart");
      expect(process("implementer").stopped).toBe(false);
      process("implementer").say({
        type: "end",
        result: { kind: "result", status: "done", text: "Ready" },
      });
      await wait(() => process("implementer").stopped);
      expect(group(simulation, "w-code").status).toBe("done");
      // The open console has to connect to the new process with the same name.
      expect(ended).toBe(1);
      expect(own()).toMatchObject({ id: "implementer-1", status: "starting" });
      process("implementer", 1).say({ type: "ready" });
      await wait(() => group(simulation, "w-code-2").status === "running");
      simulation.act({ type: "restart", target, now: true });
      expect(group(simulation, "w-code-2").status).toBe("closed");
      expect(running.get("implementer")).toHaveLength(3);
    } finally {
      simulation.stop();
    }
  });

  test("reloads idle instances after a login, and working ones after their task", async () => {
    const { simulation, process } = setUp();
    simulation.start();
    const reloads = (agentId: string) =>
      process(agentId).sent.filter((m) => m.type === "reload").length;
    try {
      process("assistant").say({ type: "ready" });
      process("architect").say({ type: "ready" });
      await wait(() => group(simulation, "w-decide").status === "running");
      simulation.act({ type: "mcp", name: "jira", do: "sign-in" });
      await wait(() => reloads("assistant") === 1);
      expect(reloads("architect")).toBe(0);
      process("architect").say({
        type: "end",
        result: { kind: "result", status: "done", text: "" },
      });
      await wait(() => reloads("architect") === 1);
    } finally {
      simulation.stop();
    }
  });

  test("hands out no task while the key is rejected", async () => {
    const { simulation, process } = setUp();
    simulation.start();
    try {
      simulation.act({ type: "reject-key" });
      process("architect").say({ type: "ready" });
      await Bun.sleep(600);
      expect(group(simulation, "w-decide").status).toBe("ready");
      expect(group(simulation, "w-decide").reason).toContain("access");
      simulation.act({
        type: "save-model-access",
        address: "https://eu.openrouter.ai/api/v1",
        source: "company-login",
        newKey: false,
      });
      await wait(() => group(simulation, "w-decide").status === "running");
    } finally {
      simulation.stop();
    }
  });

  test("reloads only the agent whose MCP tools or skills change", async () => {
    const { simulation, process } = setUp();
    simulation.start();
    const reloads = (agentId: string) =>
      process(agentId).sent.filter((m) => m.type === "reload").length;
    try {
      process("assistant").say({ type: "ready" });
      process("implementer").say({ type: "ready" });
      const own = simulation.state().settings.assistant;
      if (!own) throw new Error("no settings");
      simulation.act({
        type: "save-settings",
        agentId: "assistant",
        settings: { ...own, mcpTools: { jira: [] } },
        personal: {},
      });
      await wait(() => reloads("assistant") === 1);
      expect(
        simulation.state().instances.filter((i) => i.next === "reload"),
      ).toEqual([]);
      // A login does not matter to an agent that does not use the server.
      simulation.act({ type: "mcp", name: "jira", do: "sign-in" });
      await wait(
        () =>
          simulation.state().mcpServers.find((s) => s.name === "jira")
            ?.status === "connected",
      );
      await Bun.sleep(300);
      expect(reloads("assistant")).toBe(1);
      simulation.act({
        type: "save-settings",
        agentId: "assistant",
        settings: {
          ...own,
          mcpTools: { jira: [] },
          skillsOff: ["safe-dotenv"],
        },
        personal: {},
      });
      await wait(() => reloads("assistant") === 2);
    } finally {
      simulation.stop();
    }
  });

  test("an agent with its own access does not depend on the shared key", async () => {
    const { simulation, process } = setUp();
    simulation.start();
    try {
      const own = { address: "https://eu.openrouter.ai/api/v1", source: "key" };
      const save = (newKey: boolean) =>
        simulation.act({
          type: "save-model-access",
          agentId: "architect",
          ...own,
          newKey,
        });
      // The shared key is not taken over.
      save(false);
      expect(simulation.state().ownAccess.architect?.status).toBe("missing");
      save(true);
      simulation.act({ type: "reject-key" });
      process("architect").say({ type: "ready" });
      process("implementer").say({ type: "ready" });
      await wait(() => group(simulation, "w-decide").status === "running");
      expect(group(simulation, "w-code").reason).toContain("access");
      simulation.act({ type: "use-shared-access", agentId: "architect" });
      expect(simulation.state().ownAccess).toEqual({});
    } finally {
      simulation.stop();
    }
  });

  test("starts an instance with your model instead of the shared one", async () => {
    const { simulation } = setUp();
    simulation.start();
    try {
      const { settings, models } = simulation.state();
      const shared = settings.assistant;
      const other = models.find((m) => m.id !== shared?.model)?.id;
      if (!shared || !other) throw new Error("no settings");
      simulation.act({
        type: "save-settings",
        agentId: "assistant",
        settings: shared,
        personal: { model: other },
      });
      const now = simulation.state();
      expect(now.settings.assistant?.model).toBe(shared.model);
      expect(settingsOf(now, "assistant")).toEqual({ ...shared, model: other });
    } finally {
      simulation.stop();
    }
  });
});
