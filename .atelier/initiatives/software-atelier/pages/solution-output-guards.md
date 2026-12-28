---
slug: solution-output-guards
type: note
phase: discuss
order: 21
parentSlug: discussions
dependsOn:
  - problem-large-outputs
  - agents-send-the-researcher-for-large-outputs
  - atelier-shortens-commands-files-and-searches
  - outputs-are-shortened-from-350-lines-or-10-kb
  - the-full-output-is-kept-until-the-task-is-finished
  - a-model-reads-a-large-output-only-when-the-agent-asks
  - atelier-writes-short-text-for-agents
  - atelier-does-not-get-in-the-way-of-rtk
  - the-researcher-gets-outputs-as-pi-gives-them
  - a-shortened-output-says-how-to-get-the-rest
  - you-choose-which-pi-extensions-an-agent-loads
title: Shorter outputs for agents
summary: Keep the full output, and give the agent only the relevant lines.
updatedAt: 2026-12-28T12:20:40.325Z
---

Solves [Large outputs fill the context](page:problem-large-outputs).

[[hyperagentic:question:q-large-outputs]]

## Decision

- [Atelier shortens large outputs of commands, files, and searches](/initiatives/software-atelier/views/decisions#record-atelier-shortens-commands-files-and-searches). First, we left this to Pi, and then it was only for commands.
- [Outputs are shortened from 350 lines or 10 KB](/initiatives/software-atelier/views/decisions#record-outputs-are-shortened-from-350-lines-or-10-kb)
- [You choose which Pi extensions an agent loads](/initiatives/software-atelier/views/decisions#record-you-choose-which-pi-extensions-an-agent-loads)
- [The full output is kept until the task is finished](/initiatives/software-atelier/views/decisions#record-the-full-output-is-kept-until-the-task-is-finished)
- [Atelier writes short text for agents](/initiatives/software-atelier/views/decisions#record-atelier-writes-short-text-for-agents)
- [A model reads a large output only when the agent asks](/initiatives/software-atelier/views/decisions#record-a-model-reads-a-large-output-only-when-the-agent-asks)
- [A shortened output says how to get the rest](/initiatives/software-atelier/views/decisions#record-a-shortened-output-says-how-to-get-the-rest)
- [Atelier does not get in the way of tools such as RTK](/initiatives/software-atelier/views/decisions#record-atelier-does-not-get-in-the-way-of-rtk)
- [The researcher gets outputs as Pi gives them](/initiatives/software-atelier/views/decisions#record-the-researcher-gets-outputs-as-pi-gives-them)

## What is already decided

- [Agents send the researcher for large outputs](/initiatives/software-atelier/views/decisions#record-agents-send-the-researcher-for-large-outputs)

## How it works

When an output exceeds a size limit, Atelier stores the full text and gives the agent a short version. It has the first and last lines, the exit code of a command, and a note that says how to get the rest. [The model](page:model-large-outputs) shows this with diagrams.

- Atelier writes its own outputs short from the start.
- In the example of the test run, the agent sees the end of the output with the number of failed tests. It searches for the failures in the full text, or asks the researcher for them.

This idea comes from [Fardjad's fork of jcode](https://github.com/fardjad/jcode). We would copy the approach and not depend on that project.

### Tradeoffs

- An extract can miss the line that matters, so the full output must stay available.
- An output can contain secrets, but that is not a new problem. See below.
- After the task, the full text is gone. If you want to know later why an agent did something, you only have the short version.

### What the article of Spotify changes

You asked what I think of [Portal by Spotify cut my Claude Code token usage by 90%](https://engineering.atspotify.com/2026/9/portal-by-spotify-cut-my-claude-code-token-usage-by-90). I read the article, but not the code of its plugin. **In short:** you are right that we can do it in a simpler way. The most useful idea in it is not the hook, though. It is that reading files costs the most, and our decision left that out at that time.

**How it works there.** They did have hooks, but use only the kind that runs before a tool. It cannot see the output, so it can only forbid the call:

1. Claude wants to read a file with more than 350 lines. The hook blocks it and names a skill.
2. The skill runs a script, which sends the whole file and a question to a cheap model (Gemini 2.5 Flash in the article).
3. Claude only gets the answer. If it wants to edit, it reads the exact lines itself, and the hook lets that pass.

**How it would work here.** Pi has a hook that runs after the tool and can replace the result (`tool_result`). Atelier uses it already to remove lines of `.env` files from searches.

| | Spotify | Atelier |
| --- | --- | --- |
| Large output | The call is blocked, and Claude has to try again in another way | The call runs, and the agent gets a short version at once |
| `cat`, `sed`, or a script that prints a file | The hook knows `cat`, `head`, `tail`, `less`, and `more` | It does not matter which command it was, because we look at the output |
| A question about a large file | Skill, script, and a cheap model | The researcher, who exists already |
| Parts to build | Hooks, scripts, skills, and a service | One hook |

**What the hook cannot do.** It does not know why the agent reads something. The cheap model at Spotify gets a question, and that is why its answer is useful. So a small model inside of our hook would have to guess. That is why you decided that no model runs by itself: the agent gets the first and last lines and a note, and sends the researcher if it has a question.

**Our own numbers.** I measured the 851 tool results in the 33 recorded runs of our built-in agents:

| What the agent got | Share of the text |
| --- | --- |
| Files, with the tool for reading | 44% |
| Files, with commands such as `cat` and `sed` | 22% |
| Searches and pages or records of the workspace | 30% |
| Other commands | 3% |
| Tests and checks | Less than 1% |

Read these numbers with care. The record cuts each output at 20,000 characters, so large ones count too little. Only 8 of the calls were tests or checks, because external agents did most of the building, and their work is not recorded.

I had recommended to start with parsers for tests. For our agents, that would have saved almost nothing. At that time, I recommended to start with files. A closer look then showed that 44% of all text comes from the tools and commands of Atelier itself, so these come first now.

**The limit of Spotify** is 350 lines, and it is only for reading files. You asked if we can use it. Yes, but not alone, because many of our large outputs have few but long lines. The pages of a workspace are an example, where a paragraph is one line:

| Limit | Outputs that are shortened | Their share of the text |
| --- | --- | --- |
| 350 lines | 5% | 16% |
| 350 lines or 10 KB | 16% | 50% |
| 200 lines or 10 KB, my first idea | 24% | 62% |

You chose the second one. It gets half of the text, and interrupts the agent a third less often than my first idea.

**What I would not copy:**

- **The 90%.** It compares only what Claude reads, in four scenarios of one project. The tokens of the cheap model are not counted, and the quality of the answers was not measured. We should compare the cost of whole tasks, with the researcher included.
- **A cheap model that writes code** which the main agent never sees. That is a different topic, and nobody checks the result.
- **Trust in summaries.** The article says itself that they have no reliable line numbers, and that the cheap model missed a bug with threads. Our short version therefore has exact lines with their numbers, and never a retelling.

One detail for the plan: Pi cuts an output before the hook sees it. For commands, it names the file with the full text, so the note has to name this file.

### Secrets in an output

You asked if the output is sent to a model anyway. Yes. This page made it sound like a risk of this change, and that was wrong. **Example:** a test prints a token in line 20,000 of 40,000.

| | Today | With this change |
| --- | --- | --- |
| What the model of the agent gets | The last 2,000 lines or 50 KB, with every secret in them | Fewer lines, so usually fewer secrets |
| What is on your disk | Pi saves the full output in a temporary file | Atelier saves it instead, or uses the file of Pi |
| A small model that finds the relevant lines | Does not exist | Reads the full output, also the token in line 20,000 that no model gets today |

The last row does not come: no model reads the output by itself. The researcher reads it only if the agent asks, and up to the limit of Pi at once.

**What you decided:** a command that an agent runs must not print secrets, and whoever writes the command makes sure of that. So Atelier does not look for them. Two things still limit the damage if it happens anyway: only your user can read the saved file, and it is deleted when the task is finished.

## Your answers

All questions have an answer, and the work can be planned. You answered the one about parsers with a comment on [the model](page:model-large-outputs).

[[hyperagentic:question:q-output-when-model]]

[[hyperagentic:question:q-output-rtk]]

[[hyperagentic:question:q-output-parsers]]

[[hyperagentic:question:q-output-scope]]

[[hyperagentic:question:q-output-limit]]

[[hyperagentic:question:q-output-kept]]

[[hyperagentic:question:q-output-extract]]

[[hyperagentic:question:q-output-researcher]]

The outputs of Atelier come first. They are 44% of the text, and need no model.
