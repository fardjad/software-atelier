---
name: software-atelier
description: Interactive HTML workspace (Atelier) and background signaling CLI for human-agent collaboration on discovery, domain modeling, architecture design, executable plans, and post-build reports. Use when planning non-trivial software work, running a grilling/domain-modeling session, or iterating on a build report.
---

# Software Atelier

Atelier is a Bun + TypeScript application organized into three layers: Core, the Embedded Playbook (`hyperagentic`), and project or packaged Extensions. The Embedded Playbook uses the same public `PlaybookBundle` contract as any external Extension, with zero privileged internal Core APIs.

## Core rules

1. Keep the repository as the source of truth for code and architecture. Atelier is the planning, review, and reporting surface.
2. Read and update workspace state strictly through `atelier` CLI subcommands (never hand-edit `.atelier/` files) so persistence stays portable across adapters.
3. Use the commands of Core for pages (`outline`, `artifact get`, `page get`, `page list`, `page upsert`, `page patch`, `page delete`) and for the work around them (`drift`, `reconcile`, `validate`, `iteration close`, `impact save`, `search`, `operation <list|describe|run>`, `listen`, `finish`, `result <list|get>`, `signal <finish|renew|release>`). Each Playbook and extension has a command of its own with its records and operations. For the Embedded Playbook, it is `atelier hyperagentic`, such as `atelier hyperagentic record <list|get|upsert|delete> <collection>`. `atelier hyperagentic --help` lists everything.
4. Prefer visual authoring. Replace prose with Markdown tables, inline ` ```mermaid ` fences, or interactive SVG diagrams (`atelier hyperagentic record upsert diagrams --id <id> --json '...'`, embedded via `[[hyperagentic:diagram:<id>]]`) when explaining flows, lifecycles, hierarchies, or tradeoffs.
5. Follow `references/unslop.md` for every document, decision, question, and plan. Avoid em dashes and inline-header bullet slop (`**Label:**`), use sentence-case headings, plain words, and concrete specifics.
6. Publish open questions strictly as structured records via `atelier hyperagentic record upsert questions --json '...'`. Never write `## Open Questions` sections or plain-text question bullets inside page Markdown.

## Running Atelier and listening for signals

Run `atelier --skill` at any time to print these embedded agent instructions.

```bash
# 1. Start the interactive web app for a target project workspace
atelier serve --workspace /path/to/repo/.atelier --port 4173

# 2. Listen for human signals (blocks until one arrives, and prints it as JSON)
atelier listen --agent claude-code --initiative <id> --workspace /path/to/repo/.atelier --once
```

`--initiative` is the id of the initiative that you work for. You only get its signals. If the user did not name it, look it up with `atelier initiative list`, and ask if there are several. For another initiative, start another listener.

`--agent` says who you are, so that the user can choose you for a task. Use the same short name each time, such as `claude-code`, and never the name of a role. If several sessions of you run at once, each needs its own name. `--name "Claude Code"` sets what the user sees. If you only take some roles, list them, for example `--role reviewer --role researcher`. Without `--role`, you can get every task.

When a signal arrives:

1. Inspect the signal JSON (`signalTarget`, `tasks[]`, `together[]`, and `contextBundle`). Add `--initiative <initiativeId>` from the signal to every command that reads or changes that initiative, because the user can open another one while you work.
2. Perform the requested work (codebase inspection, grilling, domain modeling, diagram or plan updates).
3. Read context with token-efficient CLI commands. Prefer `atelier outline` (<3 KB map), `atelier page get <slug> --no-guidance`, `atelier page list`, `atelier hyperagentic record list <collection>`, and `atelier artifact get <artifact>` over monolithic `atelier initiative get`.
4. Write updates via Core CLI primitives. Prefer `atelier page patch <slug>` (`--find`/`--replace`, `--section`, or atomic `--json` multi-hunk) for targeted edits, alongside `page upsert`, `hyperagentic record upsert <collection>`, `impact save`, and `iteration close`. All write commands return compact JSON acks by default (`--verbose` for full objects).
5. Check cross-phase dependency drift via `atelier drift` (compact drifted-only output by default, `--all` for full graph). Saving a page or record never clears its drifted mark. After you updated one and checked it against everything it depends on, align it with `atelier reconcile --id <artifact>`. Align only artifacts you checked.
6. Finish the tasks as described below, then listen again. Run the listener in the background if you are told when a background command ends. Otherwise run it in the foreground and wait:

```bash
atelier finish <task-id>... --claim <claim-id> --as done --summary "Concise summary of changes" --workspace /path/to/repo/.atelier
atelier listen --agent claude-code --initiative <id> --workspace /path/to/repo/.atelier --once
```

### Finish each task with its own result

Every entry of `tasks[]` has an `id`, which `finish` needs. Finish tasks as soon as their result is known. Pass several ids only if one summary is true for all of them.

| Result                     | Command                             | What happens                                   |
| -------------------------- | ----------------------------------- | ---------------------------------------------- |
| Done                       | `--as done --summary "..."`         | A comment is resolved with the summary         |
| Tried, but it did not work | `--as failed --summary "<reason>"`  | The comment stays open and shows the reason    |
| Not tried                  | `--as skipped --summary "<reason>"` | The same, without calling it a failure         |
| The user must decide first | `--waits-for questions/<id>`        | The task pauses and comes back with the answer |

- Save the question first with `atelier hyperagentic record upsert questions`, then let the task wait for it. If you need several answers, repeat `--waits-for` for each question. The task comes back once, when all of them are answered, with all records in `answers`. Do not guess, and do not keep the claim while you wait. If the question is already answered, the command returns the answer and the task stays yours.
- A task that comes back has the settled record in `answer`. `together[]` lists work from other signals that waited for the same answer. It is under the same claim.
- `withdrawn` in the response lists tasks that the user deleted or resolved in the meantime. Their result was not saved. Check whether your change is still wanted.
- `atelier signal finish <signal-id> --claim <claim-id> --summary "..."` marks everything that is left in a signal as done. Use it only if that is true.

A claim lasts 30 minutes (`listen --claim-for <minutes>` changes this). Finishing a task renews the claim on the others. After that, the signal is offered again, and `finish` or `signal finish --claim` from the old one is rejected. The signal JSON includes `claimId`, `claimExpiresAt`, and ready-made commands under `nextStep`.

- Run `atelier signal renew <signal-id> --claim <claim-id>` before the claim expires when the work takes longer.
- Run `atelier signal release <signal-id> --claim <claim-id>` if you cannot finish, so another agent can take over. If the user chose you for the task, it waits for you or for another choice of the user.

## Doing common work in one call

An operation is a complete piece of work behind one command. It checks the revisions you read, saves everything or nothing, and validates the result. Core, Playbooks, and extensions can all provide operations. `atelier operation` runs those of Core. Those of a Playbook or an extension are in its own command.

```bash
atelier operation list
atelier operation describe apply-change-set
atelier operation run apply-change-set --json edits.json

atelier hyperagentic incorporate-decision --help
atelier hyperagentic incorporate-decision --json edits.json
```

- Use an operation instead of the same steps by hand if one fits. `apply-change-set` edits several pages and records together.
- `conflicts` in the result means that nothing was saved. Read the listed artifacts again, and check that your change still makes sense.
- Use `newIssues` from the result instead of a separate `validate`.

## Built-in agents

Atelier has agents of its own, which run while the user has a controller open. They get the tasks that they can handle, and your listener gets the rest. If a signal contains only some steps of a plan, the others are with these agents.

The user can ask you to change which skills, MCP servers, and tools they may use:

```bash
atelier role tools editor,researcher
atelier role set-tools researcher --disable mcp:docs --enable "mcp:docs/get_*"
```

- `role tools` lists the names with their state. Read it first, because a name that matches nothing changes nothing.
- Names are `skill:<skill>`, `mcp:<server>`, and `mcp:<server>/<tool>`. A `*` matches anything, and `all` stands for all roles.
- What you disable applies before what you enable. The change is shared with the project and applies from the next task on.
- Do not start a controller, choose models, or enter keys yourself. The user does that in the browser, under Agents.

## Avoiding lost edits

`page get`, `hyperagentic record get`, and every write acknowledgment return a `revision`. When you replace a page or record you read earlier, pass that value as `--if-revision <revision>` to `page upsert`, `page patch`, or `hyperagentic record upsert`. If someone changed it in the meantime, the command fails and saves nothing. Read it again, merge your change, and retry. Never retry by dropping the flag.

## Validation, upgrades, and extensions

- Search repo `docs/`, pages, archived iterations, and all registered Playbook collections with `atelier search <query>`.
- Validate links, cycles, Mermaid syntax, and registered Playbook validators (such as SVG geometry, decision cycles, plans without a page, and accepted decisions without a page) with `atelier validate --workspace <dir> --strict`.
- If a command stops and prints instructions for an upgrade, the data of the workspace is older than Atelier. Nothing was changed. Tell the user, and follow the instructions if they agree. If it says that the workspace is newer, ask the user to update Atelier. Never change the versions in `.atelier/workspace.json`, in an initiative, or in `.atelier/.local/versions.json` just to get past this.
- Place project-local Playbooks, templates, operations, UI blocks/views, and routes under `.atelier/extensions/<id>/`. Each extension gets a command, `atelier <id>`.

## Canonical documentation and references

- `docs/user/reference/cli.md` (all commands, those of Playbooks and extensions, and install methods)
- `docs/user/explanation/architecture.md` (three-layer Core, Embedded Playbook, and Extensions architecture)
- `docs/user/how-to/extend-atelier.md` (the layout of `.atelier/extensions/<id>/`, its command and routes, and what it can add to the browser)
- `docs/user/how-to/run-agents.md` (built-in agents, their settings, and what their instructions cannot prevent)
- `docs/user/how-to/export-static-site.md` (read-only static HTML export via `atelier export`)
- `references/grilling.md`, `references/domain-modeling.md`, `references/architecture-lens.md`, `references/plan-report-contract.md`, `references/unslop.md`
