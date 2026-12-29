import {
  type AtelierOptions,
  createUseCases,
  type UseCases,
} from "../../src/infrastructure/shared/atelier.ts";
import type {
  AtelierEvents,
  AtelierRepository,
} from "../../src/infrastructure/shared/atelier-adapters.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";

export type { UseCases };

export function createTestUseCases(
  repo: AtelierRepository,
  events: AtelierEvents,
  options?: AtelierOptions,
): UseCases {
  return createUseCases(repo, events, {
    playbooks: EMBEDDED_PLAYBOOK_BUNDLES,
    ...options,
  });
}
