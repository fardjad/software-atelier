import type { Playbook, PlaybookBundle } from "../../../../model/index.ts";
import {
  HYPERAGENTIC_PLAYBOOK,
  hyperagenticBundle,
} from "../../application/playbook/index.ts";
import { registerHyperagenticServerRoutes } from "./server.ts";

export const HYPERAGENTIC_PLAYBOOK_BUNDLE: PlaybookBundle = {
  ...hyperagenticBundle,
  registerServerRoutes: (ctx) =>
    registerHyperagenticServerRoutes(
      ctx as Parameters<typeof registerHyperagenticServerRoutes>[0],
    ),
};

export const EMBEDDED_PLAYBOOKS: readonly Playbook[] = [HYPERAGENTIC_PLAYBOOK];
export const EMBEDDED_PLAYBOOK_BUNDLES: readonly PlaybookBundle[] = [
  HYPERAGENTIC_PLAYBOOK_BUNDLE,
];
