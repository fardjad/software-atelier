---
slug: solution-agent-workers
type: note
phase: discuss
order: 26
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-general-assistant
  - dec-agentic-partial-edits
  - dec-agentic-workers
  - problem-expensive-context
  - solution-capabilities
  - solution-operations
  - solution-tracked-tasks
  - dec-agentic-capabilities
  - dec-agentic-six-agents
  - dec-agentic-scout-calls
  - dec-agentic-self-dev
  - dec-agentic-step-checks
  - dec-agentic-reply-agent
title: Built-in agents
summary: Let Atelier run agents itself, so a strong model can hand routine edits
  to a cheaper one.
updatedAt: 2026-12-27T02:15:55.829Z
---

Addresses [One session pays for everything](page:problem-expensive-context).

## Proposal

Atelier can run its own agents using the Pi SDK. They run in a separate process, described in [Agent controller](page:solution-agent-controller). Each agent is configured outside the plan with a model, instructions, tools, and limits. A strong model decides what should change and requests the edit. A smaller model, possibly running locally, makes it.

Pi stays optional. The CLI, workspace, and static export must work without it.

```mermaid
sequenceDiagram
    participant R as Architect
    participant A as Atelier
    participant E as Editor
    R->>A: Request "incorporate decision"
    A-->>R: Task reference
    A->>E: Decision, target pages, constraints
    Note over R: Continues with its task
    E->>A: Changed pages and checks
    A-->>R: Short result or conflict
```

The requesting agent can wait for the result or continue and receive it later. The editor gets the references it needs and not the whole conversation.

If part of a request waits for your answer, the editor publishes the edits that do not depend on it and marks the other pages as waiting.

## Which agent for which task

You chose these six agents. The table covers the pages, records, and requests that exist in Atelier today. The model levels are a judgment and have not been measured.

| Work | Examples in Atelier | What it needs | Agent | Model |
| --- | --- | --- | --- | --- |
| Find and extract | Sources, facts from Confluence, Jira, or the code | Search, exact quotes, a link to the source | Scout | Small |
| Decide and design | Problem briefs, decisions, grilling, domain models, architecture pages, writing a plan, handling your answers | Weighing options, seeing what is missing | Architect | Strongest |
| Write and update | Applying a decision to pages, simple comments, glossary, documentation, build reports | Following clear input, plain writing | Editor | Small or medium |
| Change code, clear steps | Plan steps with a known approach and checks | Good coding, running tests | Implementer | Medium |
| Change code, hard steps | Migrations, concurrent work, unclear bugs, new contracts | Design while coding | Architect | Strongest |
| Review | Plans before you approve them, code after risky steps, contradictions between pages | Finding what others missed | Reviewer | Strong, preferably a different one than the author used |
| Run checks | Tests, types, format, workspace validation | Nothing to judge | No separate agent. The agent that did the step runs the commands | None |
| Everything else | Chat, questions about the project, small mixed requests | Being broadly useful | Assistant | Medium |

### Points to weigh

- A small model finds facts well, but it may miss that two sources contradict each other. The scout therefore returns quotes with links, and the architect judges them.
- Whoever writes the plan decides whether a code step is clear or hard, by giving it the capability `implement` or `implement-hard`. If a clear step turns out to be hard, the implementer stops and says so.
- Reviewing every step with a strong model costs a lot. Review the plan, the risky steps, and the final result. Commands check the rest.
- A cheap model that needs three attempts can cost more than a better one that needs one. Cost tracking for each agent will show this.

### Sending the scout

The architect needs to know whether the tests pass and expects a long log. It asks the scout: "Run the tests. Which ones fail, and what is the first error for each?" The scout does this in its own context with a small model. The architect gets a short answer with exact quotes and the location of the full log.

- Use the scout for full test runs, long logs, searches across many files, and long documents.
- Do not use it for short commands, where handing over costs more than it saves, or for anything that needs judgment.
- The scout does not edit or decide, and it cannot call another agent.
- A scout that another agent sent starts even if the maximum is reached, so no agent waits for a scout that cannot start.

The scout can miss something. The quotes and the full log make that easier to notice.

### What Auto does

| You send | Goes to |
| --- | --- |
| A comment, or a decision that you accept and apply | Editor |
| A reply | The agent that handled the thread last |
| A Self-Dev comment, which asks for a change to Atelier itself | Implementer |
| A request to grill, or an answer to a question | Architect |
| A source to fetch | Scout |
| A plan to execute | Each step to the agent with its capability |
| Anything else | Assistant |

## Tradeoffs

This is the largest proposal. It makes Atelier responsible for running agents, model credentials, and failures that external tools handle today. Nobody has to use the built-in agents. While they are running, they go first, and an external agent gets only the tasks that none of them handles. Without them, it gets everything.

Handing over a task also has a cost. Delegate only when the input is limited, the result can be checked separately, and the saving is likely to exceed the handover. Tasks that share reasoning or edit the same files should stay together.

The scout cannot send another agent, so instances never wait for each other in a chain.

## How we would know it works

Compare the same set of signals with today's workflow. Count all tokens, including handovers and retries, and measure the cost per accepted result, the time taken, and the number of human corrections.
