/** A server for a temporary workspace, which the commands of a test go through. */
import { join } from "node:path";
import type { IssuedKey } from "../../src/application/access/index.ts";
import { GitChangeTracker } from "../../src/infrastructure/adapters/changes/git-change-tracker.ts";
import type { EventBus } from "../../src/infrastructure/adapters/events/event-bus.ts";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { MermaidDiagramValidator } from "../../src/infrastructure/adapters/validation/mermaid-diagram-validator.ts";
import { createUseCases } from "../../src/infrastructure/shared/atelier.ts";
import { extensionApprovals } from "../../src/infrastructure/shared/extension-approvals.ts";
import type { Timers } from "../../src/infrastructure/shared/timers.ts";
import { ExtensionHost } from "../../src/infrastructure/web-server/extension-host.ts";
import type { LoginPlace } from "../../src/infrastructure/web-server/gate.ts";
import {
  createAppWithExtensions,
  startServer,
} from "../../src/infrastructure/web-server/server.ts";
import type { Limits, PlaybookBundle, Signal } from "../../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { signInAsYou, swap, testMachine } from "./access.ts";
import {
  allowExtensions,
  MACHINE,
  testExtensionHost,
} from "./allowed-extensions.ts";
import { createTestUseCases, type UseCases } from "./atelier.ts";
import { testDisk } from "./memory-disk.ts";
import { canStartPrograms } from "./no-programs.ts";
import { appAsSam, fetchAsSam, signInTo, withoutSam } from "./signed-in.ts";
import { testTimers } from "./timers.ts";
import { isInMemory, keepInMemory, repositoryOf } from "./workspace.ts";

type Server = Awaited<ReturnType<typeof startServer>>;
type TrackCode = NonNullable<Parameters<typeof startServer>[0]["trackCode"]>;

/** For all tests that do not change code, because looking at hundreds of files takes time. */
const sameCode: TrackCode = (_workspace, { folder, version }) => ({
  addExtension: () => {},
  captureImports: () => {},
  captureSoon: () => {},
  status: () => ({ folder, version, files: {}, changed: false }),
  close: () => {},
});
/** Whether the code of extensions counts, whose next server has to be another process. */
const tracking = (workspaceDir: string): { readonly trackCode?: TrackCode } =>
  testDisk.isFolder(join(workspaceDir, "extensions"))
    ? {}
    : { trackCode: sameCode };

/** In memory, a server waits only when a test moves the time. */
const ownTimers = () => (canStartPrograms() ? {} : { timers: testTimers() });

/** A server, and what Sam sends to it in a browser. */
export type ServerOfSam = Server & {
  readonly fetch: (path: string | URL, init?: RequestInit) => Promise<Response>;
};

const running = new Map<string, Promise<ServerOfSam>>();

/**
 * Starts the server of a workspace in this process, on a free port, as `atelier serve` sets it
 * up. Sam is signed in there as an admin, and so are the commands from `testProgram`. It allows the
 * extensions that are there. A workspace that has one already keeps it. The test must not run a
 * command with `spawnSync`, which would stop the server from answering.
 */
export async function serverFor(
  workspaceDir: string,
  playbooks: readonly PlaybookBundle[] = EMBEDDED_PLAYBOOK_BUNDLES,
): Promise<ServerOfSam> {
  const key = await testDisk.realPath(workspaceDir);
  let web = running.get(key);
  if (!web) {
    web = startSignedIn(workspaceDir, playbooks);
    running.set(key, web);
  }
  return web;
}

const startSignedIn = async (
  workspaceDir: string,
  playbooks: readonly PlaybookBundle[],
): Promise<ServerOfSam> =>
  ofSam(workspaceDir, await start(workspaceDir, playbooks));

async function ofSam(workspaceDir: string, web: Server): Promise<ServerOfSam> {
  await signInTo(workspaceDir);
  return {
    ...web,
    fetch: (path, init) =>
      fetchAsSam(workspaceDir, new URL(path, web.server.url), init),
  };
}

/** The server of use cases that a test made itself. It allows no extension. */
export const startServerOfSam = async (
  options: Parameters<typeof startServer>[0] & { readonly useCases: UseCases },
): Promise<ServerOfSam> =>
  ofSam(
    options.workspaceDir,
    await startServer({
      login: MACHINE,
      ...ownTimers(),
      ...tracking(options.workspaceDir),
      ...(options.extensions
        ? {}
        : {
            extensionHost: testExtensionHost(
              options.workspaceDir,
              withoutSam(options.useCases),
            ),
          }),
      ...options,
      useCases: withoutSam(options.useCases),
    }),
  );

/** The same without a port. A test calls its routes with `app.request`, as Sam in a browser. */
export async function appOfSam(
  options: Parameters<typeof createAppWithExtensions>[0] & {
    readonly useCases: UseCases;
  },
) {
  const { workspaceDir } = options;
  const useCases = withoutSam(options.useCases);
  const { app, ...rest } = await createAppWithExtensions({
    login: MACHINE,
    ...(options.extensions
      ? {}
      : { extensionHost: testExtensionHost(workspaceDir, useCases) }),
    ...options,
    useCases,
  });
  return { ...rest, app: await appAsSam(workspaceDir, app) };
}

async function start(
  workspaceDir: string,
  playbooks: readonly PlaybookBundle[],
  login: LoginPlace = MACHINE,
  more: Pick<
    Parameters<typeof startServer>[0],
    "onNewSigningKey" | "publicAddress" | "listenAddress" | "timers"
  > & { readonly events?: EventBus } = {},
): Promise<Server> {
  const repo = repositoryOf(workspaceDir, playbooks);
  const { events = new InMemoryEventBus() } = more;
  const useCases = createUseCases(repo, events, {
    diagramValidator: new MermaidDiagramValidator(),
    playbooks,
    origin: "browser",
    // Git only sees what is on the disk.
    ...(isInMemory(workspaceDir)
      ? {}
      : { changes: new GitChangeTracker(workspaceDir, repo) }),
  });
  await allowExtensions(workspaceDir);
  return startServer({
    ...ownTimers(),
    ...tracking(workspaceDir),
    extensionHost: new ExtensionHost({
      workspaceDir,
      useCases,
      approvals: extensionApprovals(workspaceDir, login),
    }),
    useCases,
    events,
    workspaceDir,
    port: 0,
    selfDev: false,
    // Commands need no UI, so it is not built.
    ...(login.clientDir ? {} : { assetsDir: workspaceDir }),
    login,
    ...more,
  });
}

export type ListenerWork = Signal & {
  readonly claimId: string;
  readonly nextStep: { readonly listenAgain: string };
};

/**
 * Starts the server of a temporary workspace with the login on. It has an initiative `first`, and
 * a second one if you name it. You get a key of each kind, all of an admin, and can make others.
 */
export async function serverWithLogin(
  options: {
    readonly second?: string;
    /** Where its keys are, instead of a machine of its own. */
    readonly login?: LoginPlace;
    readonly publicAddress?: string;
    readonly listenAddress?: string;
    readonly ssoLastsMs?: number;
    readonly timers?: Timers;
    /** With the files of the workspace on the disk. */
    readonly onDisk?: boolean;
    /** Where a built UI is, for a real browser. */
    readonly clientDir?: string;
  } = {},
) {
  const machine = await testMachine();
  const dir = await machine.workspaceDir();
  if (!options.onDisk) keepInMemory(dir);
  // The server watches the files on a disk. In memory, it hears of a change directly.
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(repositoryOf(dir), events);
  const create = (title: string) =>
    useCases.manageInitiatives.createInitiative({ title });
  await create("First");
  if (options.second) await create(options.second);
  await useCases.manageInitiatives.openInitiative("first");
  const login: LoginPlace = {
    ...(options.login ?? machine.machine),
    ...(options.ssoLastsMs === undefined
      ? {}
      : { ssoLastsMs: options.ssoLastsMs }),
    // Not the one in `dist/`, which is there only after a build.
    clientDir: options.clientDir ?? MACHINE.clientDir,
  };
  const signingKeys = { new: 0 };
  const { publicAddress, listenAddress } = options;
  const web = await start(dir, EMBEDDED_PLAYBOOK_BUNDLES, login, {
    ...(publicAddress ? { publicAddress } : {}),
    ...(listenAddress ? { listenAddress } : {}),
    ...(options.onDisk ? {} : { events }),
    ...(options.timers ? { timers: options.timers } : {}),
    onNewSigningKey: () => {
      signingKeys.new++;
    },
  });
  // Another program of the same machine, which reads the same keys.
  const access = await machine.open(dir, login);
  const admin = await signInAsYou(access);
  const make = async (
    kind: "cli" | "client" | "controller",
    limits?: Limits,
    by = admin,
  ) =>
    access.manageKeys.make(by.key.id, {
      kind,
      name: kind,
      ...(limits ? { limits } : {}),
    });
  /** Another person, signed in with a browser. */
  const invite = async (name: string, limits: Limits) =>
    swap(
      access,
      await access.managePeople.invite(admin.key.id, { name }, limits),
    );
  const [cli, client, controller] = await Promise.all([
    make("cli"),
    make("client"),
    make("controller"),
  ]);
  const ask = (
    key: IssuedKey | null,
    method: string,
    path: string,
    body?: object,
  ) =>
    fetch(new URL(path, web.server.url), {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: `Bearer ${key.token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const json = async (
    key: IssuedKey,
    method: string,
    path: string,
    body?: object,
  ) => {
    const answer = await ask(key, method, path, body);
    const text = await answer.text();
    if (!answer.ok) throw new Error(`${answer.status}: ${text}`);
    return text ? JSON.parse(text) : undefined;
  };
  const session = async (): Promise<string> =>
    (await (await ask(null, "GET", "/api/server")).json()).commandSession;
  return {
    dir,
    web,
    machine,
    access,
    useCases,
    events,
    url: web.server.url,
    keys: { admin, cli, client, controller },
    /** How often the server said that there is a new one, so that `serve` gives a link. */
    signingKeys,
    make,
    invite,
    /** Sends a request with a key, or without one. */
    ask,
    /** The same, and fails if it is refused. */
    json,
    /** Runs a command with a key. `tasks` is what `ATELIER_TASK` has. */
    command: async (
      key: IssuedKey,
      argv: readonly string[],
      tasks?: readonly string[],
    ): Promise<{ readonly stdout: string; readonly error?: string }> =>
      json(key, "POST", "/api/command", {
        argv,
        session: await session(),
        workspace: dir,
        ...(tasks ? { tasks } : {}),
      }),
    /** What an external agent with this key gets when it listens for the first initiative. */
    listen: async (
      key: IssuedKey,
      asked: { readonly agent?: string; readonly shared?: boolean } = {},
    ): Promise<ListenerWork | null> => {
      const answer = await json(key, "POST", "/api/listen", {
        session: await session(),
        claimRequest: crypto.randomUUID().replaceAll("-", "").slice(0, 16),
        agent: "owl",
        initiative: "first",
        ...asked,
      });
      if (answer.kind === "claimed") return JSON.parse(answer.payload);
      if (answer.kind === "nothing") return null;
      throw new Error(JSON.stringify(answer));
    },
    [Symbol.asyncDispose]: async () => {
      await web.close();
      await machine[Symbol.asyncDispose]();
    },
  };
}

/** Stops every server that `serverFor` started. Call it before the workspaces are removed. */
export async function closeServers(): Promise<void> {
  const all = [...running.values()];
  running.clear();
  for (const web of all) await (await web).close();
}
