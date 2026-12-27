---
slug: solution-agent-controller
type: note
phase: discuss
order: 26.5
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-config-storage
  - dec-agentic-controller
  - dec-agentic-controller-start
  - dec-agentic-core-boundary
  - dec-agentic-general-assistant
  - dec-agentic-integrations
  - dec-agentic-live-ui
  - dec-agentic-local-only
  - dec-agentic-pi-sdk
  - dec-agentic-shell-access
  - dec-commit-policy
  - solution-agent-workers
  - solution-capabilities
  - dec-plan-name-initiative
  - dec-agentic-capabilities
  - dec-agentic-instructions
  - dec-agentic-routing
  - dec-agentic-builtin-first
  - dec-agentic-six-agents
  - dec-agentic-scout-calls
  - dec-agentic-instances
  - dec-agentic-overlap
  - dec-agentic-console
  - dec-agentic-model-access
  - dec-agentic-agent-tools
  - dec-agentic-waiting-keeps-place
  - dec-agentic-no-model-waits
title: Agent controller
summary: A separate process per initiative runs the agents. You watch, write to,
  and configure them in the browser.
updatedAt: 2026-12-27T01:57:11.676Z
---

Describes how [Built-in agents](page:solution-agent-workers) run, and how you watch, write to, and configure them.

## What is decided

- Running a group of agents, and the contract for what they can do, belong to Core.
- Agents run on the Pi SDK, embedded in Atelier. Atelier does not start the released Pi program.
- Agents run in a controller, a separate process that connects to the web app. Each initiative has at most one.
- Core stays minimal and includes one general assistant. Playbooks define all other agents through the public Playbook contract.
- Agents load your project and global skills and MCP servers, as Pi does on its own, except those that are [turned off for an agent](page:solution-agent-access). Atelier does not add its own integrations.
- In the browser you can follow each turn of an instance in its console, type in it, and configure the agents. The controller uses the saved configuration.

The rest of this page is a proposal for how to do that.

## How the parts connect

```mermaid
flowchart LR
    B[Browser] <-->|consoles, messages, settings| W[Web app]
    W <-->|one connection per controller| C1[Controller for initiative A]
    W <-->|one connection per controller| C2[Controller for initiative B]
    C1 --> P1[Instances]
    C2 --> P2[Instances]
    W --> S[(Workspace)]
```

The controller opens the connection to the web app and never touches workspace files. Agents change the workspace by calling operations, which the web app checks and carries out. A controller could therefore run on another machine later, once authentication exists.

You start the controller with a command, for example `atelier controller --initiative <id>`, and stop it in the same terminal. The web app never starts it. If agents are configured but no controller is connected, the web app says so and shows the command to copy.

If the web app restarts, instances keep working and the controller reconnects. If the web app stays away longer, instances pause until they can renew their claims, so no other agent does the same work. If the controller stops, its instances end and their tasks become available again. After a crash, this takes a few minutes. A second controller for the same initiative is refused.

## What Core owns and what Playbooks own

| Core | Playbook or extension |
| --- | --- |
| The definition of an agent: name, instructions, capabilities, and default limits | The agents themselves, such as editor or reviewer |
| Agent configuration, instances, turns, and their states | Extra capabilities, such as `hyperagentic.grill` |
| The messages between the web app and a controller | Operations that belong to its methodology |
| Limits on cost and number of instances, and claims | Which agent suits which task, and which capabilities edit project files |
| The consoles and the settings screen | Optional labels and views for its agents |

The general assistant in Core has neutral instructions, so you can ask something without a Playbook that defines agents.

## Skills and integrations

Atelier leaves integrations to agents. If a page needs facts from Confluence, Jira, or an observability system, the agent gets them with its own tools and saves the result with its source. Built-in agents work the same way.

The controller reads the setup that Pi already uses:

| What | Where it comes from |
| --- | --- |
| Skills | `~/.agents/skills` and `.agents/skills`, which other coding agents can share, and the skill folders of Pi |
| MCP servers | The user and project configuration of Pi, in the common `mcpServers` format |
| Models and their key | Atelier, as described in [Model access and connections](page:solution-agent-access) |

You set these up once with Pi, and Atelier does not copy them or add a second format. The settings screen lists what was found, shows what failed to connect, and explains how to fix it.

Project skills and MCP servers can run programs, so Pi loads them only for projects you trust. Atelier asks once for each project, in the browser and in the terminal of the controller, and uses the same decision as Pi. Until you answer, agents work without them.

## Instructions

The instructions of an agent come from three places:

| Layer | Who writes it | Where it is stored |
| --- | --- | --- |
| System instructions | The Playbook, as part of the definition of the agent. Core does this for the general assistant | In the Playbook or Core |
| Additional instructions, optional | You, separately for each agent | With the initiative, shared through Git |
| Project instructions, such as `AGENTS.md` | Your project | In the repository |

Additional instructions add to the system instructions and do not replace them. Pi loads the project instructions by itself, and Atelier does not manage them. They, or you, decide matters such as when to commit. The task, such as a comment or a plan step, reaches the agent as a message.

## Keeping Pi replaceable

- Only one folder uses the Pi SDK, and only the controller and its instances load it. Core, Playbooks, and the browser use the types and events of Core.
- Playbooks describe what an agent needs, such as `research`, and never name Pi tools or settings.
- Atelier settings refer to models, skills, and MCP servers by name. The details of skills and MCP servers stay in the Pi setup.
- External agents keep working through the CLI, with their own integrations.

## Choosing an agent

When you send a comment or a task, you can select the agent that handles it. The default is Auto, which uses fixed rules that the Playbook defines. [Built-in agents](page:solution-agent-workers) lists them. No model reads the request to decide who gets it.

If a request is too much for the editor, it leaves the request open and says so. You can then send it to the assistant.

An agent that you run yourself, such as Claude Code, can listen at the same time. While built-in agents are running, it gets only the tasks that none of them handles. When you stop them, it gets everything again.

## Running several instances

Each agent has a minimum and a maximum number of instances. There is no limit for the total.

| Agent | Minimum | Maximum |
| --- | --- | --- |
| Assistant | 1 | 3 |
| Editor, scout | 0 | 2 |
| Architect, implementer, reviewer | 0 | 1 |

When a task arrives and no instance is free, a new one starts, up to the maximum. An idle instance above the minimum stops after its idle time. You can also start one or shut one down yourself.

This resembles Kubernetes, where an agent would be a deployment, an instance a pod, and a task a request. The comparison ends there. A task can wait although an instance is free, for example because a step it depends on is not done, or because another task is changing project files or the same page. The browser shows the reason for each waiting task.

An agent has to finish each task with a result or ask you. If it stops without either, Atelier reminds it once, and then the task fails with its last message as the reason. For a message that you type in a console, the answer is the result.

An instance that waits for your answer keeps its place and its context. It also keeps its place for project files and the page that it is changing, so nobody builds on half-finished work. If it is the only one its agent may have, further tasks wait as well. The browser marks it, so you can answer or shut it down.

## When two instances want to change the same thing

Every page and record has a revision. An edit with an outdated revision is rejected, even if it is to another part of the page. Nothing is saved, and the agent reads the page again and merges its change. The operations for built-in agents always need a revision.

Being rejected costs tokens, so Atelier avoids it. A task waits while another instance changes the same page or record. When it starts, it learns what was just changed there and why. If the two requests contradict each other, the agent asks you.

| Situation | What happens |
| --- | --- |
| Two comments on one page, sent together | One instance handles both |
| Two comments on one page, sent separately | The second one waits |
| An agent finds out that it also needs a page that another one is changing | The revision protects the page, and the later edit is merged |
| A decision changes while the editor applies it | The editor stops at the next safe point and starts again with the new decision |
| Two tasks edit project files | One waits, because files have no revision. This also applies to tasks of two initiatives |
| An agent stops while it edits project files | The next task that edits files learns which ones were changed. Atelier does not revert them |

## The console

You select an instance to open its console. It is the interface of Pi, drawn into a terminal in the browser, so you get what Pi offers and Atelier does not have to rebuild it. Every tab that shows an instance shows the same console.

| You do | What happens |
| --- | --- |
| Enter | A working instance reads the message before its next action. An idle one starts with it as a new task |
| Alt+Enter | The instance reads the message when its tasks are done |
| Arrow keys and Enter, after a question | Answers the question. The last option lets you type your own answer |
| Esc | Closes the tasks, and you can send them again. The instance keeps running |

Each instance has its own process of about 100 to 120 MB, because quitting Pi ends the process. An idle instance does not stop while its console is open.

Atelier keeps its own record of a finished task, which can be read later. A message can approve a decision. The decision then links to that message, which follows the rule already agreed.

A terminal is harder to use with a screen reader and on a phone. The text is available to screen readers, and the animation of Pi is replaced by a still symbol.

### Commands of Pi

Some commands of Pi do not fit an instance that Atelier manages. An extension that Atelier loads last filters them, using only public hooks of Pi:

- It wraps the text editor, so a command is checked before Pi sees it. This also covers Alt+Enter and keyboard shortcuts, and it works with an editor from another extension.
- It removes the same commands from the `/` menu.
- It cancels every attempt to replace the conversation of an instance, also from another extension.

The filter lists what is allowed. A command that a new version of Pi adds stays off until someone allows it. Skills, prompt templates, and commands from extensions are always allowed.

| Command or key | What happens |
| --- | --- |
| `/model`, `/thinking`, `/compact`, `/copy`, `/export`, `/session`, `/hotkeys` | Works as in Pi. `/mcp` comes from an extension, so it works as well |
| `/tree`, `/reload` | Works while the instance has no task |
| `/clear` | Added by Atelier. Empties the context while the instance has no task. `/new` refers to it |
| `/quit` | Asks Atelier to shut the instance down |
| `/resume`, `/import`, `/fork`, `/clone` | Off, because an instance keeps its own conversation |
| `/settings`, `/scoped-models`, `/trust`, `/login`, `/logout` | Off, because Atelier manages this |
| `/share`, `/bug` | Off, because they send the conversation to someone else |
| `/name`, `/changelog` | Off, because Atelier names instances and chooses the version of Pi |
| Ctrl+Z, Ctrl+D, Ctrl+C twice, external editor | Off, because they would suspend or end the process, or open a program outside the browser |
| `!` commands | Follow the shell setting of the agent |

If an update of Pi changes a hook, the filter could stop working without an error. A test therefore types every command into the real interface, and has to pass before Atelier moves to a new version. An extension that replaces the editor later, while Pi runs, would get around the first part, but not around the last one.

## Configuring agents

You choose which agents are active, and for each one the additional instructions, model, thinking level, skills, MCP servers, minimum and maximum instances, idle time, and cost limit. Changes apply from the next task on. Running tasks finish with the settings they started with. A higher cost limit is the exception and applies right away.

All these settings are saved with the initiative and shared through Git. You can choose another model or thinking level for yourself. That choice is saved on your machine and takes priority. If your access does not offer the shared model, the agent does not start and asks you to choose one. Until then, its tasks wait, and they do not go to your own agent. If you turn the agent off, they do. The settings screen shows which values are shared and which are yours.

Instructions tell an agent its scope. Atelier does not enforce that scope for now.

Models and credentials never appear in plans. Credentials stay on the machine that runs the controller and are never sent to the browser.

## Safety

A separate process limits crashes and allows stronger isolation later. It is not a sandbox. Pi runs tools with the permissions of the user who started it, so an agent with shell access can do anything that user can do.

All agents have shell access by default, so every skill works. You can turn it off for each agent, and the settings screen shows which ones have it. Without a shell, an agent can still read the repository, follow skills, and use MCP servers, but not run scripts. MCP servers are programs with their own access, and some can change other systems, so you allow them for each agent.

An agent that can read the repository can send file contents to the model provider. Files with secrets, such as `.env`, should be blocked in the file tools. That does not stop an agent with a shell, so it also needs instructions not to read them.

For now, the browser, web app, and controllers all run on one machine and are used by one person. Authentication is deferred, so a controller connects without a secret.

As a stopgap, the web app listens only on `127.0.0.1` and rejects requests from other websites. This does not replace authentication. Any program or other user account on the same machine can still send instructions to an agent, and so can anyone who reaches the web app through a tunnel or proxy. The agent would act on them with its tools, including MCP servers and, by default, the shell. This is an accepted risk for now.

Authentication is needed before a controller or browser on another machine can connect. The current limitations are listed in `SECURITY.md`.

## What was tested

Version 1.12.0 of the Pi SDK was tested with Bun 1.5.0 on Linux, using a simulated model. It ran both from source and in a compiled binary without `node_modules`.

| Check | Result |
| --- | --- |
| Messages and tool calls arrive while the agent works | Works |
| An agent given only one Atelier operation tries to use the shell | Rejected, nothing ran |
| Redirect an agent during a run | Works |
| Stop an agent | Within 20 ms |
| Reopen a saved session | All messages restored |
| Load global and project skills | Works, and project skills are skipped without trust |
| Use global and project MCP servers | Works if their tools are offered directly. The default way of Pi works from source but fails in a compiled binary, because a required file is not included |
| Allow only one tool of an MCP server | Works, other tools are rejected |
| Eight agents at once in one process | Works, about 90 MB of memory in total |
| A compiled binary starts copies of itself, each with the interface of Pi | Works on Linux. An instance is ready in about 0.3 seconds |
| `/export` in a compiled binary | Needs about 300 KB of files from Pi, which Atelier has to bring along. Pi has a setting for their folder |
| Added size of a compiled binary | About 13 MB with the interface of Pi |
| Added size of a source or npm install | Up to 165 MB, including dependencies Atelier may already have |

Real models, reported costs, logins, remote MCP servers, macOS, and Windows have not been tested. The compiled binary needs a solution for the default MCP mode before release.

## Tradeoffs

A separate process needs its own connection, startup, and error handling. Running agents inside the web app would be simpler, but a crash or restart of either would stop both.

Pi is released often, and the SDK is a large dependency. Loading it only in the controller keeps the web app and CLI independent of it, but every npm install still downloads it.

## How we would know it works

Restart the web app while an agent is working. The agent finishes, and the browser shows the turns it missed. Then stop the controller. The web app and CLI keep working, and another agent can take over the task.
