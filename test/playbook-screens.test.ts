import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type ClientSnapshot,
  type PlaybookClient,
  registerPlaybookClient,
} from "../src/client.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { createLiveClientAssets } from "../src/infrastructure/web-server/client-assets.ts";
import { buildStaticSite } from "../src/infrastructure/web-server/static-export.ts";
import { MissingScreen } from "../src/infrastructure/web-ui/extending/MissingScreen.tsx";
import {
  allowExtensions,
  MACHINE,
  testApprovals,
} from "./support/allowed-extensions.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";
import example from "./support/example-playbook/client.tsx";
import { showScreens, writeExamplePlaybook } from "./support/extension.ts";
import { testDisk } from "./support/memory-disk.ts";
import { newWorkspace, repositoryOf, savedFile } from "./support/workspace.ts";

const ROOT = join(import.meta.dir, "..");
let dir: string;
let useCases: UseCases;

beforeAll(async () => {
  dir = newWorkspace();
  await writeExamplePlaybook(dir);
  await allowExtensions(dir);
  useCases = createTestUseCases(repositoryOf(dir), new InMemoryEventBus());
  await useCases.manageInitiatives.createInitiative({
    title: "Weekly <meeting>",
    playbookId: "meeting-notes",
  });
});

test("the guide has the files of the example as they are tested here", async () => {
  const guide = await Bun.file(
    join(ROOT, "docs/user/how-to/extend-atelier.md"),
  ).text();
  for (const [name, language] of [
    ["playbook.yaml", "yaml"],
    ["client.tsx", "tsx"],
  ]) {
    const file = Bun.file(
      join(import.meta.dir, "support/example-playbook", name ?? ""),
    );
    expect(guide).toContain(`\`\`\`${language}\n${await file.text()}\`\`\`\n`);
  }
});

test("the example shows its three screens", async () => {
  const id = "meeting-notes";
  registerPlaybookClient({ id, playbookId: id }, example);
  const snapshot =
    (await useCases.readSnapshot.getSnapshot()) as unknown as ClientSnapshot;
  const screens = await showScreens(snapshot);
  expect(screens.initiativeHome).toContain("Weekly &lt;meeting&gt;");
  expect(screens.initiativeHome).toContain("Follow up");
  expect(screens.phaseCover).toContain("Write one page for each topic.");
  expect(screens.phaseCover).toContain("What we want to decide.");
  expect(screens.impactView).toContain("Up to date");
});

/** Texts of the example, which have to be in the code for the browser. */
const TEXTS = ["Did the meetings help?", "New page"];

test("the web app and an export have the code of the example", async () => {
  const live = await createLiveClientAssets(
    {
      workspaceDir: dir,
      selfDev: false,
      approvals: testApprovals(dir),
      clientDir: MACHINE.clientDir,
    },
    new InMemoryEventBus(),
    undefined,
    testDisk,
  );
  live.close();
  const site = await buildStaticSite({
    useCases,
    workspaceDir: dir,
    approvals: testApprovals(dir),
    machine: MACHINE,
  });
  const codes = [
    (await live.assets.extensions())?.js,
    site["assets/extensions.js"],
  ];
  for (const code of codes) {
    for (const text of TEXTS) expect(code).toContain(text);
  }
  expect(site["index.html"]).toContain(
    "<title>Weekly &lt;meeting&gt; — Software Atelier",
  );
});

test("an export stops if the code of an extension cannot be built", async () => {
  await savedFile(dir, "extensions/broken/client.tsx").write(
    'import "./nowhere.ts";',
  );
  const approvals = await allowExtensions(dir);
  await expect(
    buildStaticSite({
      useCases,
      workspaceDir: dir,
      approvals,
      machine: MACHINE,
    }),
  ).rejects.toThrow("./nowhere.ts");
  await testDisk.removeTree(join(dir, "extensions/broken"));
});

test("a Playbook does not compile without all three screens", () => {
  const screen = () => null;
  const complete: PlaybookClient = {
    views: { initiativeHome: screen, phaseCover: screen, impactView: screen },
  };
  const incomplete: PlaybookClient = {
    // @ts-expect-error The cover of a phase is missing.
    views: { initiativeHome: screen, impactView: screen },
  };
  expect(complete).not.toEqual(incomplete);
});

test("a missing screen names itself and the Playbook", async () => {
  const { playbook } = await useCases.readSnapshot.getSnapshot();
  const shown = renderToStaticMarkup(
    createElement(MissingScreen, { playbook, screen: "phaseCover" }),
  );
  expect(shown).toContain("Meeting notes");
  expect(shown).toContain("cover of a phase");
  expect(shown).toContain("phaseCover");
});
