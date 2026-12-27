import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlaybookRegistry } from "./application/playbook-registry.ts";
import {
  type AgentContribution,
  autoAgentFor,
  type PlaybookBundle,
} from "./model/index.ts";
import {
  BUILTIN_PLAYBOOK_BUNDLES,
  HYPERAGENTIC_PLAYBOOK_BUNDLE,
} from "./playbooks/index.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const PLAYBOOK = HYPERAGENTIC_PLAYBOOK_BUNDLE.manifest.id;

/** An extension of the Playbook that brings agents. */
const extension = (
  id: string,
  agents: AgentContribution,
  extendsPlaybookId: string | undefined = PLAYBOOK,
): PlaybookBundle => ({
  manifest: {
    id,
    name: id,
    description: "",
    version: "1.0.0",
    phases: [],
    templates: [],
    source: "custom",
    ...(extendsPlaybookId ? { extendsPlaybookId } : {}),
  },
  collections: [],
  agents,
});

const translator = {
  id: "translator",
  name: "Translator",
  work: "Translations",
  capabilities: ["translate"],
  systemInstructions: "Translate.",
};
const translate = {
  id: "translate",
  description: "Translate pages",
  editsProjectFiles: false,
};

async function cli(dir: string, ...args: string[]) {
  const run = Bun.spawn(
    [
      "bun",
      "run",
      join(import.meta.dir, "bin.ts"),
      ...args,
      "--workspace",
      dir,
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  return { out, err, code };
}

describe("agents of an initiative", () => {
  test("come from Core and the Playbook", () => {
    const registry = new PlaybookRegistry(BUILTIN_PLAYBOOK_BUNDLES);
    const catalog = registry.agents(PLAYBOOK);
    expect(catalog.agents.map((a) => a.id)).toEqual([
      "assistant",
      "architect",
      "scout",
      "editor",
      "implementer",
      "reviewer",
    ]);
    for (const agent of catalog.agents) {
      expect(agent.systemInstructions).not.toBe("");
    }
    expect(
      catalog.capabilities.filter((c) => c.editsProjectFiles).map((c) => c.id),
    ).toEqual(["implement", "implement-hard"]);
    // A Playbook without agents still has the assistant.
    expect(registry.agents("other").agents.map((a) => a.id)).toEqual([
      "assistant",
    ]);
  });

  test("get the requests that the fixed rules say", () => {
    const catalog = new PlaybookRegistry(BUILTIN_PLAYBOOK_BUNDLES).agents(
      PLAYBOOK,
    );
    expect(
      [
        "comment",
        "batch-comments",
        "self-dev-edit",
        "grill",
        "answer-question",
        "fetch-source",
        "something-else",
      ].map((action) => autoAgentFor(catalog, action)),
    ).toEqual([
      "editor",
      "editor",
      "implementer",
      "architect",
      "architect",
      "scout",
      "assistant",
    ]);
  });

  test("can come from an extension of the Playbook", () => {
    const registry = new PlaybookRegistry(BUILTIN_PLAYBOOK_BUNDLES);
    const bundle = extension("translations", {
      capabilities: [translate],
      agents: [translator],
      auto: { translate: "translator" },
    });
    registry.register(bundle);
    // Registering it again replaces it.
    registry.register(bundle);
    const catalog = registry.agents(PLAYBOOK);
    expect(catalog.agents.at(-1)).toEqual(translator);
    expect(autoAgentFor(catalog, "translate")).toBe("translator");
    expect(registry.agents("other").agents).toHaveLength(1);
  });

  test.each<[string, AgentContribution, string]>([
    [
      "a taken name",
      { agents: [{ ...translator, id: "editor", capabilities: ["author"] }] },
      'There is already an agent named "editor".',
    ],
    [
      "an unknown capability",
      { agents: [translator] },
      'has the unknown capability "translate"',
    ],
    [
      "a rule that exists",
      { auto: { comment: "assistant" } },
      'There is already a rule for "comment".',
    ],
    [
      "a rule for an unknown agent",
      { auto: { translate: "nobody" } },
      'names the unknown agent "nobody"',
    ],
    [
      "limits that contradict each other",
      {
        capabilities: [translate],
        agents: [{ ...translator, defaults: { min: 2 } }],
      },
      "needs a maximum",
    ],
  ])("refuse %s", (_name, agents, message) => {
    const registry = new PlaybookRegistry(BUILTIN_PLAYBOOK_BUNDLES);
    expect(() => registry.register(extension("bad", agents))).toThrow(message);
    expect(registry.agents(PLAYBOOK).agents).toHaveLength(6);
  });

  test("are listed by the CLI, with those of an extension", async () => {
    const dir = await mkdtemp(join(tmpdir(), "atelier-agents-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    await mkdir(join(dir, "extensions", "translations"), { recursive: true });
    await Bun.write(
      join(dir, "extensions", "translations", "server.js"),
      `export const playbookBundle = ${JSON.stringify(
        extension("translations", {
          capabilities: [translate],
          agents: [translator],
        }),
      )};`,
    );
    const text = await cli(dir, "agents", "list");
    expect(text.err).toBe("");
    expect(text.out.trim().split("\n")).toHaveLength(7);
    expect(text.out).toContain("translator (translate): Translations");
    const json = await cli(dir, "agents", "list", "--format", "json");
    expect(JSON.parse(json.out).agents[0].id).toBe("assistant");
  }, 20_000);
});
