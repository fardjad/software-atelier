---
slug: problem-old-decision
type: problem-brief
phase: discover
order: 13
title: Pages can keep an old decision
summary: If a decision changes while it is applied, some pages can keep the
  earlier version.
updatedAt: 2026-12-28T10:17:47.585Z
---

If you change a decision while an agent applies it, the agent stops at the next safe point. If you then choose **Accept and apply**, a new task corrects the pages that were already changed. If you only choose **Accept**, nobody corrects them.

## Example

A decision says that a claim ends after 30 minutes. An agent has already written that into one page when you change it to 60 minutes and choose **Accept**. The page still says 30. It is marked as drifted, but nothing says that it contains an earlier version of the decision.

## What we know

- The mark Drifted is right, but it looks the same as for any other change.
- Atelier knows which pages the stopped task changed, because each task records that.

## Continue

The options and the decision are in [Correct pages after a decision changed](page:solution-old-decision).
