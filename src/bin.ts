#!/usr/bin/env -S bun --no-env-file
// Bun does not load the .env files of the project. It does load its bunfig.toml, because no value of
// `--config` that turns this off works here on every system. The documentation warns about it.
import { startCli } from "./cli.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

await startCli(Bun.argv.slice(2), { playbooks: EMBEDDED_PLAYBOOK_BUNDLES });
