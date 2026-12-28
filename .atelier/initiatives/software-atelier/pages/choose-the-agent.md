---
slug: choose-the-agent
type: note
phase: discuss
order: 9
dependsOn:
  - you-can-choose-the-agent-for-a-task
  - one-external-agent-handles-a-whole-plan
  - agents-use-the-cli-and-listen-for-signals
  - tasks-wait-for-the-agent-you-chose
  - a-grilling-has-an-agent-for-each-role
  - every-listener-names-its-agent
  - built-in-agents-go-first
  - an-external-agent-works-for-one-initiative
  - you-can-change-a-connected-agent
title: Choose any agent for any task
summary: How your own agents, such as Claude Code, say who they are, and how you
  choose them for comments, plan steps, and grillings.
updatedAt: 2026-12-27T22:56:17.442Z
---

## What you want

Every agent that takes work says who it is and what it can do. You can then choose it for any task, no matter if Atelier runs it or you run it yourself, such as Claude Code. The choice looks the same everywhere, and **Auto** stays the default. This is built, and this page describes how it works.

[[hyperagentic:block:phase-questions]]

## What was missing

Most of the parts existed, but only for built-in agents:

- You could choose an agent in seven places. The choice is saved as `agent` in the item of the signal, and `TaskRouting.assign` (`src/application/task-routing.ts`) uses it before the rules of Auto.
- Built-in agents had a name and capabilities. They only get tasks that are meant for them.
- An external agent had neither. `atelier listen` claimed work without saying who asks, so it got whatever no running built-in agent handled. The browser could only say "your own agent", and you could not choose it.

**Example:** The controller runs, and you want Claude Code to answer a comment. There was no way to say so, because the editor took every comment. You had to turn the editor off first.

## How it works

### You connect an agent to an initiative

Under [Agents](/initiatives/software-atelier/agents), **Connect an agent** has a prompt to copy. You give the agent a name, choose its roles, and give it the prompt. **Example:** The name `Night owl` becomes `--agent night-owl --name 'Night owl'`. The prompt contains the instructions, the id of the initiative, the folder of the workspace, and the command for the listener. It is the same for every agent, because Atelier has no list of known ones. An agent that is told when a background command ends, such as Claude Code, runs the listener in the background. Any other one runs it in the foreground and waits.

### An agent says who it is

```bash
atelier listen --agent claude-code --name "Claude Code" --initiative <id> --once
atelier listen --agent codex --role reviewer --role researcher --initiative <id> --once
```

| Option | Meaning |
| --- | --- |
| `--agent` | The id of the agent. It cannot be the name of a role |
| `--initiative` | The initiative that the agent works for. It gets nothing from others |
| `--name` | What you see in the browser. Without it, you see the id |
| `--role` | A role from the Playbook, such as `reviewer`. Repeat it for several. Without it, the agent takes all of them |

A listener without `--agent` or `--initiative` fails and says how to add it.

Built-in agents already say this through the controller. `TaskRouting` decides for both kinds who may take a task. What the listener says is saved in `.atelier/.local/agents/external.json`, together with its initiative. The same id in two initiatives means two agents.

If two listeners use the same id in one initiative, they count as one agent. Either one can get a task, but never both. Atelier does not keep them from changing the same files, so give each session its own id if several run at once.

### You can change a connected agent

The pencil next to an agent under [Agents](/initiatives/software-atelier/agents) changes its name and its roles at once, without a new connection. The id stays, for example `night-owl`, because threads, waiting tasks, and claims refer to it. Atelier saves the change in `external.json`, together with what the listener said before (`before`). The next command that it prints contains the new values. An agent that repeats its old command does not undo the change, but one that is connected again with different values does.

### Atelier knows who is there

A listener ends after each signal with `--once`, so a running process is not enough to go by. An external agent has one of these states:

| State | When |
| --- | --- |
| Listening | Its listener has given a sign of life in the last 30 seconds. It gives one about every 10 seconds |
| Working | It has a claim that is still valid |
| Not there | Neither of the two. Atelier remembers it, so you can still choose it, and you can remove it from the list |

The page Agents shows external agents next to the built-in ones, with their state, their roles, and the task they work on. They have no console, model, or costs there, because Atelier does not run them.

### You can choose it everywhere

The same menu has three parts: **Auto** with the one it would pick, **Roles**, and **Your own agents** with their state.

| Where you send work | Before | Now |
| --- | --- | --- |
| Reply in a thread, send again, source, grilling a page, steering a grilling | Built-in agents | All agents |
| Comment in the sidebar | Only with `--self-dev`, which looks like a mistake | All agents |
| Comment on selected text, and Self-Dev comment | No choice | All agents |
| Single step of a plan | Built-in agents | All agents |
| Whole plan | Only step by step | One choice for all steps, and you can change single ones |
| Reconcile, answers, accepted decisions, grilling a phase, buttons in pages | No choice | A small menu next to the button, which starts with Auto. Grilling a phase opens a dialog |

Agents have the same choice in the operations that send tasks. `start-grilling` has the fields `agent` and `freshAgent`, and `request-decision-task` has `agent`.

The dialog for a grilling has two menus: **Asks and corrects**, and **Checks with fresh eyes**. If you give a waiting round to another agent, this counts for that round only. If you choose the same external agent for both, its task tells it to give the check to a subagent without the earlier context.

If you choose an agent that is not there, the task waits for it. Its status says "Waits for Claude Code, which is not listening", and you can choose another agent there. You see this at the comment and at the plan step, and in the bar at the top if no agent works at that moment. This is also so if the agent dies while it works, once its claim has expired. The same is true for a built-in agent that you chose and that does not run. Atelier never changes your choice by itself.

### What Auto does with roles

- A role that runs comes first. An external agent gets what is left, and what you choose it for.
- A plan step goes to the role that it names.
- Other work has a rule that names a role. An external agent can take that work if it has this role. **Example:** Comments go to the editor. If the editor does not run, `claude-code` gets the comment, and `codex` from the example above does not.
- If you choose an agent yourself, its roles are not checked. The menu shows a note if the right one is missing.
- If no agent that is there can do a task, it waits, and its status says which role is missing.
- A reply goes to the agent that had the thread before. This then also works for external agents.
- An answer goes back to the agent whose task waits for it, and you cannot choose another one while that agent is there. If an external agent asked without a waiting task, any external agent can get the answer. You can choose which one.
- With `--target`, a listener only counts as there for that kind of signal.

### Project files

Only one agent at a time may change project files. Before, every task of an external agent counted as doing that. An agent that is only `reviewer` or `researcher` no longer blocks the others. Two external agents now also wait for each other, which they did not do without a controller.

## Decisions that this changes

All three are in [Decisions](/initiatives/software-atelier/views/decisions).

| Decision | Change |
| --- | --- |
| You can choose the agent for a task | The choice also has external agents, and is offered everywhere |
| Built-in and external agents can share a plan | It gets the steps that you choose for it, or that Auto gives it. Plans still contain no names of agents |
| Agents use the CLI and listen for signals | A listener says who it is |

The glossary terms External agent and Listener changed too, because they said that such an agent only gets what is left.

## What comes next

The plan [One language everywhere](page:one-language-plan) covers the new parts. One more check with fresh eyes makes sure of that.
