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
updatedAt: 2026-12-28T11:39:46.983Z
---

Solves [Lost comments are only visible on their page](page:problem-unanchored-only-in-page).

[[hyperagentic:question:q-unanchored-only-in-page]]

## Decision

[Everybody sees that a comment lost its text](/initiatives/software-atelier/views/decisions#record-everybody-sees-that-a-comment-lost-its-text). Its steps are in [the plan](page:visible-chain-plan).

The hard part is the search: the saved text has Markdown signs, such as `**`, that the quote does not have. A wrong "gone" would be worse than none, so the check needs tests with formatted text, links, and tables.

## What is already decided

- [Comments stay with the text they quote](/initiatives/software-atelier/views/decisions#record-comments-stay-with-the-text-they-quote)

## Options

| Option | What it does | Cost |
| --- | --- | --- |
| Search in the saved pages | Atelier looks for the quote of each open comment. The list of comments, the CLI, and the agent that gets the comment all know the result | Medium. The saved text has Markdown signs that the quote does not have |
| Only tell the agent | The search runs when an agent gets the comment | Smaller, but you still see nothing in the list |
| Leave it | The badge appears on the open page | None |
