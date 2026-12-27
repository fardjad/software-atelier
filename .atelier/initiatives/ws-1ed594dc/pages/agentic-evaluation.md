---
slug: agentic-evaluation
type: note
phase: discuss
order: 29
parentSlug: agentic-solutions
dependsOn:
  - agentic-problems
  - dec-agentic-capabilities
title: Examples and evaluation
summary: Detailed examples, test scenarios, and measurements kept from the
  original handoff.
updatedAt: 2026-12-26T22:18:48.207Z
---

These details support the [proposals](page:agentic-solutions). They are suggestions from the original handoff and nothing here is decided. Names and fields can change.

## Examples

### Registering an operation

For [Shared operations](page:solution-operations). Besides these fields, an operation needs a description and a check that shows whether it worked.

```yaml
id: hyperagentic.incorporate-decision
availableTo:
  anyOf: [reason, review]
inputSchema: ./schemas/incorporate-decision.input.json
outputSchema: ./schemas/incorporate-decision.result.json
execution:
  kind: workflow
  handler: ./operations/incorporate-decision.ts
  childCapability: author
effects:
  reads: [decision, dependencies, targetPages]
  writes: [approvedRecords, targetPages]
```

### Requesting an edit

The requesting agent sends agreed facts and open points, not its conversation.

```yaml
decisionRef: D42
sourceComments: [C7, C9]
approved:
  - Credentials expire within 15 minutes.
  - Long-lived credentials are prohibited.
preserve:
  - Existing identity provider and authorization model
implications:
  - Show renewal and renewal failure in the authentication sequence.
unresolved:
  - What happens to in-flight requests during expiration?
```

If you change 15 minutes to 10 while the edit is running, the agent stops and a new request replaces the old one. If an integration needs at least 30 minutes, the editor reports the conflict.

### Returning a result

```json
{
  "taskId": "T42",
  "status": "needs_input",
  "decision": "D42",
  "updated": [{"page": "authentication", "revision": "r13"}],
  "pending": ["in-flight-request-policy"],
  "questions": ["Q8"],
  "checks": ["diagram syntax passed", "expiry bound preserved"]
}
```

### Task fields

For [Tracked tasks](page:solution-tracked-tasks).

| Group | Fields |
| --- | --- |
| Identity | `id`, `workspace`, `initiative`, `sourceRefs[]`, `parentTaskId` |
| Work | `operation`, `capability`, input, acceptance checks, target revisions, priority |
| Order | `dependsOn[]`, state |
| Claim | Owner, claim number, expiry |
| Retries | Attempt count, retry limit, idempotency key |
| Outcome | Result and evidence, with long output stored by reference |

### Configuring agents

For [Built-in agents](page:solution-agent-workers). Model names refer to settings kept outside the plan.

```yaml
listeners:
  - id: architect
    capabilities: [reason, hyperagentic.grill, hyperagentic.model]
    model: reasoning-provider
    maxActive: 1
    session: {scope: initiative}
  - id: editor
    capabilities: [author]
    model: local-editor
    maxActive: 2
    session: {scope: task, reuseRelated: true, maxRetained: 8}
routing:
  author:
    prefer: editor
    onSemanticAmbiguity: request-judgment
```

## Test scenarios

| Scenario | Expected behavior |
| --- | --- |
| A Playbook registers an operation | The CLI, agent instructions, and built-in agents agree on its format and who may use it |
| An agent without permission calls an operation by name (later, once limits are enforced) | It is rejected before anything changes |
| The architect delegates an edit | Waiting work resumes with evidence. Other work receives a task ID now and the result later |
| An instance loses its claim while saving | The old instance cannot save, and no edit is repeated |
| A final plan is started | Each ready step goes to a suitable agent without another planning pass |
| Two pages have the same inconsistency | The finding is reused, and both comments are tracked until resolved |
| A follow-up arrives during an edit | Order is kept, and no edit or signal is lost |
| An unrelated comment arrives on the same page | It is not forced into the earlier session |
| A page changes after an instance reads it | The instance reads it again before editing |
| All sessions are in use | Only an idle session is closed, or the work waits |
| An instance clears its context after part of a change | It continues the original task without repeating the change |
| A tool prints a very large failing log | The conversation stays small, and each failure links to the full log |
| Agent settings change | The existing plan still runs if its capabilities are covered |

The parts about expired claims and outdated page revisions are already covered for signals by `src/concurrency.test.ts`. Tasks would need the same tests.

Also test these difficult cases:

- A waiting parent uses the only slot its child needs.
- A delegated edit is cancelled while running.
- A decision is replaced while work based on it is running.
- Work in one initiative does not reach another.
- An edit has valid syntax but the wrong meaning.
- No agent has the required capability.
- The CLI works with the optional runtime disabled.

## Measurements

Replay the same signals with the same model settings, and compare:

1. Today's external agent workflow
2. A new session for each task
3. Batched work
4. Session reuse with resets
5. Large output handling added

Include related follow-ups and unrelated work. Test a separate model for routing only after these results are known.

| Measure | What to include |
| --- | --- |
| Tokens | Input, output, cached input, routing, summaries, retries, and extraction |
| Cost per accepted task | Rejected work and retries count toward the cost |
| Time | Queue time, first useful response, total time, and the slowest cases |
| Repeated work | Pages read again, handovers, and failed retries |
| Quality | Human corrections, mistakes from outdated context, and lost or repeated edits |

Report cache savings separately from avoided reading. Remove sensitive content from recorded traces.

## Suggested order from the handoff

This is kept as input for planning and is not a plan.

1. Record current behavior and a baseline, and define the operation format.
2. Try one architect-to-editor example with one Playbook operation and one Core operation.
3. Run comments and plan steps through the same task system.
4. Add session reuse and resets, and compare them with new sessions.
5. Add large output handling and delegation limits before trying more complex routing.

Each step should have a demonstration, a regression test, and a way back.
