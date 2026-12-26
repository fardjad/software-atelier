import type { PlaybookBundle } from "../model/index.ts";

/**
 * Core PlaybookRegistry: treats the Embedded Playbook and external/project Extensions
 * identically through `registerPlaybookBundle()`. Core itself never imports any concrete Playbook.
 */
export class PlaybookRegistry {
  readonly #bundles = new Map<string, PlaybookBundle>();

  constructor(initialBundles: readonly PlaybookBundle[] = []) {
    for (const bundle of initialBundles) {
      this.register(bundle);
    }
  }

  register(bundle: PlaybookBundle): void {
    const id = bundle.manifest.id;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      throw new Error(
        `Invalid playbook id "${id}": must match /^[a-z0-9][a-z0-9-]*$/.`,
      );
    }
    this.#bundles.set(id, bundle);
  }

  get(playbookId: string): PlaybookBundle | undefined {
    return this.#bundles.get(playbookId);
  }

  list(): readonly PlaybookBundle[] {
    return Array.from(this.#bundles.values());
  }

  defaultBundle(): PlaybookBundle | undefined {
    return this.#bundles.values().next().value;
  }
}
