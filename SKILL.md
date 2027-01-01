---
name: software-atelier
description: Atelier, a workspace in the browser where a user and agents work together on pages, decisions, questions, plans, and build reports, with a CLI that brings the signals of the user to agents. Use when planning non-trivial software work, grilling a page, modeling a domain, carrying out a plan, or listening for signals from Atelier.
---

# Software Atelier

Atelier has three parts. Core works with any Playbook: it saves the workspace, shows it in the browser, delivers signals, and runs agents. A Playbook is a way of working, with its own phases, page templates, records, operations, and roles. The embedded one is called Hyperagentic Software and has the id `hyperagentic`. Extensions add something to Atelier, such as another Playbook, a view, or an operation.

A workspace is the `.atelier` folder of a project. It contains one or more initiatives, and each of them has its own pages, records, comments, and iterations. An artifact is a page or a record.

## Core rules

1. The repository is the source of truth for code and architecture. Atelier is where the user plans, reviews, and reads what came of it.
2. Read and change the workspace only with `atelier` commands. Never edit the files in `.atelier/` yourself. The only exception is an upgrade, if its instructions say so.
3. Core has the commands for pages (`outline`, `page <list|get|upsert|patch|delete|archive|unarchive|scaffold>`, `artifact get`) and for the work around them (`initiative`, `drift`, `reconcile`, `validate`, `search`, `iteration <list|unarchive>`, `listen`, `finish`, `result <list|get>`, `signal <finish|renew|release>`, `operation <list|describe|run>`, `role`, `agent list`). Each Playbook and extension has a command of its own with its records and operations. For the embedded Playbook, it is `atelier hyperagentic`, such as `atelier hyperagentic record <list|get|upsert|delete> <collection>`. `atelier --help` and `atelier hyperagentic --help` list everything.
4. Show what is easier to see than to read, such as flows, states, hierarchies, and tradeoffs. Use tables, ` ```mermaid ` blocks, or an interactive diagram: save it with `atelier hyperagentic record upsert diagrams --id <id> --json '...'`, and put `[[hyperagentic:diagram:<id>]]` on a line of its own where the page should show it.
5. Follow `references/unslop.md` for every page, decision, question, and plan. Avoid em dashes and lists where every point starts with a bold label. Use sentence-case headings, plain words, and concrete details.
6. Save each question for the user as a record with `atelier hyperagentic record upsert questions --json '...'`. Never write a list of questions into a page.

## Reading the output

Commands print short text with the ids and revisions that your next command needs.

- A long list shows its first entries and says how many there are. Get the next ones with `--from <n>`, or all of them with `--no-limit`. Narrow it first if you can, such as with `record list <collection> --match <word>` or `search` with more words.
- `record get` prints JSON, because you change the data and send it back with `--if-revision <revision>`. A page is complete Markdown after `body:`.
- `listen`, `operation describe`, and `--help` of an operation print JSON as well. A script that reads the output of another command adds `--format json`.

## Running Atelier and listening for signals

`atelier --skill --workspace <path>` prints these instructions with those of the Playbooks and extensions.

Commands work through the Atelier server of the workspace, so it has to run. The user usually has it running. A command finds it by itself.

- If a command says that it cannot connect, the server does not run, or a sandbox blocks the connection. Do not start a second server for a workspace that has one. If none runs, ask the user whether you may start it. If they allow it, run `atelier serve --workspace <path>` in the background. It opens a link in their browser that signs them in, and you never see that link.
- If a command says that you have no key, run `atelier auth request --workspace <path>`. It prints a code and waits. Show the code to the user, who types it at `/allow` in the browser. Ask the user before `auth request-from`, `export`, and `controller`. Never run `auth login`, `auth logout`, or `recovery`.
- If a command says that your key does not allow something, tell the user which permission is missing. Do not look for another way.
- If you work on a task and send more work, such as a grilling, add `--task <task-id>` with the task that you work on.
- Run `atelier` on its own, without a pipe, a redirection, a heredoc, or a substitution, and not together with other commands. A sandbox rule that lets `atelier` through does not match such a call. Pass long input with `--json <path>`.
- After you change `server.ts` of an extension, or something that it imports, every command stops until the server was restarted. This includes `finish`. Restart the server if you started it, and else ask the user.
- If a command says that the server or the command runs older code, restart what it names. It changed nothing.
- `atelier listen` does not stop without a server: it says that it waits, and goes on when the server answers. If it ends because it runs older code than the server, start it again.
- If a command says that the connection broke, it may have saved. Read what it was about before you run it again.

```bash
# Start the Atelier server for a workspace, after the user allowed it
atelier serve --workspace /path/to/repo/.atelier

# Get a key, which the user allows in the browser
atelier auth request --workspace /path/to/repo/.atelier

# Wait for the next signal, and print it as JSON
atelier listen --agent claude-code --initiative <id> --workspace /path/to/repo/.atelier --once
```

An agent that listens this way is called an external agent, because the user runs it and not Atelier. A signal is what the user sends when they want something from an agent, such as comments, an answer, or a plan to execute. It contains one or more tasks.

`--initiative` is the id of the initiative that you work for. You only get its signals. If the user did not name it, look it up with `atelier initiative list`, and ask if there are several. For another initiative, start another listener.

`--agent` says who you are, so that the user can choose you for a task. Use the same short name each time, such as `claude-code`, and never the name of a role. If several sessions of you run at once, each needs its own name. `--name "Claude Code"` sets what the user sees. If you only take some roles, list them, for example `--role reviewer --role researcher`. Without `--role`, you can get every task. The user can choose you for a task of any role.

When a signal arrives:

1. Read the signal. `tasks` says what to do, each with its `action`, its `message`, and its `target`, and `playbook` names the Playbook that the action is from. `contextBundle` describes the page that the first task is about. `signalTarget` is `self-dev` if the task is about Atelier itself and not about the initiative. Add `--initiative <initiativeId>` from the signal to every command that reads or changes that initiative, because the user can open another one while you work.
2. Read only what you need. Start with `atelier outline`, and continue with `atelier page get <slug> --no-guidance`, `atelier artifact get <artifact>`, or `atelier hyperagentic record list <collection>`. `atelier initiative get` only prints a summary.
3. Do what the tasks ask for, and nothing else.
4. Change only the part of a page that has to change, with `atelier page patch <slug>` (`--find` and `--replace`, `--section`, or several edits at once with `--json`). Use `page upsert` for a new page. Commands that save something print a short confirmation with the new revision, and the whole page or record with `--verbose`.
5. Look at what is drifted with `atelier drift`. A page or record is drifted if something changed that it depends on, and nobody has checked yet whether it still fits. Saving it does not change that. Check it against everything it depends on, correct it, and then confirm that with `atelier reconcile --id <artifact>`. Reconcile only what you checked.
6. Finish the tasks as described below, then listen again. Run the listener in the background if you are told when a background command ends. Otherwise run it in the foreground and wait:

```bash
atelier finish <task-id>... --claim <claim-id> --as done --summary "What you did, in one to three sentences" --workspace /path/to/repo/.atelier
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
- A task can ask its result to say more, in `resultFields`, and each text there says what. For the checks of a plan step, repeat `--check 1=passed` for each, with `passed`, `failed`, or `not-run` and the reason. `--as done` is refused while one has no result. If a step of a plan finds that an earlier one has to be done again, add `--about <origin-id>` to `--as failed`.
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

- Use an operation if one fits, instead of the same steps by hand. `apply-change-set` saves a change set, which is edits to several pages and records that belong together.
- `Nothing was changed.` in the result, or `conflicts` in its JSON, means that nothing was saved. Read the listed artifacts again, and check that your change still makes sense.
- Use `newIssues` from the result instead of a separate `validate`.

## Built-in agents

Atelier also runs agents itself, while the user has a controller open. A role is the setup for one kind of work, such as the editor, and a built-in agent is a running instance of a role, such as `editor-1`. `atelier role list` shows the roles. Built-in agents get the tasks of the roles that run, and your listener gets the rest and what the user chose you for. If a signal contains only some steps of a plan, the others are with these agents.

The user can ask you to change which skills, MCP servers, and tools a role may use:

```bash
atelier role tools editor,researcher
atelier role set-tools researcher --disable mcp:docs --enable "mcp:docs/get_*"
```

- `role tools` lists the names with their state. Read it first, because a name that matches nothing changes nothing.
- Names are `skill:<skill>`, `mcp:<server>`, and `mcp:<server>/<tool>`. A `*` matches anything, and `all` stands for all roles.
- What you disable applies before what you enable. The change is shared with the project and applies from the next task on.
- Start a controller only if the user asks you to. It prints a code, which an admin types in the browser. Do not choose models, or enter keys yourself. The user does that in the browser, under Agents.

## Avoiding lost edits

`page get`, `hyperagentic record get`, and every write acknowledgment return a `revision`. When you replace a page or record you read earlier, pass that value as `--if-revision <revision>` to `page upsert`, `page patch`, or `hyperagentic record upsert`. If someone changed it in the meantime, the command fails and saves nothing. Read it again, merge your change, and retry. Never retry by dropping the flag.

## Validation, upgrades, and extensions

- `atelier search <query>` finds pages, records, comments, iterations, and the documentation in `docs/`.
- `atelier validate --strict` finds broken links, cycles, wrong Mermaid syntax, and what the rules of the Playbook do not allow, such as an accepted decision without a page. Each issue says whose rule it was.
- If a command stops and prints instructions for an upgrade, the data of the workspace is older than Atelier. Every command stops there until the upgrade is done, and nothing was changed. Tell the user, and follow the instructions if they agree. They start with a copy of the workspace. If a sandbox keeps you from writing in `.atelier/`, ask the user to allow it until the upgrade is done. If it says that the workspace is newer, ask the user to update Atelier. Never change the versions in `.atelier/workspace.json`, in an initiative, or in `.atelier/.local/versions.json` just to get past this.
- Extensions of a project are in `.atelier/extensions/<folder>/`. Each one gets a command, `atelier <id>`.

## Documentation and references

- `docs/user/reference/cli.md` (all commands with their options, and how to install Atelier)
- `docs/user/reference/glossary.md` (what the words mean)
- `docs/user/reference/built-in-agents.md` (settings, limits, and special cases of built-in agents)
- `docs/user/how-to/upgrade-a-workspace.md` (what the user does when Atelier asks for an upgrade)
- `docs/user/explanation/architecture.md` (what Core, the embedded Playbook, and extensions each do)
- `docs/user/how-to/extend-atelier.md` (the layout of `.atelier/extensions/<id>/`, its command and routes, and what it can add to the browser)
- `docs/user/how-to/sign-in.md`, `connect-your-agent.md`, and `recover-access.md` in the same folder (keys for browsers and agents)
- `docs/user/how-to/manage-keys-and-people.md` (keys, people, and what they may do)
- `docs/user/how-to/run-agents.md` (how the user starts and uses built-in agents, and what instructions cannot prevent)
- `docs/user/how-to/measure-impact.md` (goals, prompts, and results of an impact page)
- `docs/user/how-to/archive-and-delete.md` (archive, bring back, or delete pages, and what needs a reason or a `--basis`)
- `docs/user/how-to/export-static-site.md` (a website that shows an initiative and cannot change it, with `atelier export`)
- `references/grilling.md`, `references/domain-modeling.md`, `references/architecture-lens.md`, `references/plan-report-contract.md`, `references/unslop.md`
