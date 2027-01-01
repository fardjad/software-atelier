---
slug: problem-changes-make-the-screen-flash
type: problem-brief
phase: discover
order: 120
title: Changes make the screen flash and move
summary: When something changes, the UI replaces more than what changed, so
  diagrams disappear and the page moves.
updatedAt: 2027-01-01T12:58:31.277Z
createdBy: &a1
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
updatedBy: *a1
---

When something changes, the UI replaces more than what changed. The screen flashes, and what you read or type in moves.

## Example

You read a page with two diagrams and write a comment about it. Each key that you press removes both diagrams and draws them again. At the same time, an agent saves a term of the glossary. The page does not show it, but the diagrams disappear once more.

## What we measured

In Chrome, on a page with two diagrams, on 1 January 2027:

| What happens | Diagrams drawn again | Elements removed from the page | Requests |
| --- | --- | --- | --- |
| You type 10 keys in a comment | Both, each time | 514 | 0 |
| A term of the glossary is saved | Both | 106 | 8 |
| A line is added at the end of the page | Both | 106 | 8 |
| 10 records are saved at once | Both, several times | 514 | 43 |

In this initiative, each of these refreshes loads 5 MB, or 1 MB compressed, in each open tab.

## Causes

- The text of a page gets new kinds of components each time it is drawn, so React throws the old elements away.
- The marks of comments are removed and set again each time.
- Every event loads everything again, and nothing finds out what is different.
- New code for the browser loads the whole page again, also if only a color changed.
- The bar about agents pushes the page down when it appears.

## Continue

What should happen for each kind of change is in [What the browser does when something changes](page:solution-changes-in-place).
