---
slug: problem-documentation-lists-four-phases
type: problem-brief
phase: discover
order: 120
title: The documentation leaves out the phase Impact
summary: The glossary and the architecture page describe the embedded Playbook
  with four phases, but it has five.
updatedAt: 2027-01-02T02:31:38.151Z
createdBy: &a1
  actorId: 6ecc13a8-87ee-44df-9f1a-f7f72cff0e7b
  name: Fardjad's Claude
  kind: cli
  keyId: c5b880f3-1a45-486c-b0d4-8671783f362d
updatedBy: *a1
---

## Problem statement

The embedded Playbook has five phases: Discover, Discuss, Model, Plan, and Impact. Two places in the documentation still describe it with four, from before Impact became a phase. Whoever reads them learns that the work ends with the plan.

## Who is affected

- People who read the glossary to learn what a Playbook is. They do not see that measuring the result is a phase of its own.
- Agents that take their words from the glossary. They can repeat the old list on other pages.

## What we know

- The Playbook defines five phases (`src/playbooks/hyperagentic/application/playbook/playbook.ts`). Impact has been one of them since commit `b06cb07`, which is in version 0.6.0.
- The glossary term "Embedded Playbook" says that it "defines the phases Discover, Discuss, Model, and Plan" (`docs/user/reference/glossary.md:418`). That page is made from the record `term-77649564` in this workspace, so both have the same mistake.
- The table under "The three parts" says "four phases" (`docs/user/explanation/architecture.md:12`). Further down, the same page lists all five (`docs/user/explanation/architecture.md:244`).
- The test in `test/docs.test.ts` compares the glossary page with the records, and not with the Playbook. It passes although both are wrong.
