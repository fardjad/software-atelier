---
slug: model-large-outputs
type: note
phase: model
order: 100
dependsOn:
  - problem-large-outputs
  - solution-output-guards
  - atelier-shortens-commands-files-and-searches
  - outputs-are-shortened-from-350-lines-or-10-kb
  - the-full-output-is-kept-until-the-task-is-finished
  - a-model-reads-a-large-output-only-when-the-agent-asks
  - atelier-writes-short-text-for-agents
  - atelier-does-not-get-in-the-way-of-rtk
  - the-researcher-gets-outputs-as-pi-gives-them
  - a-shortened-output-says-how-to-get-the-rest
  - diag-output-path
  - diag-output-get-more
  - you-choose-which-pi-extensions-an-agent-loads
title: How a large output gets shorter
summary: What happens to an output, how an agent gets the rest, and how it works
  with RTK.
updatedAt: 2026-12-28T12:20:40.789Z
---

This page shows what happens to a large output, how an agent still gets everything it needs, and what a parser is. It carries out the decisions in [Shorter outputs for agents](page:solution-output-guards). Nothing of this is built yet.

The outputs in the examples are real and come from this project, unless it says otherwise.

## What happens to an output

[[hyperagentic:diagram:diag-output-path]]

There are two kinds of output, and each gets short in its own way:

| Where it comes from | Share in our recorded runs | Who makes it short |
| --- | --- | --- |
| Tools and commands of Atelier | 44% | Atelier writes less from the start |
| Files, and all other commands | 56% | Atelier cuts it if it is over the limit, and says how to get the rest |

## How an agent gets what it wants

The agent gets the first and the last lines and a note. It knows why it called the tool, so it decides what to do next. **Example:** an agent wants to change how Atelier explains why a task waits.

[[hyperagentic:diagram:diag-output-get-more]]

In numbers, if the agent searches:

| | What the agent gets | Size |
| --- | --- | --- |
| Without this | The first 2,000 lines or 50 KB of the file, because Pi cuts there | 50 KB |
| Short version | The first and last 50 lines, and the note | 3 KB |
| The search and the function | Line 1674, and then lines 1665 to 1684 | 1 KB |

The agent needs two turns more, and carries 4 KB instead of 50 KB through all turns after them. 50 lines is my suggestion, and a setting.

| The agent wants | What it does | Example | Cost |
| --- | --- | --- | --- |
| Something that it knows a word for | Searches in the full text | `reasonToWait` | No model |
| A certain place | Reads these lines. This is never shortened | Lines 1665 to 1684 | No model |
| An answer about the whole text | Sends the researcher with the question | "Which of these warnings are new?" | A few calls to a cheap model |
| Everything | Reads it part by part | Lines 1 to 300, then 301 to 600 | All of it ends up in its context |

The last way is the weak spot: an agent can read everything in parts, and then nothing is saved. The note says to ask or to search, but it cannot force the agent.

The full text of a command is a normal file on your disk, so the agent uses the tools for reading and searching that it has already. A file of your project is its own full text, and Atelier does not copy it.

### The note for the agent

Each shortened output ends with a note, so that the agent does not take the short version for everything, and does not run the command again. For example:

```text
This output is too long (5,000 lines, 310 KB), and you see only a part of it.
The full text is in <path>.
- If you know what you are looking for, search in this file, or read certain lines of it.
- If you have a question about it, send the researcher with the question and this path.
Do not run the command again to see the rest.
```

The idea comes from the output guard in [Fardjad's fork of jcode](https://github.com/fardjad/jcode). Two details of it are worth taking over:

- The note only names what the agent may use. If the researcher is off, that line is missing.
- If the full text could not be saved, the note says so. The agent then does not look for a file that does not exist.

As in jcode, no model runs until the agent asks a question. The difference is that jcode holds back the whole output, and here the agent also sees the first and last lines. The error of a failed command is often at the end.

## What Atelier writes itself

Atelier knows its own data, so it does not have to parse anything. It can leave out what an agent does not need. **Example:** a search for "grilling" finds 40 places. Today, each result looks like this, and all of them are 31 KB:

```json
{
  "id": "page:software-atelier:solution-grilling-visibility:1",
  "kind": "page",
  "groupKey": "page:software-atelier:solution-grilling-visibility",
  "title": "Show what a grilling found and needs",
  "sectionTitle": "Decision",
  "path": "discuss/solution-grilling-visibility",
  "snippet": "- [The inbox and the sidebar say that a grilling needs you](/initiatives/...",
  "score": 33.50417965398489,
  "initiativeId": "software-atelier",
  "phase": "discuss",
  "pageSlug": "solution-grilling-visibility",
  "anchorId": "solution-grilling-visibility-sec-1"
}
```

As text for a model, it is one line, and all 40 are 5 KB:

```text
page:software-atelier:solution-grilling-visibility:1  Show what a grilling found and needs > Decision
```

The largest ones today are `atelier drift --all` with 373 KB and the list of all decisions with 260 KB. Programs that read the JSON can still ask for it with an option.

## Together with RTK

[RTK](https://github.com/rtk-ai/rtk) is a tool that you can install yourself. It has filters for many commands, and works before the command runs, while Atelier works after it. So the two do not meet:

| Step | Example |
| --- | --- |
| 1. The agent wants to run a command | `cargo test` |
| 2. RTK changes it | `rtk cargo test` |
| 3. The command runs, and RTK shortens the output | `FAILED: 2/15 tests [full output: rtk recall 36365b69eda6c4f1]` |
| 4. Atelier looks at the size | Under the limit, so nothing happens |

Three rules keep it that way:

- Atelier never changes a command, and never decides something from its name. `cargo test` and `rtk cargo test` are the same for it.
- If an output is still over the limit after RTK, Atelier shortens it, but always keeps the line with `rtk recall`. The agent can then get the full text from RTK.
- RTK does not change the tools of Pi for reading and searching files. Atelier covers these.

**What you do:** you install RTK for Pi, and turn it on in the settings of an agent. They list the extensions of your Pi setup, and all are off at first. This has to be built as well, because the built-in agents load no extensions of Pi today. It was decided in [You choose which Pi extensions an agent loads](/initiatives/software-atelier/views/decisions#record-you-choose-which-pi-extensions-an-agent-loads).

## What parsing means

You asked for examples, so here is one. We do not build this parser. It shows what we would have to maintain for each program.

A parser is a small program that knows how one kind of text is built. It looks for fixed patterns, and does not understand the meaning. That is why it is fast, costs nothing, and always gives the same result. It is also why it stops working when the format changes.

This is a test run with 401 tests. It has 424 lines, and only the last few help:

```text
bun test v1.5.0 (9749a871a)

sum.test.ts:
(pass) adds 0 numbers [0.05ms]
(pass) adds 1 numbers
(pass) adds 2 numbers
... 397 more lines like this ...
5 |   expect(total([2, 3])).toBe(5);
                            ^
error: expect(received).toBe(expected)

Expected: 5
Received: 6

      at <anonymous> (demo/sum.test.ts:5:25)
(fail) adds the prices of an order [0.22ms]

 400 pass
 1 fail
```

The parser has rules like these:

| Pattern | What the parser does |
| --- | --- |
| The line starts with `(pass)` | Counts it and leaves it out |
| The line starts with `(fail)` | Keeps the name, and the lines since the last `(pass)` or `(fail)`, because they belong to it |
| A number and `pass` or `fail` | Keeps it as the result |

The agent gets this:

```text
bun test: exit code 1, 400 passed, 1 failed

line 416: (fail) adds the prices of an order
  error: expect(received).toBe(expected)
  Expected: 5
  Received: 6
  at demo/sum.test.ts:5:25

Shortened from 424 lines. Full text: <path>
```

If the next version of Bun writes something else than `(fail)`, this parser finds nothing until somebody changes it. The first and last lines, a search, and the researcher do not have this problem.

## What it does not do

- It does not write a summary in its own words. Everything the agent gets without asking is a line of the full text or a part of the note.
- It does not decide what the agent may see. The full text is there until the task is finished.
- It does not shorten outputs of other programs for your own agents, such as Claude Code. They run their tools themselves, and Atelier does not see the results. They do get the shorter text of the CLI.
