---
slug: problem-settled-too-early
type: problem-brief
phase: discover
order: 15
dependsOn:
  - a-finished-plan-settles-only-the-pages-it-names
title: Pages about open work count as settled
summary: The state comes from the last plan, and not from what is still open.
updatedAt: 2026-12-28T10:17:46.068Z
---

A page is settled when the last plan is finished, whatever the page says. This also applies to pages that were written after the plan, and to pages with an open question.

## Example

All pages about open problems show the sign for settled, also this one. **Close iteration** offers to archive them, so you have to clear them by hand each time.

## What we know

- The rule is `evaluateAlignment` in `src/playbooks/hyperagentic/policies.ts`. It looks at the steps of the plan and at drift, but not at questions.
- The sign settled is explained as "This page is carried out", which is wrong for these pages.

## Continue

The decision and the alternatives are in [When a page is settled](page:solution-settled-too-early).
