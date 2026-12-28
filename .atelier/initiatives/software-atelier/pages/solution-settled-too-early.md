---
slug: solution-settled-too-early
type: note
phase: discuss
order: 15
parentSlug: discussions
dependsOn:
  - problem-settled-too-early
  - pages-are-open-or-aligned-or-settled
  - you-choose-the-pages-of-an-iteration
  - playbooks-define-when-a-page-is-aligned
  - a-finished-plan-settles-only-the-pages-it-names
title: When a page is settled
summary: What keeps a page open after a plan is finished.
updatedAt: 2026-12-28T06:08:10.215Z
---

Solves [Pages about open work count as settled](page:problem-settled-too-early).

[[hyperagentic:question:q-settled-too-early]]

## Decision

[Each plan step names the pages it carries out](/initiatives/software-atelier/views/decisions#record-a-finished-plan-settles-only-the-pages-it-names). When the steps for a page are done, only this page and its chain can become settled. A drifted page stays open.

For example, a plan that fixes lost comments leaves the page about Windows commands open. Answering its question does not fix the commands. Close iteration therefore leaves that page out.

## Related decisions

- [Pages are open or aligned or settled](/initiatives/software-atelier/views/decisions#record-pages-are-open-or-aligned-or-settled)
- [You choose the pages of an iteration](/initiatives/software-atelier/views/decisions#record-you-choose-the-pages-of-an-iteration)
- [Playbooks define when a page is aligned](/initiatives/software-atelier/views/decisions#record-playbooks-define-when-a-page-is-aligned)

## Options considered

| Option | What it does | Limit |
| --- | --- | --- |
| Questions keep a page open | A page that shows an unanswered question is open, and so is each page that its links name as the problem | After your answer, the pages are only right if a plan with the work exists |
| Only the pages of the plan | The finished plan can settle only the pages it names | Each plan has to name its pages |
| Leave it | You clear the pages in the dialog | You can archive open work by accident |
