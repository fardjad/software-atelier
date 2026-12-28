---
slug: problem-unanchored-only-in-page
type: problem-brief
phase: discover
order: 19
title: Lost comments are only visible on their page
summary: The badge Unanchored needs the page to be open.
updatedAt: 2026-12-28T10:17:50.256Z
---

A comment belongs to the text that it quotes. If somebody rewrites that text, the comment gets the badge **Unanchored**. But you only see this while the page or record is open. The CLI and `atelier validate` do not say it.

## Example

You comment on a sentence. Before an agent reads the comment, another one rewrites the paragraph. The agent gets a comment about a sentence that is not there any more, and nothing tells it so.

## What we know

- Only the browser looks for the text (`CommentHighlightsLayer.tsx`), and only in what it currently shows.
- Each comment has the quote and the text around it, so Atelier could search the saved page as well.

## Continue

The options and the decision are in [Find lost comments everywhere](page:solution-unanchored-only-in-page).
