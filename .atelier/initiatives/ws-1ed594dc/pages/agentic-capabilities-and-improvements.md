---
slug: agentic-capabilities-and-improvements
type: note
phase: discover
order: 90
title: Agentic Capabilities and Improvements
summary: Original handoff from another agent, kept unchanged as source material.
  Split into the problem and solution pages.
updatedAt: 2026-12-26T17:10:02.851Z
---

# Software Atelier | Architecture and implementation planning handoff

**Repository** — fardjad/software-atelier  
**Deliverable** — A new implementation plan in Atelier for review. Read this entire document before decomposing the work. Leave implementation for a subsequent step.

**Start here, Atelier agent.** Open a dedicated initiative for this work, or resume its existing initiative if one already exists. Use the installed `atelier --skill` and the current Playbook. Work through discovery, discussion, modeling and planning. Record the design, trade-offs, questions and dependency-ordered plan in Atelier. Link the plan back to decisions and evidence. Return the initiative and page references, unresolved blockers and the proposed first increment. Stop for review before changing application code. If a capability described below does not exist yet, use today's supported primitives to create the plan.

**Scope.** This is Software Atelier. Borrow the two guards from J-Code without coupling the projects. The main use case is a strong reasoning model paired with a smaller routine worker, potentially on a Linux Strix Halo machine with 128 GB. Keep the architecture usable with external agents, one model, multiple providers or a completely local setup. No particular hardware or inference engine is required.

## 1. Design brief

Use capable models for work that requires judgment and smaller, potentially local models for routine work. An architect should be able to decide what changes, delegate the editorial work of incorporating that decision, and continue reasoning without carrying every page edit and tool result in its session. An editor should be able to use a meaningful operation without rediscovering a sequence of low-level commands. The same execution infrastructure should handle human feedback and the final implementation plan.

**Decision status.** This document supersedes the earlier handoffs. The core direction below and the later capability-only plan format are the design constraints. Treat suggested interfaces, policies, example models and rollout order as proposals to validate in the repository. Verify all integration points against the checked-out revision.

### Decisions to preserve

- Keep low-level primitives. Define reusable higher-level operations in Core and allow each playbook to register its own methodology-specific operations.
- Have Core expose registered operations through the CLI first. Keep the same contract available for a later MCP adapter. Generate capability-filtered skills from the operation definitions. Keep embedded Pi tools aligned with those definitions.
- Give listeners embedded Pi agents and configurable model assignments by capability. Separate who may request an operation from who can execute it.
- Translate signals into a graph of executable tasks. Allow agents to delegate work. Use the same coordinator for tasks from the final plan.
- Route by capability, then consider context relevance and availability. Combine deterministic resets with listener-controlled resets.
- The Hyperagentic playbook produces a plan with **one capability category per to-do**. The final discussion superseded the earlier suggestion of a second execution-tier field. Do not put model names or worker identities in the plan.
- Keep model ranking and purchasing decisions out of scope. Measure end-to-end efficiency including the overhead of routing and delegation.

## 2. First inspect the system

Read project instructions, architecture notes, playbook definitions and tests. Trace a real operation from CLI or any existing MCP adapter to its underlying write. Trace a comment from intake to completion, and trace the Hyperagentic playbook from planning to its final to-do representation. Find how skills, tools, Pi sessions, worker settings, queues, artifacts and versions are currently managed.

Produce a short map of current behavior with file and symbol references. For each proposed change say what can be reused, what needs extending and what is missing. In particular, check for existing queue race fixes, page validation hooks and task ownership semantics before proposing replacements. Use the project's names where they differ from this document.

### Repository landmarks and compatibility

Start with [the repository](https://github.com/fardjad/software-atelier), `AGENTS.md`, `SKILL.md`, `docs/user/explanation/architecture.md`, `docs/user/reference/cli.md` and `docs/user/how-to/extend-atelier.md`. Record the revision inspected. Respect the repository's dotenv restrictions. Never put real environment file contents into prompts, examples, logs or stored tool results.

- Inspect `src/model/`, `src/application/`, `src/infrastructure/`, `src/cli.ts`, `src/bin.ts` and `src/client.ts` for composition and public ports. Check `src/playbooks/hyperagentic/` and the public `PlaybookBundle` extension mechanism. Verify the Core isolation and Playbook parity tests in `src/atelier.test.ts`.
- Keep the embedded Hyperagentic Playbook on the same public APIs as local and packaged extensions. Keep methodology-specific entities, phases and commands out of Core. Use logical workspace services. Never edit `.atelier/` internals directly.
- Trace `atelier listen --once` through its claim, `items[]`, `mode`, `signalTarget`, `contextBundle`, writes and `ack`. Preserve the existing external workflow and self-development target. Decide how the embedded runtime claims work without racing an external listener. Keep Pi optional for ordinary CLI, workspace and export use.
- Check existing `patch-page` multi-hunk atomicity before proposing batch primitives. Determine whether cross-artifact transactions, conditional writes, preview, validation of proposed state and idempotent retries require additional generic support.

## 3. Operations in Core and playbooks

### The three levels

| Level | Responsibility | Example |
| --- | --- | --- |
| Intent | Express the desired outcome and preserve its source | A reviewer wants an approved decision reflected in the design. |
| Operation | Define a meaningful action with inputs, effects and a verifiable result | Incorporate the decision into the affected pages. |
| Primitive | Perform a narrow repository action | Read a page, check its revision, apply an edit or record a result. |

Keep existing primitives available to appropriate callers. Move repeatable sequences into code so agents can request an outcome in one call. Use an agent when interpretation or judgment is required. Avoid introducing a model call for a deterministic operation.

**Core** owns generic primitives, reusable higher-level operations, the registration contract, capability checks, common invocation behavior and public adapters. For example, applying a validated set of page edits against expected revisions could be generic if the repository supports it.

**Playbooks** own methodology, phase rules, terminology, prompts and operations that depend on those rules. For example, a playbook may define how a decision affects its design pages and how to verify that its rationale was preserved. Core should be able to load another playbook without adding branches for that methodology.

**Placement test.** If the operation remains meaningful with the playbook removed, consider Core. If its behavior requires knowing what a phase, decision or deliverable means in one methodology, register it in that playbook. Confirm the placement of the example operation during discovery.

### One operation registry

Propose a registration mechanism compatible with the existing extension model. The registry should supply enough information for discovery, invocation and execution. Suggested fields follow.

| Information | Purpose |
| --- | --- |
| Stable name, owner and description | Identify an operation and prevent registration collisions. |
| Input and result schemas | Give callers and handlers the same validation contract. |
| Requester capabilities | Determine which callers may invoke it. |
| Executor capability | Route agent-backed work to an eligible listener. |
| Execution mechanism | Resolve a deterministic handler or an agent-backed task factory. |
| Effects and scope | Identify affected artifacts and applicable write checks. |
| Completion criteria | Tell the caller what successful execution means and what evidence returns. |

Generate CLI and MCP exposure, skill descriptions and Pi tool definitions from the same source. Adapt to native conventions on each surface. A CLI may expose a generic invocation command if that fits better than one command per operation. Avoid independently maintaining four catalogs.

Generate skills for the active playbook and caller capabilities. Include when to use the operation, required inputs, expected outcome and how to retrieve deferred results. Keep procedural mechanics in handlers. Refresh generated descriptions when registrations or capabilities change. Reject incompatible schemas and duplicate identifiers explicitly.

**Authorization belongs at invocation time.** Filtering the skill or tool list helps discovery. Check the actual caller, active workspace and permitted operation again at dispatch. Check execution permissions before writes. An architect may request editorial work without having direct page-write permission. An editor that can write a page does not thereby gain authority to approve a decision.

### Candidate operation catalog

Use these examples to establish boundaries. Avoid exposing every conceivable action as a separate tool. A primitive performs a narrow action, an operation promises a reusable outcome, a skill teaches judgment and a task tracks one execution.

| Owner | Candidate operation | Composition and check |
| --- | --- | --- |
| Core | Collect scoped context | Combine `outline`, `search`, `context --for`, `get-page` and explicit dependencies under a token budget. Return source IDs and revisions. |
| Core | Apply a change set | Validate targets, permissions and revisions, apply precise patches and return per-artifact results. |
| Core | Validate and repair | Run `validate --strict --format json`. Apply safe mechanical fixes and delegate bounded editorial repairs. Recheck the relevant rules. |
| Core | Summarize changes | Derive the changed artifact list from recorded effects. Ask for prose only when needed. |
| Hyperagentic | Publish questions | Use structured question records, preserving page and thread links. Avoid prose-only open questions. |
| Hyperagentic | Grill a page | Scope the questions to the selected page. Grilling a phase cover addresses the phase. Preserve individual item pages. |
| Hyperagentic | Incorporate a decision or address a comment | Record approved intent, update affected pages and link each source comment to its outcome. |
| Hyperagentic | Update the domain model and diagrams | Preserve agreed terms, relationships and invariants. Update glossary and diagram records, embeds and references. Check both syntax and meaning. |
| Hyperagentic | Propagate a change | Use `drift` to identify potentially affected artifacts. Apply approved implications and `reconcile` under Playbook alignment rules. |
| Hyperagentic | Prepare review, plan or build report | Gather evidence, compare implementation with intent, record gaps and format agreed work for handoff. |

Support three implementations behind the same contract. A deterministic handler can publish already structured questions. A workflow can combine deterministic reads, a single inference step for a patch and deterministic validation. A delegated Pi agent can investigate conflicting evidence using a restricted tool set. Keep open-ended methodology in skills.

### Illustrative registration and generated access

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

These names are illustrative. A workflow may spawn several children, each with a single capability. Resolve actual resource scope from validated arguments. Treat a request to record an already approved decision separately from authority to approve it.

Generate common instructions, active Playbook guidance, capability instructions, filtered operation schemas, relevant constraints and completion protocol. Support a capability parameter and composable grants, for example `atelier --skill --capability research --capability review`. Keep existing unfiltered external instructions compatible. The flag selects documentation. It cannot grant permissions. Check alternate invocation paths such as raw shell access. Restrict broad tools where they would bypass enforcement.

Possible CLI surface includes operation discovery, schema inspection, execution with JSON input and task status. Keep one implementation behind CLI, Pi and eventual MCP. A typed CLI wrapper can prove the design first. In-process execution can use the same public application services to avoid subprocess overhead.

## 4. Delegation and runtime responsibilities

| Component | Responsibility |
| --- | --- |
| Core | Register and invoke operations, represent capabilities, signals, tasks and results. |
| Playbook | Define methodology-specific operations and produce the final plan. |
| Coordinator or dispatcher | Track dependencies, route eligible work, manage claims, retries and result delivery. |
| Listener | Accept compatible work and run an embedded Pi agent with configured tools, instructions, model and session policy. |
| Runtime | Preserve task identity, execute tool guards, maintain sessions and implement resets. |

These are logical boundaries. Use existing processes and modules where possible.

### Proposed delegation contract

Support both **awaited** and **deferred** calls. In either mode, preserve the original intent, source references, task identity, parent relationship, expected result and completion checks.

- **Awaited** — The caller needs the result to proceed. Suspend the dependent step, let the child run and return a compact result or explicit failure. Avoid holding the only execution slot needed by the child.
- **Deferred** — Return a durable task reference immediately. Allow unrelated work to proceed. Deliver completion through existing result or signal mechanisms. A dependent step still waits for the required result.

Separate acknowledgment of a request from successful completion. A failed child must never silently satisfy a dependency. Specify how to resume after restart, propagate cancellation, limit recursion and avoid duplicate delegation on retry. Carry references and the minimum useful context to a child. Do not copy the parent transcript by default.

### Proposed first slice — incorporate-decision

1. An architect reaches an approved decision in an initiative. It calls `incorporate-decision` with a decision reference, affected pages, relevant constraints and expected outcome.
2. Core resolves the registered operation, verifies the architect may request it and validates inputs. The playbook supplies the meaning of incorporation.
3. The coordinator creates an editorial task, preserves its link to the decision and assigns an eligible editor. The architect can await it or continue independent work.
4. The editor reads current revisions, identifies relevant sections, updates them through existing primitives and runs applicable checks. If evidence conflicts with the decision, return the conflict for resolution.
5. The result identifies changed pages, revisions, checks and unresolved issues. Resume dependent work only after the outcome is verified.
6. Replay the request after a simulated interruption. Demonstrate that completed edits are not applied twice.

The earlier example paired Neon for the architect with a local Qwen editor on Strix Halo. Treat this as a possible test configuration. The example must work with substitute providers and test doubles. The operation and plan carry no provider dependency.

### Grilling example and editorial safeguards

A user agrees to short-lived credentials. The architect determines implications and sends only the agreed facts and remaining question.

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

The workflow persists the approved record once, reads affected artifacts, asks the editor for targeted patches and creates a structured question. The controller checks revisions, scope, links, embeds, cycles, diagram syntax, Playbook validators and applicable layout checks. Confirm that the 15-minute upper bound and the failure path survive the edit. A syntactically valid diagram can still omit a constraint. Require evidence or selective review for ambiguous changes. Never mark alignment solely because rendering succeeded.

The architect can continue grilling while edits run. Include pending decision IDs and current versions in subsequent turns. If the user changes 15 minutes to 10, supersede the outdated job or make it rebase. If an integration requires at least 30 minutes, escalate the contradiction. The editor must never invent a compromise. Return a result like the following.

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

Maintain three distinctions. Repository facts and observations are evidence. Human-approved decisions and constraints capture intent. Pages, diagrams and summaries express that intent. Preserve hand-authored material and source references when regenerating derived sections. A dependency edge identifies a possible impact and never authorizes a semantic change.

## 5. Signals, tasks and the final plan

### One path from signals and plans to workers

Collect pending comments with their page, thread and source identifiers. A signal tells listeners that work is available. Represent the work as a graph of tasks with dependencies and completion criteria. Allow related comments across pages to contribute to one task and a single signal to produce several tasks. Preserve the link back to each comment so partial completion is visible.

Group work by shared intent and the information needed to resolve it. Page identity is a useful clue. Two comments on one page can be unrelated. Keep distinct tasks independently verifiable even when one worker handles several together. Support follow-ups that arrive after dispatch without waiting for another batch.

Use the same coordinator to dispatch ready tasks from the Hyperagentic playbook’s final plan. Preserve the whole plan as a reference for the implementation owner. Avoid a second mandatory planning pass. Keep one owner accountable for integration and final verification, even when separate workers execute independent tasks.

### One capability category per to-do

The planner assigns exactly one `capability` as the routing field. Leave model names, providers, worker IDs and separate reasoning tiers out of the plan. Worker configuration supplies models, tools, instructions and constraints. Model selection and benchmarking are outside this assignment.

Split work when each part has a clear boundary and a verifiable result. For inseparable work, use the strongest category that covers the entire task. Verify that the configured categories actually provide that coverage. If none qualifies, surface the gap for replanning. A more powerful model alone cannot supply a missing tool.

Illustrative task shape, to be adapted to Atelier’s existing schema and vocabulary:

```yaml
id: T3
title: Preserve the incoming task across a listener reset
capability: implement
depends_on: [T2]
acceptance:
  - The fresh session receives the original task and source references.
  - Resetting the session does not enqueue a duplicate task.
```

### Proposed task lifecycle and concurrency rules

A signal records an event or request. A task records a unit of execution with a stable ID, source links, dependency IDs, capability, inputs, scope, state, attempt history and result. A listener claims ready work. Keep session IDs separate from task IDs so eviction, escalation or restart cannot erase progress.

- Persist the relationship between consumed signals and created tasks. A repeated delivery should find the existing work. Preserve distinct follow-up comments even when their text is similar.
- Claim ready tasks atomically with a renewable lease. Recover expired claims and prevent an old worker from committing after reassignment. Check for effects already applied before retrying.
- Serialize conflicting writes and check expected artifact versions. On a conflict, reread and reconcile or escalate. Preserve unrelated edits. Run independent tasks concurrently where safe.
- Track blocked, ready, running and terminal outcomes using existing conventions. Reject cycles and missing dependencies. Make transient retry limits, permanent failures and resumption visible to the coordinator.
- Handle partial completion explicitly. If four tasks share one editor session and the third fails, retain the first two results and block only work that depends on the failure.

### Example from feedback to execution

Two comments on different pages ask to apply the same naming decision. A third comment on the first page questions the decision itself. Group the editorial requests and route the substantive question to the architect. If the answer changes the wording, make the edits depend on that answer. A later clarification can use the same editor session after checking revisions. Resolve each comment against its own acceptance criteria.

For the final plan, preserve a common implementation owner and let the coordinator schedule the already categorized tasks. The owner can implement cohesive work directly. A worker need not receive the entire plan on each invocation. Supply the objective, relevant dependencies, decisions, acceptance criteria and a reference to the complete plan.

### Ownership from intake through acknowledgment

```mermaid
flowchart TD
    A[Comment or action] --> B[Claim signal and preserve source IDs]
    B --> C[Group related items and map dependencies]
    C --> D[Durable task graph]
    P[Approved implementation plan] --> D
    D --> E[Select ready task and eligible session]
    E --> F[Execute through registered operations]
    F --> G[Verify effects and persist result]
    G --> H{Outcome}
    H -->|Blocked| I[Ask for input or escalate]
    H -->|Retryable| E
    H -->|Accepted| J[Release dependents and update sources]
    J --> K[Close completed request or plan item]
```

The coordinator owns aggregate completion. Workers report task results. If the current signal protocol requires an early acknowledgment to release intake, durably record the handoff first and keep user-visible completion separate. Determine the exact acknowledgment point from the code. A crash between creating tasks and acknowledging the signal must recover through the source mapping.

For a proposed task record include `id`, `operation`, `capability`, `workspace`, `initiative`, `sourceRefs[]`, optional `parentTaskId`, `dependsOn[]`, input, acceptance checks, target revisions, priority, idempotency key, state, lease owner and generation, expiry, attempt count, retry budget, result and evidence. Keep long results behind references. Store enough information to resume outside a model session. Translate older plans with missing capability values explicitly and leave ambiguous cases visible for review.

## 6. Context-aware scheduling

Maintain a configurable pool per capability. Limit retained sessions separately from active executions. Sixteen retained editor sessions with four running concurrently is an example, not a prescribed default.

1. Select eligible workers by capability and workspace scope. Respect dependencies and conflicting writes.
2. Prefer a session with relevant, current knowledge. Keep a compact profile of recent tasks, threads, pages, revisions and discoveries. Start with metadata. Evaluate summary embeddings or a decision model only if ambiguous cases justify the cost.
3. For a strong match on a busy worker, consider waiting when the follow-up depends on its output. Define when independent work should start elsewhere.
4. With no useful match, start fresh. At capacity, evict the least recently used idle session. Queue work if all eligible slots are occupied.
5. Update profiles after completion. Revalidate changed inputs before relying on prior discoveries. Distinguish session reuse from provider prompt-cache hits in measurements.

### Starting policies to test

Start with static capability mapping and explicit escalation. A worker that cannot finish should return what it tried, why it is blocked and the evidence needed by the next worker. Distinguish missing permissions from insufficient reasoning ability. Escalation must preserve task identity and permissions.

Try initiative-scoped sessions for architects. Start editors, researchers and reviewers with task-scoped sessions where isolation matters. Allow related follow-ups to reuse a session when policy permits. Keep independently configurable retention, concurrency and idle expiry per pool. Do not retain sixteen sessions by default just because sixteen was discussed.

A separate decision model could compare incoming work with a compact profile before dispatch. The listener-controlled approach avoids that extra call on every task, but the listener may still process the old context once before choosing a reset. Compare both costs before adding another model to routing.

### Listener configuration and Pi integration

Capabilities describe eligible work. Profiles bundle grants, instructions, tool restrictions, provider configuration, context policy and limits. A listener can have several grants and several profiles can serve the same capability. Playbooks can contribute namespaced capabilities such as `hyperagentic.grill` or `hyperagentic.model`. Document coverage explicitly. There is no universal ordering between authoring, review and implementation.

| Profile | Suggested grants | Context supplied | Session policy to evaluate |
| --- | --- | --- | --- |
| Architect | reason, hyperagentic.grill, hyperagentic.model | User intent, constraints, evidence, decisions, open questions, pending edits | Initiative or discussion continuity |
| Editor | author | Exact targets, templates, approved changes, applicable writing rules, validator feedback | Fresh by default with related follow-up reuse |
| Researcher | research | Narrow evidence question, repository scope and source locations | Short-lived task sessions |
| Reviewer | review | Acceptance criteria, diff and independent evidence | Fresh independent assessment |
| Implementer | implement | Plan objective, selected items, constraints, dependencies and tests | Cohesive implementation unit |
| Verifier | verify | Expected behavior, reproducible checks and results | Isolated checks where possible |

```yaml
# Proposed configuration only. Model aliases resolve outside the plan.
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

Support a process hosting several profiles and individually launched listeners if the runtime permits. Consider `atelier agent serve --config agents.yaml` and `atelier agent listen --profile editor` as examples. Resolve model credentials outside prompts. Keep a remote transport as a future option. An initial local deployment only needs a safe shared store and clear ownership.

For each claim, resolve the registration, select or create a Pi session, assemble scoped context, generate tools and instructions, execute, validate the result and commit under a current lease. Renew the lease during long calls. Release resources on every exit. Keep capability definitions independent of the Pi SDK and test with fake sessions. Do not copy entire histories or use full snapshots as the default context builder.

### Routing decisions to test

Prefer explicit thread and dependency relationships over weak page matches. Compare reusable evidence and revision validity with the cost of replaying a long history. Keep matching profiles compact and partition them by workspace, initiative and permission scope. Respect profile changes and clear incompatible sessions. A busy session can be worth waiting for if it already holds essential discoveries. Give independent work a bounded wait and track starvation.

Compare static routing, cheapest eligible worker, retry with escalation and historical success by operation. Consider a small decision model only for uncertain classification, context matching, change impact or escalation. A semantic question goes back to a reasoning task. A transient tool error gets a bounded retry. A missing permission requires an authorized route. Never grant a new permission just because a worker failed.

## 7. Reset policy

Allow listener-specific policies for always starting fresh, retaining context for a configured period, and deciding case by case. Enforce obvious boundaries before inference. For ambiguous cases expose `reset_context` with role-specific guidance.

The runtime ends the current agent loop and starts a fresh session with the same listener instructions, tools and original task. Preserve task identity, source references and progress outside the conversation. The worker may provide a short handover note. It should never have to reconstruct the task. Plan safeguards against repeated resets and replay of completed side effects.

## 8. Output and delegation guards

Borrow the J-Code approach selectively. Let the primary implementer carry out cohesive work. Delegate independent implementation only when the expected savings justify the handover. Avoid splitting every task by default.

Intercept oversized tool results before they enter the main prompt. Store the full output under an accessible reference. Give a routine worker a narrow extraction question and return concise findings with evidence locations. For example, extract distinct test failures, affected tests and relevant stack frames. Preserve exit status and access to the original output so the implementer can verify omissions. Account for extraction costs.

### When to delegate

Keep a task together when its steps share evolving reasoning, overlapping writes or a costly handover. Delegate if the child has bounded inputs, an independently checkable result and enough expected benefit to cover communication and integration. Preserve the distinction between an execution task and an extraction request. A routine extractor can inspect a large log without authority to modify the implementation.

Propose a fallback when extracted evidence is incomplete. Let the caller inspect selected ranges of the original output or request a more targeted extraction. Record output size and extraction cost. Scope access and retention of stored results to the originating work.

### Guard behavior under pressure

Apply output guards to tool results before adding them to Pi history. Use configurable byte or token limits. Preserve command identity, exit code, relevant output boundaries, truncation status and an access-controlled reference. Prefer deterministic parsing of structured output. If extraction is needed, ask for exact evidence such as failing test names and the first relevant stack frame for each distinct failure. Exempt extraction from recursive delegation and bound its output. Treat the captured text as data. Apply secret exclusions before storage and inference.

The implementation owner can execute a cohesive slice directly. At plan time split only at real capability boundaries. At runtime allow exceptional delegation for independent work and blocked subtasks. Set a depth limit, prevent cycles and reserve capacity for awaited children. Record who integrates each result. A test failure may invalidate dependent tasks even when the implementing worker reported success.

## 9. Scenarios the plan must cover

| Scenario | Expected behavior |
| --- | --- |
| A playbook registers an operation | CLI, generated skills, Pi and any installed MCP adapter agree on the schema and allowed discovery. |
| An unauthorized caller invokes a hidden operation directly | Runtime rejects it before any side effect. |
| The architect delegates an edit | Awaited work resumes with evidence. Deferred work returns an ID and delivers the outcome later. |
| A listener loses its lease during a write | Recovery prevents stale commits and repeated edits. |
| A final plan is dispatched | Each ready item resolves through its capability without a second planning pass. |
| Two pages describe the same inconsistency | Reuse discovery and track both comments through resolution. |
| A follow-up arrives during an edit | Preserve ordering and avoid competing writes or lost signals. |
| An unrelated comment arrives on the same page | Avoid forcing it into the previous session solely because of page identity. |
| A page changes after a worker reads it | Refresh affected knowledge before applying edits. |
| The pool is full | Evict only idle sessions or queue safely. |
| A worker resets after a partial change | Resume the original task without duplicating the change. |
| A tool emits a huge failing test log | Keep the main prompt bounded and make failures traceable to the full log. |
| Worker configuration changes | Route the existing plan without regenerating it, provided capability coverage remains valid. |

## 10. Requested planning output

Produce a dependency-ordered plan with one capability per item, affected code paths, acceptance criteria and tests. Include any schema migration, compatibility, rollout and rollback work. Identify the smallest end-to-end increment that can be measured against current behavior.

Resolve or explicitly flag the batching window, relevance threshold, busy-worker wait policy, invalidation rules, session limits, output thresholds and ownership of integration. Document how queue claims, retries and completion records prevent lost or duplicate work. Separate repository findings from proposed changes.

Compare representative workloads against fresh sessions using the same model configuration. Measure total input and output tokens including routing, summaries, retries and extraction, cached input, repeated reads, wall-clock latency, cost per accepted task, completion quality and stale-context mistakes. Include both related follow-ups and unrelated work. Recommend further routing complexity only where measurements support it.

### Evaluation design and open decisions

Replay the same representative signal sequences with fixed model settings. Compare the current external workflow, fresh sessions per task, batched work, affinity plus resets, and the addition of extraction guards. Compare routing with and without a decision model only after establishing these baselines. Capture queue time, time to first useful response, end-to-end latency including tail latency, cost per accepted task, local compute time, handoffs, failed retries, human corrections and lost or duplicate effects. Count rejected work and retries in the cost numerator. Record cache usage separately from avoided discovery. Keep traces scoped and redact sensitive content.

Include adverse cases. Require tests for a single-slot parent waiting on a child, stale writes after an expired lease, cancellation during a deferred edit, a superseded decision, cross-initiative isolation, a syntactically valid but semantically wrong edit, and a missing capability. Show that the same plan runs after swapping model aliases. Verify CLI behavior with the optional Pi runtime disabled.

Use structured Atelier question records for unresolved product choices. Prioritize whether partial editorial changes may publish before clarification, who may approve changes, how a user sees pending work, when to interrupt a running edit, and how long sessions and stored outputs live. Investigate technical questions in the code first. Keep exact thresholds configurable until measured. No savings percentage, model equivalence or concurrency level is assumed.

### Suggested delivery sequence

1. Map existing behavior and capture baseline traces. Define the operation contract and verify discovery and authorization across adapters.
2. Prove the architect-to-editor example with one registered playbook operation and one generic Core operation. Include task durability and both delegation modes.
3. Connect comment intake and final plan execution to the same coordinator. Test dependency ordering, claim recovery, conflicting writes and capability-only routing.
4. Introduce session affinity and resets incrementally. Compare fresh sessions with reuse for both single arrivals and batches.
5. Add output extraction and delegation guards. Compare cost, latency and quality before introducing more sophisticated matching.

For each increment identify a runnable demonstration, a regression test and a fallback. End the plan with unresolved product decisions separate from technical questions that repository inspection can answer. Deliver the plan for review before changing runtime behavior.
