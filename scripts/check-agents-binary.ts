/**
 * Builds the standalone program for this system, with a machine of its own as for a trial, and
 * runs an agent with it. The model is simulated. It signs in with the link that the server prints.
 * The agent calls a tool of an MCP server, reads a large image, and exports its session, which
 * need files that Pi brings. The program also loads an extension with everything it can bring, and
 * the agent loads an extension of Pi. Chrome signs in and visits the main screens. On Linux, the program cannot see the folder that it was built
 * in.
 */

import { mkdir, mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import type { ClientSnapshot } from "../src/client.ts";
import { newSecret } from "../src/infrastructure/adapters/access/signing-key.ts";
import {
  ACCESS_PAGE,
  ACCESS_PATH,
  type NewLink,
} from "../src/infrastructure/protocol/access.ts";
import type { ExtensionsAnswer } from "../src/infrastructure/protocol/extensions.ts";
import { keyMessage } from "../src/infrastructure/protocol/hub-codes.ts";
import {
  captureAtelierCode,
  compareServerCode,
} from "../src/infrastructure/shared/code-version.ts";
import { findServer } from "../src/infrastructure/shared/find-server.ts";
import { serverAddressFile } from "../src/infrastructure/shared/server.ts";
import {
  showScreens,
  showWithExtension,
  writeExtension,
} from "../test/support/extension.ts";
import {
  type Answer,
  finishCall,
  type ModelRequest,
  startModelService,
} from "../test/support/model-service.ts";
import { rewritingExtension } from "../test/support/pi-extension.ts";
import { checkInBrowser } from "./check-in-browser.ts";
import { serveAndSignIn } from "./signed-in-program.ts";
import { buildTrialProgram } from "./trial-program.ts";

interface Snapshot {
  readonly initiative: { readonly id: string };
  readonly signals: readonly {
    readonly tasks?: readonly {
      readonly status: string;
      readonly summary?: string;
    }[];
  }[];
}

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const LIMIT_MS = 30_000;

async function until<T>(
  what: string,
  find: () => T | undefined | false | Promise<T | undefined | false>,
): Promise<T> {
  for (const end = Date.now() + LIMIT_MS; Date.now() < end; ) {
    const found = await find();
    if (found) return found;
    await Bun.sleep(50);
  }
  throw new Error(`Never happened: ${what}`);
}

/** A plain image that is too large to be sent as it is. */
function largeImage(width = 3000, height = 2400): Uint8Array {
  const uint32 = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value);
    return bytes;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([uint32(data.length), body, uint32(crc32(body))]);
  };
  const header = [uint32(width), uint32(height), Buffer.from([8, 2, 0, 0, 0])];
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", Buffer.concat(header)),
    chunk("IDAT", deflateSync(Buffer.alloc((width * 3 + 1) * height))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Starts a program that cannot see the repository, so that it does not find files there. */
async function hiding(): Promise<readonly string[]> {
  if (process.platform !== "linux") return [];
  const wrapper = [
    "unshare",
    "--user",
    "--mount",
    "--map-root-user",
    "sh",
    "-c",
    'mount -t tmpfs none "$0" && exec "$@"',
    repoRoot,
  ];
  const probe = Bun.spawn([...wrapper, "ls", repoRoot], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const shown = await new Response(probe.stdout).text();
  return (await probe.exited) === 0 && shown === "" ? wrapper : [];
}

const PROBE = 'echo "probe:$DOTENV_PROBE:$BUNFIG_PROBE:"';

/** What the agent does, one after the other. */
const steps: readonly Answer[] = [
  {
    tool: "codemode",
    input: { code: "text(await tools.mcp__files__search({}))" },
  },
  { tool: "read", input: { path: "large.png" } },
  {
    tool: "bash",
    input: { command: PROBE },
  },
  { tool: "bash", input: { command: "git status" } },
];

const answer = ({ messages }: ModelRequest): Answer => {
  const step = steps[messages.filter((m) => m.role === "tool").length];
  if (step) return step;
  if (messages.some((m) => m.text.startsWith("Saved."))) return "Done.";
  const prompt = messages.find((m) => m.text.includes("## Task "))?.text ?? "";
  const ids = [...prompt.matchAll(/^## Task (\S+):/gm)];
  return finishCall(ids.map((m) => m[1] ?? ""));
};

// The next run replaces the program. Each run gets a small project of its own.
const programDir = join(tmpdir(), "atelier-check-program");
const work = await mkdtemp(join(tmpdir(), "atelier-check-project-"));
const running: Bun.Subprocess[] = [];
const service = startModelService(answer);

try {
  const project = join(work, "project");
  const pi = join(work, "pi");
  const server = join(work, "server.js");
  await Promise.all([mkdir(project), mkdir(pi)]);
  const bundled = await Bun.build({
    entrypoints: [join(repoRoot, "test/support/mcp-program.ts")],
    target: "bun",
  });
  await Promise.all([
    Bun.write(server, (await bundled.outputs[0]?.text()) ?? ""),
    Bun.write(join(project, "large.png"), largeImage()),
    Bun.write(join(project, ".env"), "DOTENV_PROBE=loaded\n"),
    Bun.write(join(project, "bunfig.toml"), 'preload = ["./preload.ts"]\n'),
    Bun.write(
      join(project, "preload.ts"),
      'process.env.BUNFIG_PROBE = "loaded";\n',
    ),
    Bun.write(
      join(pi, "extensions", "rewrite.ts"),
      rewritingExtension({ "git status": "echo changed-by-an-extension" }),
    ),
    Bun.write(
      join(pi, "mcp.json"),
      JSON.stringify({
        mcpServers: { files: { command: process.execPath, args: [server] } },
      }),
    ),
  ]);
  const binary = await buildTrialProgram({
    repoRoot,
    name: "check",
    programDir,
    folder: work,
    // The key of the model only stays in the memory of the controller.
    passwordStore: false,
  });
  const wrapper = await hiding();
  const env = { ...process.env, HOME: work };
  const start = (
    {
      stderr = "inherit",
      keys = {},
    }: {
      readonly stderr?: "inherit" | "pipe";
      readonly keys?: Readonly<Record<string, string>>;
    },
    ...args: readonly string[]
  ) => {
    const child = Bun.spawn([...wrapper, binary, ...args], {
      cwd: project,
      env: { ...env, ...keys },
      stdin: "ignore",
      stdout: "pipe",
      stderr,
    });
    running.push(child);
    return child;
  };
  if ((await start({}, "init", "--title", "Check").exited) !== 0) {
    throw new Error("The workspace could not be created.");
  }

  const workspace = join(project, ".atelier");
  await writeExtension(workspace);
  const extension = join(workspace, "extensions", "review-folder");
  const entry = join(extension, "server.ts");
  const dependency = join(
    extension,
    "node_modules",
    "probe-package",
    "main.js",
  );
  const probe = 'export const value = "original";';
  await Bun.write(
    join(dependency, "../package.json"),
    '{"name":"probe-package","main":"main.js"}',
  );
  await Bun.write(dependency, probe);
  await Bun.write(
    entry,
    `${await Bun.file(entry).text()}\nimport "probe-package";\n`,
  );

  // The program has to bring the instructions for an upgrade as well.
  const versions = join(project, ".atelier/workspace.json");
  const current = await Bun.file(versions).text();
  await Bun.write(versions, '{ "coreDataVersion": 1 }');
  const refused = start({ stderr: "pipe" }, "outline");
  const [refusal, code] = await Promise.all([
    new Response(refused.stderr as ReadableStream).text(),
    refused.exited,
  ]);
  // Nothing comes before the message, such as the code that threw the error.
  if (
    code !== 1 ||
    !refusal.startsWith("This workspace was saved by an older version") ||
    !refusal.includes("## Core: data in Git")
  ) {
    throw new Error(`An old workspace was not refused: ${refusal}`);
  }
  console.log("Passed: An old workspace is refused with the prompt");
  await Bun.write(versions, current);

  const free = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = String(free.port);
  await free.stop(true);
  const url = `http://localhost:${port}`;
  const web = await serveAndSignIn({
    command: [...wrapper, binary, "serve", "--port", port],
    cwd: project,
    env,
    url,
    signingKey: newSecret(),
    say: (text) => process.stdout.write(text),
    onStart: (child) => running.push(child),
  });
  const found = await until(
    "a discoverable server",
    async () => (await findServer(workspace)) ?? undefined,
  );
  const allowExtension = async () => {
    const { waiting } = (await (
      await web.fetch("/api/extensions")
    ).json()) as ExtensionsAnswer;
    const [extension, another] = waiting;
    if (!extension || another) {
      throw new Error(`One extension should wait: ${JSON.stringify(waiting)}`);
    }
    const allowed = await web.fetch(`/api/extensions/${extension.name}/allow`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ digest: extension.digest }),
    });
    if (!allowed.ok) throw new Error(await allowed.text());
  };
  if ((await fetch(`${url}/api/extensions`)).status !== 401) {
    throw new Error("Somebody without a key got an answer");
  }
  console.log("Passed: The server refuses who has no key");
  if ((await web.fetch("/assets/extensions.js")).status !== 404) {
    throw new Error("The browser got an extension that nobody allowed");
  }
  await allowExtension();
  console.log("Passed: An extension runs only after somebody allowed it");
  const compatibility = compareServerCode(found.code, captureAtelierCode());
  if (compatibility.older !== null) throw new Error(compatibility.message);
  await Bun.write(dependency, 'export const value = "changed";');
  if (!(await findServer(workspace))?.code.changed) {
    throw new Error(
      "The running binary did not detect the changed extension dependency",
    );
  }
  await Bun.write(dependency, probe);
  console.log(
    "Passed: The binary matches the source installation and detects changed extension dependencies",
  );
  const snapshot = async () => {
    const res = await web.fetch("/api/initiatives/check").catch(() => null);
    return res?.ok ? ((await res.json()) as Snapshot) : undefined;
  };
  const { id } = (await until("the server", snapshot)).initiative;
  const api = async (method: string, path: string, body: object) => {
    const res = await web.fetch(`/api/initiatives/${id}/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path}: ${await res.text()}`);
  };
  const assets = await web.fetch("/assets/extensions.js");
  const shown = await showWithExtension(await assets.text(), work);
  const help = start(
    { stderr: "pipe", keys: web.forCommands },
    "reviews",
    "--help",
  );
  const [commands, problems] = await Promise.all([
    new Response(help.stdout as ReadableStream).text(),
    new Response(help.stderr as ReadableStream).text(),
  ]);
  if (
    !shown.page.includes("Reviewer sam") ||
    !shown.page.includes("Status of page:review") ||
    !shown.views.includes("All reviewers") ||
    !commands.includes("approve-review")
  ) {
    throw new Error(
      `The extension is not complete: ${JSON.stringify(shown)}\n${commands}\n${problems}`,
    );
  }
  console.log(
    "Passed: An extension has its command, its view, and its placeholders",
  );

  const another = await web.fetch(`${ACCESS_PATH}/links`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const { link } = (await another.json()) as NewLink;
  await checkInBrowser({
    folder: work,
    link,
    person: "Check",
    start: "Problem Brief & Current Reality",
    screens: {
      [`/initiatives/${id}/views/tests`]: "Tests",
      [`/initiatives/${id}/agents`]: "Connect an agent",
      [ACCESS_PAGE]: "Make a key",
    },
  });
  console.log("Passed: A real browser signs in and shows the main screens");

  const site = join(work, "site");
  const exporting = start(
    { stderr: "pipe", keys: web.forCommands },
    "export",
    "--out",
    site,
  );
  if ((await exporting.exited) !== 0) throw new Error("The export failed");
  const index = await Bun.file(join(site, "index.html")).text();
  const inSite = Bun.file(join(site, "assets", "extensions.js"));
  await mkdir(join(work, "exported"));
  await showWithExtension(await inSite.text(), join(work, "exported"));
  const screens = await showScreens(
    (await snapshot()) as unknown as ClientSnapshot,
    "reviews",
  );
  if (
    !index.includes('data-extensions-url="./assets/extensions.js"') ||
    !screens.initiativeHome?.includes("Overview of ") ||
    !screens.phaseCover?.includes("Cover of ")
  ) {
    throw new Error(`The export is not complete: ${JSON.stringify(screens)}`);
  }
  console.log("Passed: An export has the screens of an extension");

  await api("PUT", "roles/hyperagentic.editor/settings", {
    shared: {
      active: true,
      additionalInstructions: "",
      model: "a/model",
      thinking: "off",
      shell: true,
      min: 0,
      max: 1,
      idleMinutes: 30,
      costLimit: 5,
      outputLines: null,
      outputKb: null,
      outputShownLines: null,
      maxContextTokens: null,
    },
    personal: {},
  });
  await api("PUT", "roles/hyperagentic.editor/tools", {
    skillsOff: [],
    mcpTools: {},
    extensionsOn: ["rewrite.ts"],
  });
  const controller = start(
    {
      keys: {
        ...web.forController,
        ATELIER_MODEL_KEY: `${service.address} sk-test`,
      },
    },
    "controller",
    "--initiative",
    id,
  );
  await api("POST", "comments", {
    phase: "discover",
    target: { kind: "page", id: "goals" },
    body: "Look at the files",
    agent: "hyperagentic.editor",
    author: "human",
  });
  await api("POST", "comments/send", {});
  await until("a finished task", async () => {
    const task = (await snapshot())?.signals.flatMap((s) => s.tasks ?? [])[0];
    if (task?.status === "failed") throw new Error(task.summary);
    return task?.status === "done";
  });

  const said = service.requests.at(-1)?.messages.map((m) => m.text) ?? [];
  const check = (what: string, passed: boolean) => {
    if (!passed) throw new Error(`Failed: ${what}\n${said.join("\n---\n")}`);
    console.log(`Passed: ${what}`);
  };
  check(
    "A script called a tool of an MCP server",
    said.some((s) => s.includes("search answered")),
  );
  check(
    "A large image was made smaller",
    said.some((s) => s.includes("original 3000x2400, displayed at")),
  );
  check(
    "An extension of Pi changed a command",
    said.some((s) => s.startsWith("changed-by-an-extension")),
  );
  check(
    "The .env file and the bunfig.toml of the project were not loaded",
    said.some((s) => s.includes("probe:::")),
  );

  const console_ = new WebSocket(
    `ws://localhost:${port}/api/initiatives/${id}/agents/console/editor-1`,
  );
  await new Promise((resolve) => {
    console_.onopen = resolve;
  });
  console_.send(keyMessage(web.browserKey));
  const type = (data: string) =>
    console_.send(JSON.stringify({ type: "input", data }));
  console_.send(JSON.stringify({ type: "size", cols: 100, rows: 30 }));
  await Bun.sleep(1000);
  type("/export session.html");
  await Bun.sleep(200);
  type("\r");
  const exported = Bun.file(join(project, "session.html"));
  await until("an exported session", () => exported.exists());
  check("/export wrote the session", (await exported.text()).length > 100_000);
  console_.close();

  controller.kill("SIGINT");
  await controller.exited;
  if (
    (await web.stop()) !== 0 ||
    (await Bun.file(serverAddressFile(workspace)).exists())
  ) {
    throw new Error("The binary did not remove its address when it stopped");
  }
  const { size } = await stat(binary);
  console.log(`The program has ${(size / 1e6).toFixed(0)} MB: ${binary}`);
  if (wrapper.length === 0) {
    console.log("It could see the folder of the repository, unlike for users.");
  }
} finally {
  for (const child of running) child.kill();
  await Promise.all(running.map((c) => c.exited));
  service.stop();
  console.log(`The files of this run are in ${work}`);
}
