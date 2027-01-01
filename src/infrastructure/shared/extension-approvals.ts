/** Which extensions of a workspace may run. All programs that run their code ask here first. */
import {
  ApproveExtensions,
  type ExtensionApproval,
} from "../../application/access/index.ts";
import type { KeyId } from "../../model/index.ts";
import { accountConfigFolder } from "../adapters/access/config-folder.ts";
import { RegistryFile } from "../adapters/access/registry-file.ts";
import { readWorkspaceKey } from "../adapters/access/workspace-id.ts";
import type { BuildForBrowser } from "../adapters/extensions/build-for-browser.ts";
import {
  type DiscoveredWorkspaceExtension,
  discoverWorkspaceExtensions,
} from "../adapters/extensions/discover.ts";
import {
  type ExtensionCode,
  readExtensionCode,
} from "../adapters/extensions/extension-code.ts";
import { DISK, type Disk } from "../adapters/persistence/disk.ts";
import type { Account } from "./machine.ts";

export class ExtensionWaitsError extends Error {
  constructor(approval: Exclude<ExtensionApproval, "allowed">) {
    super(
      approval === "new"
        ? "It is new, and nobody has allowed it yet. Allow it in the browser."
        : "It changed since somebody allowed it. Allow it again in the browser.",
    );
  }
}

export interface ExtensionApprovals {
  /** Where the files of the extensions are. */
  readonly disk: Disk;
  /** What builds their browser code, if Bun does not. */
  readonly build?: BuildForBrowser | undefined;
  /** Null for an extension without code, which needs no approval. */
  readonly of: (extension: DiscoveredWorkspaceExtension) => Promise<{
    readonly approval: ExtensionApproval;
    readonly code: ExtensionCode;
  } | null>;
  /** The code that may run. Throws an `ExtensionWaitsError` if somebody has to allow it first. */
  readonly require: (
    extension: DiscoveredWorkspaceExtension,
  ) => Promise<ExtensionCode>;
  readonly isAllowed: (folder: string, digest: string) => Promise<boolean>;
  /** Whether somebody allowed the same code for any workspace of this machine. */
  readonly isAllowedSomewhere: (
    folder: string,
    digest: string,
  ) => Promise<boolean>;
  readonly allow: (by: KeyId, folder: string, digest: string) => Promise<void>;
}

/** What is allowed on this machine. Only a test and a trial program name another account. */
export function extensionApprovals(
  workspaceDir: string,
  account?: Pick<Account, "configFolder" | "disk" | "build">,
): ExtensionApprovals {
  const configFolder = account?.configFolder ?? accountConfigFolder();
  const disk = account?.disk ?? DISK;
  const find = (folder: string) =>
    discoverWorkspaceExtensions(workspaceDir, disk).entries.find(
      (entry) => entry.folder === folder,
    );
  // Without an account, nothing can be saved, so nothing is allowed.
  const useCase =
    configFolder &&
    new ApproveExtensions(
      {
        registry: new RegistryFile(configFolder, disk),
        codes: {
          digestOf: async (name) => {
            const extension = find(name);
            return (
              (extension && readExtensionCode(extension, disk)?.digest) ?? null
            );
          },
        },
      },
      () => readWorkspaceKey(workspaceDir, disk),
    );
  const approvalOf = async (folder: string, digest: string) =>
    useCase ? useCase.approvalOf(folder, digest) : "new";

  return {
    disk,
    build: account?.build,
    ...asking(disk, approvalOf),
    isAllowedSomewhere: async (folder, digest) =>
      useCase ? useCase.isAllowedSomewhere(folder, digest) : false,
    allow: async (by, folder, digest) => {
      if (!useCase) {
        throw new Error(
          "Your user has no home folder, so Atelier cannot save what you allow.",
        );
      }
      await useCase.allow(by, folder, digest);
    },
  };
}

type ApprovalOf = (
  folder: string,
  digest: string,
) => Promise<ExtensionApproval>;

/** All questions about the code of an extension have the answer of `approvalOf`. */
function asking(
  disk: Disk,
  approvalOf: ApprovalOf,
): Pick<ExtensionApprovals, "of" | "require" | "isAllowed"> {
  const of: ExtensionApprovals["of"] = async (extension) => {
    const code = readExtensionCode(extension, disk);
    return (
      code && {
        approval: await approvalOf(extension.folder, code.digest),
        code,
      }
    );
  };
  return {
    of,
    require: async (extension) => {
      const found = await of(extension);
      if (!found) throw new Error("It has no code.");
      if (found.approval !== "allowed") {
        throw new ExtensionWaitsError(found.approval);
      }
      return found.code;
    },
    isAllowed: async (folder, digest) =>
      (await approvalOf(folder, digest)) === "allowed",
  };
}

/** Allows every extension without saving it, for a program that stops after one thing. */
export const forThisRun = (saved: ExtensionApprovals): ExtensionApprovals => ({
  ...saved,
  ...asking(saved.disk, async () => "allowed"),
});

/** For a copy of a workspace, for which nobody was asked. */
export const allowedOnMachine = (
  saved: ExtensionApprovals,
): ExtensionApprovals => ({
  ...saved,
  ...asking(saved.disk, async (folder, digest) =>
    (await saved.isAllowedSomewhere(folder, digest)) ? "allowed" : "new",
  ),
});
