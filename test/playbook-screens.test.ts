import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AtelierService } from "../src/application/atelier-service.ts";
import type { ClientSnapshot, PlaybookClient } from "../src/client.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { buildStandaloneExtensions } from "../src/infrastructure/adapters/extensions/standalone-extension-builder.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { createLiveClientAssets } from "../src/infrastructure/web-server/client-assets.ts";
import { exportStaticSite } from "../src/infrastructure/web-server/static-export.ts";
import { MissingScreen } from "../src/infrastructure/web-ui/extending/MissingScreen.tsx";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import {
  showScreens,
  showWithExtension,
  writeExamplePlaybook,
} from "./support/extension.ts";

const ROOT = join(import.meta.dir, "..");
let dir: string;
let service: AtelierService;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "atelier-screens-"));
  await writeExamplePlaybook(dir);
  const events = new InMemoryEventBus();
  service = new AtelierService(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    events,
    { playbooks: EMBEDDED_PLAYBOOK_BUNDLES },
  );
  await service.createInitiative({
    title: "Weekly <meeting>",
    playbookId: "meeting-notes",
  });
  await service.saveImpact({
    summary: "",
    recordedMeasures: [
      {
        id: "short",
        name: "Shorter meetings",
        target: "30 minutes",
        observed: "",
        status: "pending",
      },
    ],
  });
});
afterAll(() => rm(dir, { recursive: true, force: true }));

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
  const css = (name: string) =>
    Bun.file(Bun.resolveSync(`tailwindcss/${name}.css`, ROOT)).text();
  const built = await buildStandaloneExtensions({
    workspaceDir: dir,
    tailwindThemeCss: await css("theme"),
    tailwindUtilitiesCss: await css("utilities"),
  });
  await showWithExtension(built?.js ?? "", dir);
  const snapshot = (await service.getSnapshot()) as unknown as ClientSnapshot;
  const screens = await showScreens(snapshot);
  expect(screens.initiativeHome).toContain("Weekly &lt;meeting&gt;");
  expect(screens.initiativeHome).toContain("Follow up");
  expect(screens.phaseCover).toContain("Write one page for each topic.");
  expect(screens.phaseCover).toContain("What we want to decide.");
  expect(screens.impactView).toContain("Shorter meetings");
});

/** Texts of the example, which have to be in the code for the browser. */
const TEXTS = ["Did the meetings help?", "New page"];

test("the web app and an export have the code of the example", async () => {
  const live = await createLiveClientAssets(
    { workspaceDir: dir, selfDev: false },
    new InMemoryEventBus(),
  );
  live.close();
  const site = join(dir, "site");
  await exportStaticSite({ service, workspaceDir: dir, outDir: site });
  for (const folder of [live.assets.dir, join(site, "assets")]) {
    const code = await Bun.file(join(folder, "client.js")).text();
    for (const text of TEXTS) expect(code).toContain(text);
  }
  const index = await Bun.file(join(site, "index.html")).text();
  expect(index).toContain("<title>Weekly &lt;meeting&gt; — Software Atelier");
}, 30_000);

test("an export stops if the code of an extension cannot be built", async () => {
  const broken = join(dir, "extensions/broken/client.tsx");
  await Bun.write(broken, 'import "./nowhere.ts";');
  await expect(
    exportStaticSite({
      service,
      workspaceDir: dir,
      outDir: join(dir, "broken-site"),
    }),
  ).rejects.toThrow();
  await rm(join(dir, "extensions/broken"), { recursive: true });
}, 30_000);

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
  const { playbook } = await service.getSnapshot();
  const shown = renderToStaticMarkup(
    createElement(MissingScreen, { playbook, screen: "phaseCover" }),
  );
  expect(shown).toContain("Meeting notes");
  expect(shown).toContain("cover of a phase");
  expect(shown).toContain("phaseCover");
});
