import { join } from "node:path";
import { trialMachine } from "../../scripts/trial-machine.ts";
import { ensureWorkspaceKey } from "../../src/infrastructure/adapters/access/workspace-id.ts";
import {
  type Access,
  createAccess,
} from "../../src/infrastructure/shared/access.ts";
import { CORE_PERMISSIONS } from "../../src/model/index.ts";
import { temporaryFolder, testDisk } from "./memory-disk.ts";

export const ADDRESS = "http://localhost:4173";

export const NO_ROLES = {
  find: async () => null,
  all: async () => [],
  save: async () => {},
};

/** A machine of its own, which touches neither your account nor your password store. */
export async function testMachine() {
  const folder = await temporaryFolder();
  const machine = trialMachine(folder, { disk: testDisk });
  const workspaceDir = async (name = "project") => {
    const dir = join(folder, name, ".atelier");
    await testDisk.makeFolder(dir);
    return dir;
  };
  type Options = Partial<Parameters<typeof createAccess>[0]>;
  /** The use cases, before the web app has looked for its signing key. */
  const connect = async (options: Options = {}, dir?: string) =>
    createAccess({
      ...machine,
      workspace: await ensureWorkspaceKey(
        dir ?? (await workspaceDir()),
        testDisk,
      ),
      workspaceDir: dir ?? (await workspaceDir()),
      permissions: () => CORE_PERMISSIONS,
      roles: NO_ROLES,
      ...options,
    });
  return {
    folder,
    machine,
    workspaceDir,
    connect,
    /** What a web app of this workspace uses, as after `serve` has started. */
    async open(dir?: string, options: Options = {}): Promise<Access> {
      const access = await connect(options, dir);
      await access.signingKey.open();
      return access;
    },
    [Symbol.asyncDispose]: () => testDisk.removeTree(folder),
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
