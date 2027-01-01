import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trialMachine } from "../../scripts/trial-machine.ts";
import { ensureWorkspaceKey } from "../../src/infrastructure/adapters/access/workspace-id.ts";
import {
  type Access,
  createAccess,
} from "../../src/infrastructure/shared/access.ts";
import { CORE_PERMISSIONS } from "../../src/model/index.ts";

export const ADDRESS = "http://localhost:4173";

export const NO_ROLES = {
  find: async () => null,
  all: async () => [],
  save: async () => {},
};

/** A machine of its own, which touches neither your account nor your password store. */
export async function testMachine() {
  const folder = await mkdtemp(join(tmpdir(), "atelier-access-"));
  const machine = trialMachine(folder);
  const clock = { now: new Date("2026-06-01T12:00:00.000Z") };
  const workspaceDir = async (name = "project") => {
    const dir = join(folder, name, ".atelier");
    await mkdir(dir, { recursive: true });
    return dir;
  };
  type Options = Partial<Parameters<typeof createAccess>[0]>;
  /** The use cases, before the web app has looked for its signing key. */
  const connect = async (options: Options = {}, dir?: string) =>
    createAccess({
      ...machine,
      workspace: await ensureWorkspaceKey(dir ?? (await workspaceDir())),
      workspaceDir: dir ?? (await workspaceDir()),
      permissions: () => CORE_PERMISSIONS,
      roles: NO_ROLES,
      now: () => clock.now,
      ...options,
    });
  return {
    folder,
    machine,
    clock,
    workspaceDir,
    connect,
    /** What a web app of this workspace uses, as after `serve` has started. */
    async open(dir?: string, options: Options = {}): Promise<Access> {
      const access = await connect(options, dir);
      await access.signingKey.open();
      return access;
    },
    wait: (ms: number) => {
      clock.now = new Date(clock.now.getTime() + ms);
    },
    [Symbol.asyncDispose]: () => rm(folder, { recursive: true, force: true }),
  };
}

export type TestMachine = Awaited<ReturnType<typeof testMachine>>;

export const swap = (access: Access, code: string, name?: string) =>
  access.signIn.swap({
    code,
    browser: "Firefox",
    address: ADDRESS,
    ...(name ? { name } : {}),
  });

/** Signs you in with a link of `serve`. */
export const signInAsYou = async (access: Access, name = "Sam") =>
  swap(access, await access.signIn.printedLink("Suggested"), name);
