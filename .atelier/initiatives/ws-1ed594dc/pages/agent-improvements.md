---
slug: agent-improvements
type: note
phase: discuss
order: 9
dependsOn:
  - first-agents
title: Improvements for the built-in agents
summary: What we noticed when the agents first used real models. Eight
  improvements are built, and a model for each agent now costs less than half.
updatedAt: 2026-12-27T08:28:20.538Z
---

We used the built-in agents with real models for the first time on 27 December 2026. This page lists what got better since then, and what is still open.

## Comparison

We ran the comparison again with Claude Sonnet 5.6 for the architect and GPT-6.2 Sol for the reviewer. The six models now cost less than half of what one model costs. Each row is one run, so small differences mean little.

| | Cost | Time | Checks passed | Corrections |
| --- | --- | --- | --- | --- |
| Sonnet for everything, first run | $0.29 | 73 s | 9 of 9 | 0 |
| Sonnet for everything, second run | $0.31 | 70 s | 9 of 9 | 0 |
| Six models, architect with Gemini 4 Neon | $0.46 | 194 s | 9 of 9 | 1 |
| Six models, architect with Sonnet | $0.13 | 79 s | 9 of 9 | 1, the failed review |

## Built

| Problem | What changed |
| --- | --- |
| The answer to a question from an external agent went to the built-in architect. This cost $0.74 and almost did the work twice. | A question remembers who asked it. If an external agent did, the answer goes back to external agents. |
| After a plan, the editor tried to commit the report, although nobody asked for it. | The task for the report now says not to commit, unless the project or the plan says that agents commit. |
| Every answer to a question went to the architect, even a single choice. It uses an expensive model and thinks a lot. | The editor records an answer that only selects an option. The architect still gets answers in your own words. |
| Pi summarized the older part of a context only when it was almost full, at about 980,000 tokens with the models you chose. | It does this above 400,000 tokens, or earlier if the model holds less. The agent may have to read some files again. |
| Only the settings said that an agent has no model. | The Instances tab says for each agent why it cannot start, with a link to its settings. |
| The list of models showed no prices, and the settings only the basic one. | The list shows the price and the score for intelligence. Below it are the higher price for large requests, the score as a coding agent, and whether the service keeps prompts. |
| A plan without a review step was never reviewed, and Atelier did not say so. | The instructions for plans ask for a review step after risky or larger code changes. If a plan changes code without one, its page says so. You can still execute it. |
| The reviewer failed a review because of a limit that nobody would ever set. | A review fails if the plan is not met, or if a problem can happen in realistic use. The reviewer only mentions smaller problems. |

This was tested with a simulated model. In the second comparison, the editor with DeepSeek V4.1 Flash no longer tried to commit the report. Real models have not tried the rest yet.

If a selected option asks for more than recording it, such as a new step in a plan, the editor says what it left open. You can then send that to the architect.

## Not planned

Atelier does not ask for zero data retention with every request. You use the guardrails of OpenRouter for this.

The [build report](/pages/06-executable-plan) lists older gaps, such as those on Windows.
