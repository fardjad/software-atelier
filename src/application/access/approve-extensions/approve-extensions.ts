/**
 * Asks before the code of an extension runs. The answer is for the code as it is, so a changed
 * extension waits again.
 */
import {
  accessIn,
  changeAccess,
  entryOf,
  type KeyId,
  type WorkspaceKey,
} from "../../../model/index.ts";
import { AccessDeniedError } from "../callers.ts";
import type { KeyRegistry } from "../ports.ts";
import type { ExtensionCodes } from "./ports/codes.ts";

/** Whether the code of an extension may run. `changed` means that somebody allowed other code. */
export type ExtensionApproval = "allowed" | "new" | "changed";

export class ApproveExtensions {
  readonly #registry: KeyRegistry;
  readonly #codes: ExtensionCodes;
  readonly #workspace: () => Promise<WorkspaceKey | null>;

  constructor(
    ports: { readonly registry: KeyRegistry; readonly codes: ExtensionCodes },
    /** Null if the workspace has no id on this machine, so that nothing was allowed there. */
    workspace: () => Promise<WorkspaceKey | null>,
  ) {
    this.#registry = ports.registry;
    this.#codes = ports.codes;
    this.#workspace = workspace;
  }

  async approvalOf(name: string, digest: string): Promise<ExtensionApproval> {
    const workspace = await this.#workspace();
    if (!workspace) return "new";
    const { extensions } = accessIn(await this.#registry.read(), workspace);
    const allowed = entryOf(extensions, name);
    if (!allowed) return "new";
    return allowed.digest === digest ? "allowed" : "changed";
  }

  /** For a copy of a workspace, which is another workspace with the same code. */
  async isAllowedSomewhere(name: string, digest: string): Promise<boolean> {
    const { workspaces } = await this.#registry.read();
    return Object.values(workspaces).some(
      ({ extensions }) => entryOf(extensions, name)?.digest === digest,
    );
  }

  /** `digest` is of the code that the user was asked about, which can have changed since. */
  async allow(by: KeyId, name: string, digest: string): Promise<void> {
    const workspace = await this.#workspace();
    if (!workspace) {
      throw new AccessDeniedError("Start the web app of this workspace first.");
    }
    if ((await this.#codes.digestOf(name)) !== digest) {
      throw new Error(
        `The code of the extension "${name}" changed in the meantime. Look at it again.`,
      );
    }
    await this.#registry.change((registry) => {
      const allowedBy = entryOf(registry.keys, by)?.person;
      const allowed = { digest, ...(allowedBy ? { allowedBy } : {}) };
      return [
        changeAccess(registry, workspace, ({ extensions }) => ({
          extensions: { ...extensions, [name]: allowed },
        })),
        undefined,
        {
          by,
          action: `Allowed the extension "${name}"`,
          workspace,
        },
      ];
    });
  }
}
