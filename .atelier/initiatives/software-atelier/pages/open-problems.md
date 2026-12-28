---
slug: open-problems
type: problem-brief
phase: discover
order: 10
dependsOn:
  - instructions-set-the-scope-of-an-agent
  - pi-handles-large-outputs
title: What is left
summary: Open problems, missing tests, and ideas that remain after the first
  built-in agents.
updatedAt: 2026-12-28T04:27:00.326Z
---

## Problem statement

The first built-in agents work, and everything that is solved is in the archive. This page lists what is left. Nothing here has a plan yet.

## Problems

| Problem | What goes wrong |
| --- | --- |
| [Every agent can do everything](page:problem-no-permissions) | Instructions tell an agent what its work is, but nothing stops it from doing something else |
| [Large outputs fill the context](page:solution-output-guards) | Pi shortens long output, but up to 50 KB of each result stays in the context. There is an idea for this |
| A crash can save half a change | If Atelier crashes while it writes several changes that belong together, a part of them can be saved |
| Pages can keep an old decision | If you change a decision while an agent applies it, and then accept it without applying it, the pages that were already changed are only marked as drifted |
| Commands keep running on Windows | Atelier does not find commands that an agent left running in the background |
| A reload of agents sometimes misses a new skill | In a test under heavy load, the skill or the tools of a new server were missing after a reload in 2 of 36 runs. The cause is not known. The test is `a reload keeps the context and finds a new skill and server` in `src/agent-manage.test.ts` |
| Closing an iteration breaks links | A link such as `page:login` to a page that goes to the archive opens the start page afterwards. The links in the decisions were corrected by hand, but the next iteration that you close can break others |
| The badge Unanchored needs the page | If somebody rewrites the text of an open comment, the comment only says so while its page or record is on the screen. The CLI and `atelier validate` do not say it |

## What can stay

The review of the code found these, and they are right as they are:

| What | Why |
| --- | --- |
| An agent can renew a claim that ran out, for example after your computer was asleep | This only works while nobody else has the task. If it was given to somebody else, the old claim ends |
| Finished signals from the time of the command `migrate` keep their old action | They only count in Atelier Impact. No agent gets them again |
| `fresh`, `archive`, and `document` are still in the code | They mean something else there: a grilling by an agent without earlier context, the saved copy of an iteration, and the document of the browser |

## Not tested yet

- Agents on macOS and Windows
- The login to a real MCP server
- With real models: the shorter summaries of a large context, simple answers that go to the editor, and the newest instructions for reviews and plans

## Not measured yet

- Whether it saves money when an instance keeps its context for a follow-up. Add no more rules for this before it is measured.
- The cost with a model for each agent. It was less than half in the last comparison, but that was one small run.

## Ideas

- An agent clears its own context during a long task and continues with the original task.
- A plan step goes to the instance that did the step before it.
- More shared operations, such as validating and repairing a workspace, or publishing questions.
- A smaller npm package. A file that only helps with debugging takes 17 of its 23 MB.
- Tests that delete their folders in `/tmp`.
