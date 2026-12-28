#!/usr/bin/env -S bun --no-env-file --config=/dev/null
// These options keep Bun from loading the .env files and the bunfig.toml of the project.
import { runCli } from "./cli.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

runCli(Bun.argv.slice(2), { playbooks: EMBEDDED_PLAYBOOK_BUNDLES }).catch(
  (err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  },
);
