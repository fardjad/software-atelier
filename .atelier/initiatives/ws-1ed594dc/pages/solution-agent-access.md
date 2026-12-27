---
slug: solution-agent-access
type: note
phase: discuss
order: 26.8
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-model-access
  - dec-agentic-manage
  - solution-agent-controller
  - dec-agentic-key-storage
  - dec-agentic-key-extensions
  - dec-agentic-no-pi-logins
  - dec-agentic-own-access
  - dec-agentic-agent-tools
  - dec-agentic-mcp-login
  - dec-agentic-tools-cli
  - dec-agentic-key-scope
title: Model access and connections
summary: The key and address for models, shared or for one agent, the skills and
  MCP tools of each agent, and ways to reload and restart.
updatedAt: 2026-12-27T02:21:22.112Z
---

You asked for one place to manage how agents reach models, and for convenient ways to manage running agents. The Agents screen of the simulation shows both. This page explains them. Your decisions are part of the text.

## Model access

The controller holds the access to models. All agents of an initiative share one access, so you set it up once for each initiative. An agent can have its own instead, with another key or address. This is useful because OpenRouter ties limits, allowed models, and allowed providers to a key. If the shared key stops working, an agent with its own key continues.

Atelier supports OpenRouter with a key and an address that you choose, for example `https://eu.openrouter.ai/api/v1` for the EU. OpenRouter offers regional addresses only with some of its plans.

1. An instance asks the controller for the key before each request to a model.
2. The controller gives it the key that you entered, or asks an extension.
3. If the key is rejected, the controller asks the extension for a new one and lets the task continue. Without an extension, tasks wait, and Atelier asks you for a key.

An instance never gets the key through its environment or a file, so commands of the agent do not see it by accident. This is not strong protection, because an agent with a shell has the rights of your user account.

A key that you enter is kept in the password store of your system, and only the initiative where you entered it uses it. A new initiative asks for its own key. On a machine without one, such as some Linux servers, you use an environment variable. Agents do not use logins that you already have in Pi, or model keys that are set in your terminal, so you always see here which account pays and where requests go.

The address is saved together with the key on your machine. If the project could change it, a colleague could send your key to another address without you noticing.

`/login` and `/logout` are off in the consoles. `/model` still changes the model of one instance.

## Extensions that supply a key

An extension is code that returns a key for a service. It can also return when the key expires. For example, it exchanges your company login for a key that is valid for one hour. Atelier asks again shortly before that time, and after a key is rejected. Atelier tells it which agent needs the key, so it can return a different one for each agent. The key and the errors of an extension never appear in logs or in the browser.

Extensions come from the workspace, so a team can share one through Git. An extension gets no login until you allow it on your machine, and Atelier asks again when its code changes.

## Managing agents

You can reload or restart one instance, all instances of an agent, or all of them.

| | Reload | Restart |
| --- | --- | --- |
| What it does | Loads skills, MCP servers, and instructions again | Starts a new process with the current settings |
| Context | Stays | Is emptied |
| While the instance works | After the task | After the task, or now, which closes the task |

## MCP servers and skills

The login and the choice of tools are separate.

| | Where | Who it applies to |
| --- | --- | --- |
| Sign in, sign out, reconnect | Connections, with all servers in one list | You, for all agents at once |
| Which skills, servers, and tools an agent uses | The settings of the agent | Everyone, because it is saved with the initiative |
| The servers and skills themselves | Your setup of Pi | You |

An agent uses all tools of a server, including new ones, until you pick some. From then on, it uses only those, so a new tool that can delete something is not on by accident. A server without any chosen tool is off for this agent. Skills are different: a new skill is on until you turn it off.

The settings refer to servers and skills by name. If you do not have one of them, the settings show this and keep the choice for the others. After a change, only the instances of that agent reload, and working ones do so after their task.

### From the command line

You can ask an agent to change these settings, because the CLI lists and changes them too. For example, this lets the scout and the editor only read from Confluence:

```sh
atelier agents tools scout,editor
atelier agents set-tools scout,editor --disable mcp:confluence --enable "mcp:confluence/get_*"
```

The names are `skill:<skill>`, `mcp:<server>`, and `mcp:<server>/<tool>`. A `*` matches anything, and `all` stands for all agents. What you disable applies first. If a name matches nothing, the command changes nothing and says so. With `--format json`, an agent can read the result easily. An open browser shows the change right away.

In the browser, each list has buttons to select all, none, or the opposite.

### What this does not protect against

Turning something off keeps an agent on its work, but does not stop one that wants to get around it. An agent with a shell can still read the files of a skill or start a program itself.

## What was tested

Pi 1.12.0 was tested against a simulated OpenRouter, without a connection to the internet.

| Test | Result |
| --- | --- |
| Every request goes to the custom address | Works |
| A new key applies in the middle of a task | Works, because Pi asks for the key before each request |
| A command of the agent looks for the key in its environment and in the files of Pi | Finds nothing |
| A key is rejected | The task stops with an error. Pi does not ask for a new key, so the controller has to. The context stays, and the task can continue |
| A reload adds a skill and an MCP server and reconnects it | Works, and the conversation stays |
| Only one tool of a server is allowed, or the server is off | The agent cannot call the others. A change applies after a reload |
| A skill is off | It is not loaded and not in the instructions. A change applies after a reload |

A real key, the EU address, and signing in to an MCP server from the browser have not been tested. The password store of the system has not been tested either.
