/** An agent with instructions, skills, and MCP servers, from the project and from the user. */
import { dirname, join } from "node:path";
import { needsTrust } from "../../src/infrastructure/adapters/project-trust.ts";
import type { RoleSettings } from "../../src/model/index.ts";
import {
  accessTo,
  cleanups,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
} from "./agent-harness.ts";
import { startMcpServer } from "./mcp-server.ts";
import { temporaryFolder, testDisk } from "./memory-disk.ts";
import type { Answer, ModelRequest } from "./model-service.ts";
import { playedShell } from "./played-shell.ts";
import { signInTo } from "./signed-in.ts";
import { until } from "./turns.ts";

/** As Sam does in the browser. */
export async function trustProject(dir: string): Promise<void> {
  const { access, admin } = await signInTo(dir);
  await access.trustProject.answer(admin.key.id, true);
}

export const skill = (name: string) =>
  `---\nname: ${name}\ndescription: About ${name}\n---\nDo ${name}.\n`;

/** A file of the project or of the user, with the folders above it. */
export async function saveFile(path: string, text: string): Promise<void> {
  await testDisk.makeFolder(dirname(path));
  await testDisk.write(path, text);
}

const mcpServer = (exposure = "direct") => {
  const server = startMcpServer();
  cleanups.push(() => server.stop());
  return { url: server.url, exposure };
};

/** Makes a folder the top of a project, as Git does. */
export const makeProject = (folder: string) =>
  testDisk.makeFolder(join(folder, ".git"));

export async function startWithSetup(
  answer: (request: ModelRequest) => Answer,
  settings: Partial<RoleSettings> = {},
  trusted = true,
) {
  const home = await temporaryFolder();
  const service = modelService(answer);
  const web = await setUpAgents();
  const { project } = web;
  /** How the model reaches the tools of the server that the user has. */
  const setServer = (exposure: string) =>
    saveFile(
      join(home, ".pi/agent/mcp.json"),
      JSON.stringify({ mcpServers: { wiki: mcpServer(exposure) } }),
    );
  await makeProject(project);
  const shell = playedShell(() => ({ prints: "ran" }));
  await Promise.all([
    saveFile(join(project, "AGENTS.md"), "Write short sentences."),
    saveFile(join(project, ".agents/skills/ours/SKILL.md"), skill("ours")),
    saveFile(
      join(project, ".pi/mcp.json"),
      JSON.stringify({ mcpServers: { theirs: mcpServer() } }),
    ),
    saveFile(join(home, ".agents/skills/mine/SKILL.md"), skill("mine")),
    saveFile(join(home, ".pi/agent/skills/pis/SKILL.md"), skill("pis")),
    setServer("direct"),
    saveFile(join(project, ".env"), "SECRET_NAME=from-dotenv\n"),
    saveFile(join(project, "notes.txt"), "SECRET_NAME is in the vault\n"),
  ]);
  await web.user.manageRoles.changeSharedSettings(
    ["hyperagentic.editor"],
    () => settings,
  );
  if (trusted) await trustProject(web.dir);
  const asked: string[] = [];
  const connected = web.connect(
    SLOWER,
    accessTo(service.address),
    await piInstances({ home, shell }),
    {
      needsTrust: ({ cwd }) => needsTrust(cwd, testDisk),
      askForTrust: (project) => asked.push(project),
    },
  );
  await until("trust", () => connected.controller.state().trust);
  const done = async (body: string) => {
    const sent = await web.comment(body);
    await until("done", async () => (await web.taskOf(sent))?.finishedAt);
    return web.taskOf(sent);
  };
  return {
    ...web,
    ...connected,
    service,
    shell,
    home,
    asked,
    setServer,
    done,
  };
}
