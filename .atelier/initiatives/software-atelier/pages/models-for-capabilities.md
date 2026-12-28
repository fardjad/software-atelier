---
slug: models-for-capabilities
type: note
phase: discuss
order: 11
dependsOn:
  - roles-replace-built-in-agents
  - each-plan-step-names-one-role
  - agents-send-the-researcher-for-large-outputs
  - agent-defaults-are-shared-and-personal-settings-are-local
  - tasks-wait-for-an-agent-without-a-model
  - instructions-set-the-scope-of-an-agent
  - related-tasks-share-a-context
  - agents-run-as-instances
  - core-runs-agents-and-playbooks-define-them
  - you-can-choose-the-agent-for-a-task
title: Roles
summary: What a role is, why it replaced the built-in agents and their
  capabilities, and what changed.
updatedAt: 2026-12-28T04:26:58.614Z
---

You asked for a model for each capability instead of each agent, and then why there are agents between capabilities and instances at all. The answer is that they are not needed. There are now only roles and instances. This is built.

[[hyperagentic:block:phase-questions]]

## What a role is

A role is the whole setup for one kind of work: its instructions, model, thinking level, tools, skills, cost limit, and numbers of instances. An instance runs one role.

```mermaid
flowchart LR
  subgraph Before
    A1[Task] --> B1[Capability] --> C1[Agent] --> D1[Instance]
  end
  subgraph Now
    A2[Task] --> B2[Role] --> D2[Instance]
  end
```

| Role | Work | Before |
| --- | --- | --- |
| `assistant` | Chat, questions, and small mixed tasks | Assistant, `general` |
| `architect` | Decisions, grilling, design, and plans | Architect, `reason` |
| `engineer` | Hard code steps that need design along the way | Architect, `implement-hard` |
| `implementer` | Clear code steps with a known approach | Implementer, `implement` |
| `editor` | Simple comments, applying decisions, and documentation | Editor, `author` |
| `researcher` | Finds facts and quotes them | Scout, `research` |
| `reviewer` | Finds what others missed | Reviewer, `review` |

Almost every agent had exactly one capability, so the two lists repeated each other. Only the architect had two, and it did hard code steps because it had the strong model. The engineer now has its own instructions and model for that.

## Agents

An agent is who does the work: an instance of a role, or an agent that you run yourself. Your own agents can take several roles, or all of them. They bring their own model and tools.

```bash
atelier listen --agent critic --role reviewer --role researcher --initiative <id> --once
```

- **Auto** chooses a role. **Example:** A comment goes to the editor, and a grilling to the architect. If that role does not run, one of your own agents with this role gets the task.
- **The menus** offer the roles and your own agents. **Example:** You choose Engineer for a clear code step, and it gets the stronger model.
- **Without a model**, only the tasks of that role wait. **Example:** If the engineer has no model, clear code steps still go on.

## In the code

- `Role`, `RoleContribution`, and `RoleCatalog` are in `src/model/roles.ts`. A Playbook gives its roles as `roles` in its bundle, with the rules for Auto.
- A plan step has the field `role` instead of `capability`. `TaskRouting` (`src/application/task-routing.ts`) no longer searches an agent for a capability.
- The settings are in `initiatives/<id>/roles/<role>.json`.
- `atelier listen` has `--role` instead of `--can`. `atelier role list` shows the roles, and `atelier agent list` the external agents.

## What happened to your settings

Every role kept the model of its agent. The engineer starts with the model of the architect, which did the hard steps before. You can change it under [Agents, Settings](/initiatives/software-atelier/agents/settings).

Atelier has no code that converts older workspaces. When it opens one, it stops and shows a prompt, and your agent makes the change. The instructions are in `src/application/core-upgrades.ts` and `src/playbooks/hyperagentic/upgrades.ts`.
