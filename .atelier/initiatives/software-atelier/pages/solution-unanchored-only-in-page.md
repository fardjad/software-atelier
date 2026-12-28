---
slug: solution-unanchored-only-in-page
type: note
phase: discuss
order: 19
parentSlug: discussions
dependsOn:
  - problem-unanchored-only-in-page
  - comments-stay-with-the-text-they-quote
title: Find lost comments everywhere
summary: Where Atelier looks for the text of a comment.
updatedAt: 2026-12-28T05:37:28.026Z
---

Solves [Lost comments are only visible on their page](page:problem-unanchored-only-in-page).

[[hyperagentic:question:q-unanchored-only-in-page]]

## What is already decided

- [Comments stay with the text they quote](/initiatives/software-atelier/views/decisions#record-comments-stay-with-the-text-they-quote)

## Options

| Option | What it does | Cost |
| --- | --- | --- |
| Search in the saved pages | Atelier looks for the quote of each open comment. The list of comments, the CLI, and the agent that gets the comment all know the result | Medium. The saved text has Markdown signs that the quote does not have |
| Only tell the agent | The search runs when an agent gets the comment | Smaller, but you still see nothing in the list |
| Leave it | The badge appears on the open page | None |

## Recommendation

Search in the saved pages. Then everybody sees the same.
