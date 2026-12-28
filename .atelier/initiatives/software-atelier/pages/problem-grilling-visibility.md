---
slug: problem-grilling-visibility
type: problem-brief
phase: discover
order: 23
title: Grilling results are easy to miss
summary: The agents look finished even when the grilling needs your answer.
updatedAt: 2026-12-28T11:48:40.111Z
---

When the agents stop working, you should be able to tell what they found, what they changed, and whether they need you. Today you can miss all three.

## Example

The built-in agents finished three rounds on the plan about chains. The architect changed the steps and asked what an iteration should keep of a shared page. Nothing looked different: all fifteen steps still said "To do". You had to ask in the chat what happened.

## What we know

- **From another page:** a round is a task of its own. When it ends, the inbox reports finished work, even if the round asked you something. Nothing there leads to the question.
- **On the plan:** one small line above the text has the state. What the rounds found is folded below it, and the question is a link between the two.
- **What changed:** the agent writes down what was wrong, but not which steps it changed. You have to compare the text yourself.
- **How it ended:** a grilling that found nothing and one that stopped at its limit with open points look almost the same. Only the words in the line differ.

## How to tell it is solved

After a grilling, you can answer these questions without asking an agent and without reading its log:

- Does it need something from me, and what?
- What did it find, and what is different now?
- Is it still running, did it pass, or did it stop with something open?

## Continue

The proposal and the questions are in [Show what a grilling found and needs](page:solution-grilling-visibility).
