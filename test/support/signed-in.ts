/**
 * Signs Sam in to the temporary workspaces of a test, as an admin. The keys are on the machine that
 * all tests of this process share, and never in your account.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import type { IssuedKey } from "../../src/application/access/index.ts";
import { ensureWorkspaceKey } from "../../src/infrastructure/adapters/access/workspace-id.ts";
import { nameInStore } from "../../src/infrastructure/controller/controller-key.ts";
import { keyMessage } from "../../src/infrastructure/protocol/hub-codes.ts";
import {
  type Access,
  createAccess,
} from "../../src/infrastructure/shared/access.ts";
import type { AtelierOptions } from "../../src/infrastructure/shared/atelier.ts";
import type { AtelierEvents } from "../../src/infrastructure/shared/atelier-adapters.ts";
import { openLogins } from "../../src/infrastructure/shared/find-connection.ts";
import { rolesOfInitiatives } from "../../src/infrastructure/web-server/roles-of-initiatives.ts";
import {
  type ActorRef,
  actorOfKey,
  CORE_PERMISSIONS,
} from "../../src/model/index.ts";
import { ADDRESS, NO_ROLES, signInAsYou } from "./access.ts";
import { MACHINE } from "./allowed-extensions.ts";
import { createTestUseCases, type UseCases } from "./atelier.ts";
import { testDisk } from "./memory-disk.ts";
import { repositoryOf } from "./workspace.ts";

export interface SignedIn {
  readonly access: Access;
  /** The key of the browser of Sam. */
  readonly admin: IssuedKey;
  /** The key that the commands on this machine use. */
  readonly cli: IssuedKey;
  readonly controller: IssuedKey;
}

const known = new Map<string, Promise<SignedIn>>();

/** More than a test uses. Each change saves the keys of all workspaces again. */
const KEPT = 30;

/** Removes the keys of workspaces that tests before this one had. */
const forgetOld = ({ registry }: Access) =>
  registry.change((current) => {
    const old = new Set([...known.keys()].slice(0, -KEPT));
    for (const workspace of old) known.delete(workspace);
    const without = <T>(
      entries: Readonly<Record<string, T>>,
      workspaceOf: (name: string, entry: T) => string,
    ) =>
      Object.fromEntries(
        Object.entries(entries).filter(
          ([name, entry]) => !old.has(workspaceOf(name, entry)),
        ),
      );
    return [
      {
        ...current,
        keys: without(current.keys, (_, key) => key.workspace),
        links: without(current.links, (_, link) => link.workspace),
        workspaces: without(current.workspaces, (name) => name),
      },
      undefined,
    ];
  });

/** Always the same keys for a workspace, also after its web app started again. */
export async function signInTo(workspaceDir: string): Promise<SignedIn> {
  const workspace = await ensureWorkspaceKey(workspaceDir, testDisk);
  let found = known.get(workspace);
  if (!found) {
    found = signIn(workspaceDir, workspace);
    known.set(workspace, found);
  }
  return found;
}

/** Another program on this machine, which reads the same keys. */
const accessOf = async (
  workspaceDir: string,
  options: Partial<Parameters<typeof createAccess>[0]> = {},
): Promise<Access> =>
  createAccess({
    ...MACHINE,
    workspace: await ensureWorkspaceKey(workspaceDir, testDisk),
    workspaceDir,
    permissions: () => CORE_PERMISSIONS,
    roles: NO_ROLES,
    ...options,
  });

async function signIn(
  workspaceDir: string,
  workspace: string,
): Promise<SignedIn> {
  const access = await accessOf(workspaceDir);
  await access.signingKey.open();
  if (known.size >= 2 * KEPT) await forgetOld(access);
  const admin = await signInAsYou(access);
  const make = (kind: "cli" | "controller") =>
    access.manageKeys.make(admin.key.id, { kind, name: kind });
  const [cli, controller] = [await make("cli"), await make("controller")];
  await openLogins(MACHINE)?.save(
    {
      publicKey: cli.publicKey,
      workspace,
      address: ADDRESS,
      keyId: cli.key.id,
    },
    cli.token,
  );
  await MACHINE.secrets.set(nameInStore(workspace), controller.token);
  return { access, admin, cli, controller };
}

/** The headers of a request, with the key of somebody. One that a test sets stays. */
const withKey = (key: IssuedKey, init: RequestInit = {}): RequestInit => {
  const headers = new Headers(init.headers);
  if (!headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${key.token}`);
  }
  return { ...init, headers };
};

/** `fetch` as Sam in a browser. */
export async function fetchAsSam(
  workspaceDir: string,
  url: string | URL,
  init?: RequestInit,
): Promise<Response> {
  const { admin } = await signInTo(workspaceDir);
  return fetch(url, withKey(admin, init));
}

/** An app that a test calls without a server, as Sam in a browser. */
export async function appAsSam(
  workspaceDir: string,
  app: { readonly request: (path: string, init: RequestInit) => unknown },
) {
  const { admin } = await signInTo(workspaceDir);
  return {
    request: async (path: string, init?: RequestInit): Promise<Response> =>
      app.request(path, withKey(admin, init)) as Promise<Response>,
  };
}

/** A WebSocket of the browser of Sam. The key goes first, as from the web app. */
export async function socketAsSam(
  workspaceDir: string,
  url: string | URL,
): Promise<WebSocket> {
  const { admin } = await signInTo(workspaceDir);
  const socket = new WebSocket(url);
  socket.addEventListener("open", () => socket.send(keyMessage(admin.token)));
  return socket;
}

/** Sam as the owner of an agent that takes work, or as whoever sends it. */
export async function actorOfSam(
  workspaceDir: string,
  through: "browser" | "command" = "command",
): Promise<ActorRef> {
  const { access, admin, cli } = await signInTo(workspaceDir);
  const { id } = (through === "browser" ? admin : cli).key;
  const found = actorOfKey(await access.registry.read(), id);
  if (!found) throw new Error("Sam has no key here.");
  return found;
}

/** The use cases behind those of Sam, because a web app finds out itself who asks. */
const plain = new WeakMap<UseCases, UseCases>();
export const withoutSam = (useCases: UseCases): UseCases =>
  plain.get(useCases) ?? useCases;

/**
 * Use cases that a test calls itself, as if Sam did it in a browser, or with a command, which is
 * another kind of key. Without this, nobody sent the work, and no agent gets it.
 */
export function asSam(
  workspaceDir: string,
  useCases: UseCases,
  through: "browser" | "command" = "browser",
): UseCases {
  const { contentChanges, loadPlaybooks } = useCases;
  let actor: Promise<ActorRef> | undefined;
  /** Whether a test said itself which initiative it means. */
  const named = new AsyncLocalStorage<true>();
  const signedIn = async (): Promise<ActorRef> => {
    const sam = await actorOfSam(workspaceDir, through);
    const access = await accessOf(workspaceDir, {
      permissions: () => loadPlaybooks.registry.permissions(),
      roles: rolesOfInitiatives(useCases),
    });
    // A web app that has the same use cases did it already.
    if (!contentChanges.login()) contentChanges.turnOnLogin(access.checkActors);
    return sam;
  };
  const wrap = <T extends object>(part: T): T =>
    new Proxy(part, {
      get(target, name) {
        const value = Reflect.get(target, name, target);
        if (typeof value !== "function") return value;
        return async (...args: unknown[]) => {
          const run = () =>
            contentChanges.asActor(sam, undefined, () =>
              Reflect.apply(value, target, args),
            );
          actor ??= signedIn();
          const sam = await actor;
          if (name === "inInitiative") return named.run(true, run);
          if (named.getStore()) return run();
          // Each person has an open initiative of their own, as for a command.
          const open = await contentChanges.asActor(sam, undefined, () =>
            useCases.manageInitiatives.getOpenInitiativeId(),
          );
          return open ? contentChanges.inOpenInitiative(open, run) : run();
        };
      },
    });
  const ofSam = {
    ...Object.fromEntries(
      Object.entries(useCases).map(([name, part]) => [name, wrap(part)]),
    ),
    // Nobody has to be known for this, and not all of it takes time.
    loadPlaybooks,
  } as unknown as UseCases;
  plain.set(ofSam, useCases);
  return ofSam;
}

/** The use cases of a workspace on disk, as Sam. `origin: "cli"` is for what a command does. */
export const openAsSam = (
  workspaceDir: string,
  events: AtelierEvents,
  options: AtelierOptions = {},
): UseCases =>
  asSam(
    workspaceDir,
    createTestUseCases(
      repositoryOf(workspaceDir, options.playbooks),
      events,
      options,
    ),
    options.origin === "cli" ? "command" : "browser",
  );
