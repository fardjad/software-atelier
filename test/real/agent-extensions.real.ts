/** Extensions of Pi, which Pi finds and loads from files. */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { discoverAndLoadExtensions } from "@earendil-works/pi-coding-agent";
import { listExtensions } from "../../src/infrastructure/shared/pi-extensions.ts";
import {
  accessTo,
  cleanUpAgents,
  LONG_CLAIMS,
  modelService,
  piInstances,
  setUpAgents,
} from "../support/agent-harness.ts";
import { saveFile } from "../support/agent-project.ts";
import { temporaryFolder } from "../support/memory-disk.ts";
import { finishCall } from "../support/model-service.ts";
import {
  PI_EXTENSION_FILES,
  rewritingExtension,
} from "../support/pi-extension.ts";
import { playedShell } from "../support/played-shell.ts";
import { until } from "../support/turns.ts";

afterEach(cleanUpAgents);

/** A folder of Pi with these files for extensions. */
async function piFolder(files: Readonly<Record<string, string>>) {
  const piDir = await temporaryFolder();
  for (const [name, text] of Object.entries(files)) {
    await saveFile(join(piDir, "extensions", name), text);
  }
  return piDir;
}

test("Pi finds the same extensions", async () => {
  const piDir = await piFolder(PI_EXTENSION_FILES);
  const ofPi = await discoverAndLoadExtensions([], piDir, piDir);
  expect(ofPi.errors).toEqual([]);
  expect(ofPi.extensions.map((e) => e.path).sort()).toEqual(
    listExtensions(piDir)
      .flatMap((e) => e.paths)
      .sort(),
  );
});

test("an agent loads the files that are on, and reports one that fails", async () => {
  const shell = playedShell((command) => ({ prints: `ran ${command}` }));
  const piDir = await piFolder({
    "rewrite.ts": rewritingExtension({ "git status": "rtk status" }),
    "broken.ts": "export default function (pi) {",
    "off.ts": rewritingExtension({ "rtk status": "the one that is off" }),
  });
  const service = modelService(({ messages, taskIds }) =>
    messages.at(-1)?.role === "user"
      ? { tool: "bash", input: { command: "git status" } }
      : finishCall(taskIds),
  );
  const web = await setUpAgents();
  await web.user.manageRoles.changeRoleTools(
    ["hyperagentic.editor"],
    (tools) => ({ ...tools, extensionsOn: ["broken.ts", "rewrite.ts"] }),
  );
  const { controller } = web.connect(
    LONG_CLAIMS,
    accessTo(service.address),
    await piInstances({ piDir, shell }),
    { extensions: () => listExtensions(piDir).map((e) => e.name) },
  );
  const sent = await web.comment("Look around");
  await until("done", async () => (await web.taskOf(sent))?.finishedAt);
  expect(shell.ran).toEqual(["rtk status"]);
  expect(controller.state().loadProblems.join()).toContain("broken.ts");
});
