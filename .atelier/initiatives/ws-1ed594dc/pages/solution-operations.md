---
slug: solution-operations
type: note
phase: discuss
order: 23
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-operations
  - dec-plan-affected-pages
  - problem-low-level-operations
title: Shared operations
summary: Let Core and Playbooks define complete pieces of work that agents call
  with one command.
updatedAt: 2026-12-26T19:30:34.679Z
---

Addresses [Agents rebuild the same steps](page:problem-low-level-operations).

The [first plan](page:agentic-plan) built the contract, "apply a change set", and "incorporate a decision" on 2026-12-26. The other candidates below are not built.

## Proposal

Add operations on top of the existing small commands. An operation has a name, an input format, a result format, and a check that shows whether it worked. Core and Playbooks register operations in the same way. The CLI and the generated agent instructions both read from that one list.

A generic command such as `atelier operation run <name>` fits the existing decision to avoid Playbook-specific CLI commands.

An operation is ordinary code where possible. It uses a model only for steps that need judgment.

## Where an operation belongs

If it still makes sense without the Playbook, it belongs in Core. If it needs to know what a decision or phase means, it belongs in the Playbook.

| Owner | Candidate | What it does |
| --- | --- | --- |
| Core | Collect context | Gathers related pages and records within a size limit |
| Core | Apply a change set | Edits several pages and records after checking revisions |
| Core | Validate and repair | Runs validation and applies safe mechanical fixes |
| Core | Summarize changes | Lists what changed from recorded results |
| Playbook | Incorporate a decision | Updates the affected pages and links them to the decision |
| Playbook | Address a comment | Makes the requested change and links the result |
| Playbook | Publish questions | Creates structured questions linked to their page |
| Playbook | Grill a page | Asks questions about the selected page only |
| Playbook | Update the domain model | Changes glossary terms and diagrams together |
| Playbook | Propagate a change | Finds drifted pages and applies approved effects |
| Playbook | Prepare a review, plan, or report | Collects evidence and lists gaps |

## Example

After you approve "credentials expire within 15 minutes", an agent calls "incorporate a decision" with the decision and target pages. The operation returns the changed pages, their revisions, the checks it ran, and any conflict it found. It must not invent a compromise when a page contradicts the decision.

## Tradeoffs

Start with very few operations. Each one becomes a public contract that extensions may rely on. "Apply a change set" and "incorporate a decision" would test both owners. Passing validation does not prove that the meaning survived, so results also need evidence that a person or reviewer can check.
