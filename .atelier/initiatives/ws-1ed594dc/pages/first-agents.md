---
slug: first-agents
type: note
phase: discuss
order: 10
dependsOn:
  - solution-agent-controller
  - solution-agent-workers
  - solution-capabilities
  - dec-agentic-capabilities
  - dec-agentic-instructions
  - dec-agentic-first-version
  - dec-agentic-routing
  - dec-agentic-builtin-first
  - dec-agentic-plan-sharing
  - dec-agentic-six-agents
  - dec-agentic-session-policy
  - dec-agentic-output-guards
  - dec-agentic-scout-calls
  - dec-agentic-instances
  - dec-agentic-overlap
  - dec-agentic-console
  - solution-agent-access
  - dec-agentic-waiting
  - dec-agentic-accept-apply
  - dec-agentic-waiting-keeps-place
  - dec-agentic-review-stops
  - dec-agentic-no-model-waits
  - dec-agentic-self-dev
  - dec-agentic-step-checks
  - dec-agentic-daily-limit
  - dec-agentic-reply-agent
  - dec-agentic-key-scope
title: First built-in agents
summary: What the first version of the built-in agents includes. All questions
  so far are answered.
updatedAt: 2026-12-27T02:21:22.112Z
---

You decided that instructions set the scope of each agent, and that different agents mainly exist to use different models. The next step is therefore to let Atelier run agents itself.

[[block:phase-questions]]

## What the first version includes

- You start a controller with a command, and it runs the agents for one initiative.
- There are six agents: assistant, architect, scout, editor, implementer, and reviewer. [Built-in agents](page:solution-agent-workers) shows what each one does.
- Several agents work at once, as instances between a minimum and a maximum that you set for each agent. Further tasks wait in line.
- When an agent expects a lot of output, such as a full test run, it sends the scout. The scout uses a small model and returns a short answer.
- Comments that you send together about one page go to one instance, and a recent follow-up in the same thread goes to the instance that still has the context. Everything else starts with an empty context.
- One task edits project files, such as code or `docs/`, at a time. Research, reviews, and page edits can run next to it.
- A task waits while another instance changes the same page. Nothing is overwritten if two instances still save at once.
- Each agent has a model and thinking level that your team shares. You can use others on your machine.
- You select an instance to see its console, which is the interface of Pi in the browser. You can ask something, redirect it, leave a message for afterwards, and use your skills and most commands of Pi.
- Agents execute plans together. Each step has one capability and goes to an agent with that capability. Every agent gets a short overview of the plan, who is working on what, and what was done, and opens more only when it needs it.
- You accept a decision, or accept and apply it. The second one also sends the editor to update the affected pages.
- For each comment or task you can select the agent that handles it. The default is Auto, which uses fixed rules.
- The Playbook gives each agent system instructions that say what its work is and what to leave alone. You can add instructions for each agent in an initiative, and agents follow the `AGENTS.md` of your project. If something is outside its scope, it finishes the rest and tells you.
- You see what each agent does, can stop it, and see what it costs. You can limit the cost of a task and of a whole day.
- You enter a key for OpenRouter once for all agents of an initiative, with the address you want, such as the one for the EU. An agent can also have its own key, for example with other limits. An extension can supply the key instead. [Model access and connections](page:solution-agent-access) has the details.
- You reload or restart agents in the browser, and sign in to each MCP server once for all agents.
- For each agent, you turn skills, MCP servers, and single tools on or off. Your team shares this choice. You can also ask an agent to do it, because the CLI has commands for it.
- Agents you run yourself, such as Claude Code, keep working. While built-in agents are running, your own agent gets only the tasks that none of them handles. When you stop them, it gets everything again.

## Terms

The words on these pages and in the browser are defined in the [glossary](/views/glossary), in the area Agents.

## Example

You comment on three pages that a limit should be 10 instead of 15 minutes. The editor picks this up with a small model, changes the pages, and finishes each comment with its own result. If one comment asks for a new decision, the editor leaves it open and says so.

In a plan, one agent adds a setting to the code, and the next step is to document it. The second agent receives the result of the first: the name of the setting, its default, and the files that changed. It does not have to search for them.

## Not included

Enforced limits for agents come later. Pi shortens long outputs, and Atelier adds nothing to that for now. The details are on [Agent controller](page:solution-agent-controller), [Built-in agents](page:solution-agent-workers), and [Plan steps with a capability](page:solution-plan-routing).
