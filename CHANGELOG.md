# Changelog

## 0.3.0

Version 0.3.0 introduces unified naming across the CLI, web app, API routes, and workspace files, replaces automatic code-based workspace upgrades with an upgrade gate for coding agents, and adds chains, grilling, and crash recovery.

### New names and commands

- **Unified naming across Atelier:**
  - **Initiatives:** Initiatives use human-readable ids (for example `payment-api`) stored in `.atelier/initiatives/<id>/initiative.json`. Browser URLs and API routes name the initiative (`/initiatives/<id>/...` and `/api/initiatives/<id>/...`).
  - **Pages and iterations:** Pages use `pageType`, `pageStates`, `drifted` / up-to-date status, `reconcile`, and `iteration` (`/initiatives/<id>/iterations/...`). Phase cover pages use `cover`, and phase rules use `completion criterion`.
  - **Atelier Impact and decisions:** Measures use `measure` and `name`, Atelier Impact has an `outcome`, sources use `source`, and decisions use `decision` with `replaced` status and `one-way` reversal cost.
  - **Roles:** Work steps and built-in agents use roles (`assistant`, `architect`, `engineer`, `implementer`, `editor`, `researcher`, `reviewer`). `engineer` handles hard implementation steps, `researcher` handles exploration, and any connected agent or role can be chosen for any task.
  - **Signals and tasks:** Signals contain `tasks` (`ready`, `claimed`, `running`, `waiting`, `done`, `failed`, `closed`) with `claim` (`--claim-for`), `thread`, `queue` / `send`, and `origin`.
  - **Embedded Playbook and placeholders:** The embedded Playbook id is `hyperagentic`. Placeholders in pages include the Playbook or extension id (`[[<id>:<kind>:<name>]]`, such as `[[hyperagentic:block:phase-questions]]` and `[[hyperagentic:block:source-list]]`). Playbooks provide their own `initiativeHome`, `phaseCover`, and `impactView` screens.
- **New CLI commands:**
  - `page list`, `page get`, `page upsert`, `page patch`, `page delete`, `page scaffold`
  - `initiative list`, `initiative create`, `initiative open`, `initiative update`, `initiative get`
  - `artifact get <id>`
  - `signal finish`, `signal renew`, `signal release`, `result list`, `result get`
  - `iteration close`, `iteration list`, `impact get`, `playbook list`, `export`
  - `role list`, `role tools`, `role set-tools`, `agent list`
  - `recovery activate`
  - Playbook and extension commands under `<playbook>` (for example `atelier hyperagentic record <list|get|upsert|delete> <collection>`, `atelier hyperagentic template list`, `atelier hyperagentic <operation>`)
- **Text output by default:** CLI commands now print concise text with ids and revisions by default. Pass `--format json` when scripts need JSON (except `listen`, `<id> record get`, and `operation describe` / `--help`, which still print JSON).

### Commands need the web app

- **Commands work through the web app.** Start `atelier serve` before you run them, also in scripts and CI. Without it, a command changes nothing and says how to start it. `serve`, `init` before there is a workspace, `recovery activate`, `--version`, `--skill` without `--workspace`, and `--help` of Atelier's own commands work as before. `recovery activate` needs no web app, and stops an earlier one with `--stop`.
- **The listener waits for the web app.** `atelier listen` claims through it, and waits instead of stopping while there is none or it runs older code. A listener that is older than the web app ends and says to start it again. It no longer restarts itself after an extension changed.
- **`export` needs the web app too.** It gets the website from it and writes `--out` itself. In CI, start a web app first, as [Export a static site](docs/user/how-to/export-static-site.md#publish-with-github-pages) shows.
- **A command stops instead of using old rules.** If the web app runs other code, for example after an update or a change of `server.ts` of an extension or of something that it imports, the command says what to restart.
- **Sandboxed agents need a rule** that lets `atelier` connect. See [Let `atelier` through a sandbox](docs/user/how-to/run-agents.md#let-atelier-through-a-sandbox).
- **Operations of extensions run in the web app**, with its folder, environment, and terminal.

### Upgrade gate

- **Version check on startup:** When Atelier starts, it compares the data versions of Core and the Playbooks against `.atelier/`. If the workspace was saved by an older version (such as 0.2.0), Atelier stops before changing anything and prints a prompt with the upgrade instructions for your coding agent (and shows it in the browser if open).
- **Agent-driven upgrades:** Code-based upgrade code and its CLI command are removed. Your coding agent updates `.atelier/` and `.atelier/.local/` using the printed prompt.
- **Keys and external agents:** Because initiative ids change when upgrading from 0.2.0, re-enter model API keys and MCP server logins under **Agents > Connections**, and reconnect external agents using the prompt under **Agents** (or `--initiative <new-id>`).
- **Upgrade instructions:** See [`docs/user/how-to/upgrade-a-workspace.md`](docs/user/how-to/upgrade-a-workspace.md) for the step-by-step guide (and [`docs/user/how-to/extend-atelier.md#upgrades-of-the-data-of-a-playbook`](docs/user/how-to/extend-atelier.md#upgrades-of-the-data-of-a-playbook) for Playbook authors).

### Other changes since 0.2.0

- **Extension and library API:** `AtelierService` is removed. Server routes get `atelier`, and library callers can create an `Atelier` with `createAtelier(repo, events, options)`. Import `Atelier` and `InitiativeSnapshot` from `software-atelier/application`, and `recordAnchor` from `software-atelier/model`. A Playbook says with `awaitedRecords` which records tasks can wait for, in place of `QuestionSupport`, and keeps measures and assessments as records of its own.
- **Chains:** Problems, discussions, models, plans, and steps are grouped into chains, shown in the sidebar and on pages, listed with `atelier hyperagentic list-chains`, and archived together with `iteration close`.
- **Grilling:** Review pages in rounds (`start-grilling`, `save-grilling-round`, `continue-grilling`, `stop-grilling`) until a fresh agent finds nothing that matters.
- **Crash recovery:** Multi-file saves are journaled so interrupted writes can be finished; turn it on per machine with `atelier recovery activate --stop`.
- **Built-in agents and reviews:** Per-role `maxContextTokens`, `contextGroup`, bounded warm context reuse, default `medium` thinking for built-in roles, shorter CLI and tool output limits, and sending review findings back to earlier plan steps up to a limit.
- **Decision incorporation:** Track which pages an applied decision reached and correct pages that still have an earlier version.
- **External agents and listeners:** Name and configure connected agents, and keep `listen` waiting cleanly across Git branch switches.
