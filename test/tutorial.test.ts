/** Somebody new follows the tutorial word by word, with the whole system but for the agent. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { runAsShown } from "./support/program.ts";
import { closeServers, serverFor } from "./support/server.ts";
import { openAsSam } from "./support/signed-in.ts";
import { newWorkspace } from "./support/workspace.ts";

test("the tutorial leads from a problem to an archived chain", async () => {
  const guide = await Bun.file(
    join(import.meta.dir, "../docs/user/tutorials/getting-started.md"),
  ).text();
  const part = guide.split("## 6. ")[1]?.split("\n## ")[0] ?? "";
  const commands = [...part.matchAll(/```bash\n\s*(.+)\n\s*```/g)].map(
    ([, command = ""]) => command,
  );
  expect(commands).toHaveLength(9);
  const dir = newWorkspace();
  try {
    await serverFor(dir);
    const works = async (command: string) => {
      const { out, err, code } = await runAsShown(command, dir);
      expect([command, code, err]).toEqual([command, 0, ""]);
      return out;
    };
    const nextIs = async (text?: string) => {
      const list = JSON.parse(
        await works("atelier hyperagentic list-chains --format json"),
      );
      expect(list.data.chains[0]?.gap?.text).toBe(text);
    };
    const [
      describe,
      discuss,
      needs,
      decide,
      page,
      measure,
      plan,
      result,
      close,
    ] = commands as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    await works('atelier initiative create --title "Payment retries"');
    await nextIs("Problem not described yet");
    await works(describe);
    await nextIs("No discussion yet");
    await works(discuss);
    await nextIs("No accepted decision yet");
    await works(needs);
    await works(decide);
    await nextIs("1 decision to accept");
    // What the user clicks, and what the agent does with the step.
    const events = new InMemoryEventBus();
    const useCases = openAsSam(dir, events, { origin: "browser" });
    const [decision] =
      (await useCases.readSnapshot.getSnapshot()).records.decisions ?? [];
    if (!decision) throw new Error("No decision");
    await useCases.saveRecord.upsertRecord(
      "decisions",
      {
        ...decision.data,
        status: "accepted",
        approval: { kind: "button" },
      },
      decision.id,
    );
    await nextIs("No impact page with a measure yet");
    await works(page);
    await works(measure);
    await nextIs("No steps in the plan yet");
    await works(plan);
    await nextIs("0 of 1 step done");
    await useCases.sendSignal.send({
      tasks: [
        {
          ...{ action: "execute-plan", phase: "plan", message: "Do it" },
          origin: { kind: "plan-step", id: "payment-key" },
        },
      ],
    });
    const work = await useCases.claimTasks.claimNext();
    await useCases.finishTasks.finish({
      taskIds: work?.tasks.map((t) => t.id) ?? [],
      claimId: work?.claimId ?? "",
      result: "done",
      summary: "Built",
    });
    await nextIs("1 of 1 measure without a result");
    await works(result);
    await nextIs(undefined);
    await works(close);
    const [iteration] = await useCases.readContent.listIterations();
    expect(iteration?.artifacts?.chains).toMatchObject([
      {
        problem: "01-problem-brief",
        pages: ["01-problem-brief", "retry-once", "nobody-pays-twice"],
        decisions: [{ title: "One key per payment" }],
        steps: [{ title: "Send a key with each payment" }],
      },
    ]);
  } finally {
    await closeServers();
  }
});
