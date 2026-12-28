---
slug: problem-two-reviews
type: problem-brief
phase: discover
order: 17
title: Two reviews at the same time
summary: Only the findings of the first review go back by themselves.
updatedAt: 2026-12-28T10:17:49.273Z
---

The findings of a review go back to the agents that did the steps. If two reviews find something in the same step at the same time, only the findings of the first go back. The second waits for your click.

## Example

One review checks the code, and another one the documentation. Both find a problem in the step "Rename the commands". The implementer gets the findings about the code. The plan then stops until you send the findings about the documentation.

## What we know

- It only happens if a plan has two reviews that do not depend on each other. Our last plan had one after the other.
- Nothing is lost. The plan only stops.

## Continue

The options and the decision are in [Send the findings of several reviews](page:solution-two-reviews).
