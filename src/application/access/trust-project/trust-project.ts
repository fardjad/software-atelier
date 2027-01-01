/**
 * Whether agents get the skills and MCP servers that a project brings, which can run programs. The
 * answer belongs to the workspace, so another project in the same folder asks again.
 */
import { accessIn, changeAccess, type KeyId } from "../../../model/index.ts";
import { requireAdmin } from "../callers.ts";
import type { Here, KeyRegistry } from "../ports.ts";

export class TrustProject {
  readonly #registry: KeyRegistry;
  readonly #here: Here;

  constructor({ registry }: { readonly registry: KeyRegistry }, here: Here) {
    this.#registry = registry;
    this.#here = here;
  }

  /** Null if nobody answered yet. */
  async isTrusted(): Promise<boolean | null> {
    const { workspace } = this.#here;
    const { trust } = accessIn(await this.#registry.read(), workspace);
    return trust?.trusted ?? null;
  }

  /** Only an admin can answer, also one whom an extension signed in. */
  async answer(by: KeyId, trusted: boolean): Promise<void> {
    const { workspace } = this.#here;
    await this.#registry.change((registry) => {
      const { person } = requireAdmin(registry, by, this.#here);
      return [
        changeAccess(registry, workspace, () => ({
          trust: { trusted, by: person.id },
        })),
        undefined,
        {
          by,
          action: trusted
            ? "Trusted the skills and MCP servers of the project"
            : "Stopped trusting the skills and MCP servers of the project",
          workspace,
        },
      ];
    });
  }
}
