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
updatedAt: 2026-12-27T16:56:10.500Z
---

## Problem statement

The first built-in agents work, and everything that is solved is in the archive. This page lists what is left. Nothing here has a plan yet.

## Problems

| Problem | What goes wrong |
| --- | --- |
| [Every agent can do everything](page:problem-no-permissions) | Instructions tell an agent what its work is, but nothing stops it from doing something else |
| [Large outputs fill the context](page:solution-output-guards) | Pi shortens long output, but up to 50 KB of each result stays in the context. There is an idea for this |
| A crash can save half a change | If Atelier crashes while it writes several changes that belong together, a part of them can be saved |
| Pages can keep an old decision | If you change a decision while an agent applies it, and then accept it without applying it, the pages that were already changed are only marked as outdated |
| Commands keep running on Windows | Atelier does not find commands that an agent left running in the background |
| Links to archived pages are lost | A link in a decision to a page that is archived opens the start page. More than 20 links in decisions do this |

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
