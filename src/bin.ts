#!/usr/bin/env -S bun --no-env-file --config=/dev/null
// These options keep Bun from loading the .env files and the bunfig.toml of the project.
import { startCli } from "./cli.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

await startCli(Bun.argv.slice(2), { playbooks: EMBEDDED_PLAYBOOK_BUNDLES });
