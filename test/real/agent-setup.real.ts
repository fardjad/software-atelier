/** What Pi itself finds in the files of a project, which other tests play. */
import { afterEach, expect, test } from "bun:test";
import { cleanUpAgents } from "../support/agent-harness.ts";
import { startWithSetup, trustProject } from "../support/agent-project.ts";
import { finishCall } from "../support/model-service.ts";
import { LIMIT_MS } from "../support/patience.ts";

afterEach(cleanUpAgents);

test(
  "an agent gets the instructions of the project, and its skills once it is trusted",
  async () => {
    const web = await startWithSetup(
      ({ taskIds }) => finishCall(taskIds),
      {},
      false,
    );
    const prompt = async (n: number) => {
      await web.done("Go on");
      return web.service.requests[n]?.system;
    };
    const before = await prompt(0);
    expect(before).toContain("Write short sentences.");
    expect(before).toContain("About mine");
    expect(before).toContain("About pis");
    expect(before).not.toContain("About ours");
    await trustProject(web.dir);
    const tab = await web.watch();
    tab.act({ type: "trust-project", trusted: true });
    const after = await prompt(1);
    expect(after).toContain("About ours");
  },
  LIMIT_MS,
);
