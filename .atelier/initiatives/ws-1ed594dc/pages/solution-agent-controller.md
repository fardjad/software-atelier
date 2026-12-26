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
title: Agent controller
summary: A separate process per initiative runs the agents. You watch, chat
  with, and configure them in the browser.
updatedAt: 2026-12-26T18:55:33.820Z
---

Describes how [Built-in agent workers](page:solution-agent-workers) run, and how you watch, talk to, and configure them.

## What is decided

- Running a group of agents, and the contract for what they can do, belong to Core.
- Agents run on the Pi SDK, embedded in Atelier. Atelier does not start the released Pi program.
- Agents run in a controller, a separate process that connects to the web app. Each initiative has at most one.
- Core stays minimal and includes one general assistant. Playbooks define all other agent types through the public Playbook contract.
- Agents load your project and global skills and MCP servers, as Pi does on its own. Atelier does not add its own integrations.
- In the browser you can follow each turn of an agent, chat with active agents, and configure them. The controller uses the saved configuration.

The rest of this page is a proposal for how to do that.

## How the parts connect

```mermaid
flowchart LR
    B[Browser] <-->|chat, live turns, settings| W[Web app]
    W <-->|one connection per controller| C1[Controller for initiative A]
    W <-->|one connection per controller| C2[Controller for initiative B]
    C1 --> P1[Pi sessions]
    C2 --> P2[Pi sessions]
    W --> S[(Workspace)]
```

The controller opens the connection to the web app and never touches workspace files. Agents change the workspace by calling operations, which the web app checks and carries out. A controller could therefore run on another machine later, once authentication exists.

You start the controller with a command, for example `atelier controller --initiative <id>`, and stop it in the same terminal. The web app never starts it. If agents are configured but no controller is connected, the web app says so and shows the command to copy.

If the web app restarts, agents keep working and the controller reconnects. If the controller stops, the web app shows its agents as offline and their task claims expire as usual. A second controller for the same initiative is refused.

## What Core owns and what Playbooks own

| Core | Playbook or extension |
| --- | --- |
| The definition of an agent type: name, instructions, capabilities, allowed operations, and default limits | The agent types themselves, such as editor or reviewer |
| Agent configuration, sessions, turns, and their states | Extra capabilities, such as `hyperagentic.grill` |
| The messages between the web app and a controller | Operations that belong to its methodology |
| Permission checks, limits, and claims | Which agent type suits which kind of work |
| The live view, chat, and settings screens | Optional labels and views for its agent types |

The general assistant in Core has neutral instructions, so chat works without a Playbook that defines agents.

## Skills and integrations

Atelier leaves integrations to agents. If a page needs facts from Confluence, Jira, or an observability system, the agent gets them with its own tools and saves the result with its source. Built-in agents work the same way.

The controller reads the setup that Pi already uses:

| What | Where it comes from |
| --- | --- |
| Skills | `~/.agents/skills` and `.agents/skills`, which other coding agents can share, and the skill folders of Pi |
| MCP servers | The user and project configuration of Pi, in the common `mcpServers` format |
| Models and logins | The existing Pi setup |

You set these up once with Pi, and Atelier does not copy them or add a second format. The settings screen lists what was found, shows what failed to connect, and explains how to fix it.

Project skills and MCP servers can run programs, so Pi loads them only for projects you trust. Atelier asks once for each project and uses the same decision as Pi.

## Project instructions

Built-in agents follow the instructions of the project, such as `AGENTS.md`, which Pi loads by itself. Those instructions, or you, decide matters such as when to commit. Atelier does not add a rule of its own.

## Keeping Pi replaceable

- Only one module inside the controller uses the Pi SDK. Core, Playbooks, and the browser use the types and events of Core.
- Playbooks describe what an agent type needs, such as `research`, and never name Pi tools or settings.
- Atelier settings refer to models, skills, and MCP servers by name. Their details stay in the Pi setup.
- External agents keep working through the CLI, with their own integrations.

## Watching and chatting

Each agent has a view with its messages, tool calls, results, and token use as they happen. You can send a message that redirects the current work, queue one for afterwards, or stop the agent.

A chat message can approve a decision. The decision then links to that message, which follows the rule already agreed.

## Configuring agents

You choose which agent types are active, and for each one the model, thinking level, skills, MCP servers, number of agents, and limits. The controller applies changes to new sessions. An active session finishes with the settings it started with.

Active agent types and limits are saved with the initiative and shared through Git. Model choices and personal changes are saved on your machine and take priority over the shared settings. The settings screen shows which values are shared and which are yours.

A configuration can restrict what a Playbook allows for an agent type. It cannot add permissions.

Models and credentials never appear in plans. Credentials stay on the machine that runs the controller and are never sent to the browser.

## Safety

A separate process limits crashes and allows stronger isolation later. It is not a sandbox. Pi runs tools with the permissions of the user who started it, so an agent with shell access can do anything that user can do.

All agent types have shell access by default, so every skill works. You can turn it off for each agent type, and the settings screen shows which types have it. Without a shell, an agent can still read the repository, follow skills, and use MCP servers, but not run scripts. MCP servers are programs with their own access, and some can change other systems, so you allow them for each agent type.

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
| Added size of a compiled binary | About 8 MB |
| Added size of a source or npm install | Up to 165 MB, including dependencies Atelier may already have |

Real models, reported costs, logins, remote MCP servers, macOS, and Windows have not been tested. The compiled binary needs a solution for the default MCP mode before release.

## Tradeoffs

A separate process needs its own connection, startup, and error handling. Running agents inside the web app would be simpler, but a crash or restart of either would stop both.

Pi is released often, and the SDK is a large dependency. Loading it only in the controller keeps the web app and CLI independent of it, but every npm install still downloads it.

## How we would know it works

Restart the web app while an agent is working. The agent finishes, and the browser shows the turns it missed. Then stop the controller. The web app and CLI keep working, and another agent can take over the task.
