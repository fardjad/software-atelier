---
name: run-plan-without-atelier
description: Carry out a plan from this repository's Atelier workspace without using Atelier, then upgrade the workspace and update the plan's status by hand. Only for when the user starts it by name.
argument-hint: "[plan or chain, and anything to do differently]"
disable-model-invocation: true
---

# Run a plan without Atelier

Use this when a plan changes Atelier so much that Atelier cannot track its own rebuild. You read the plan once, do all of it yourself, and put the result into `.atelier/` at the end.

What the user wrote with the command names the plan, and wins over this page. Without a name, take the accepted plan that has open steps. If there are several, ask which one.

## What the user allows by starting this

- Stop the web app, the controllers, and the listeners of this workspace, and run Atelier for tests.
- Edit `.atelier/` by hand, but only in the last part below.

It does not allow you to commit, push, release, or delete data of the user. Ask for each of those.

## Rules

- Do the work yourself. Atelier's built-in agents must not do any of it, and no signal or task is sent for it.
- Where a rule of the plan says to run Atelier, to work through signals, or to report each step in Atelier, this skill wins. All its other rules count.
- Until the last part, `.atelier/` stays as it is. Keep status, findings, and notes in your scratchpad.
- Accepted decisions and model pages say what to build. If one is wrong or leaves a real choice open, ask the user in the chat, because Atelier is not running. Small deviations go into your notes.
- Never touch the real account of the user: no sign-in, no keys, and nothing in `~/.config/atelier/` or the password store. Try things only with the program of `scripts/try-atelier.ts` and on copies, as [Run Atelier while you work on it](../../../docs/maintainers/how-to/run-atelier-while-working-on-it.md) shows.
- Use a headless browser of your own. Never open tabs on the user's screen.

## 1. Prepare

1. Read `AGENTS.md`, [Code organization](../../../docs/maintainers/reference/code-organization.md), and the how-to above.
2. Run `git status`. Ask about open changes that are not yours before you mix them with this work. Note the commit you start from.
3. Read the plan while Atelier still works: intent, constraints, invariants, checks, measures, the report instruction, and each step with its dependencies and acceptance criteria. Read every page and decision that it builds on. If a grilling of the plan is open or drifted, or a question is unanswered, tell the user before you start.
4. Save all of that in the scratchpad, with the steps as a checklist. It has to be enough to go on after your context is summarized.
5. Check that no agent is working, and then stop the web app, the controllers, and the listeners. Find them by what they run, and leave other programs alone.
6. Copy `.atelier/` to a folder in the home folder of the user, outside the repository, and tell them where. It contains local data, so never commit it.
7. Note the size and time of the files in `~/.config/atelier/`, without printing what is in them. This is how you notice a test that reaches the real account.

## 2. Do the steps

Take the steps in the order of their dependencies. For each one:

1. Read the step again, and the model pages about what it builds.
2. Build it with its tests and its documentation. The project has to work after every step.
3. Run the tests for what you changed, `bun run typecheck`, and `bun run check`. Run all tests with `bun run test` after each larger step, with a timeout of at least 10 minutes. Afterwards, check that `~/.config/atelier/` did not change.
4. Check each acceptance criterion. A step is done only if all of them are met. Otherwise, say which one is not.
5. In the scratchpad, mark the step, and note each deviation from the model and each thing that the migration has to do. Save a patch of the work so far, because nothing is committed.
6. Show the table.

### The table

Show it in the chat itself, as Markdown in your message, after every step and whenever the user asks for the status. List all steps of the plan:

| | Step | Result |
| --- | --- | --- |
| ✅ | Name of a finished step | What works now, in a few words |
| 🔨 | Name of the current step | What you are doing |
| ⬜ | Name of an open step | |

Then go on with the next step without waiting for an answer.

## 3. Check the whole

1. Run every check of the plan, and measure every measure. If the data format changed, the checks that read the workspace run on an upgraded copy.
2. Review the whole difference for security, and for how clean the code is. Fix what you find.
3. Use the product as a user would, with the trial program: the first start, the main path, and what happens when something goes wrong. Look at screenshots. Fix what you find.
4. Note what you could only try with something simulated, such as a model or an outside service.

## 4. Migrate `.atelier/`

Do all of it on a copy first, and change the real folder only when the copy is right.

1. List what is drifted before the change, with the code of the commit you started from, in a temporary Git worktree and on a copy.
2. If the data version changed, follow the upgrade text that the new program prints for the copy.
3. Mark the steps that are done, and only those. Write the build report: each check, each measure, each deviation, and what was not tried for real.
4. Where the code differs from a model page or the glossary, correct the page. If the code is what is wrong, fix the code.
5. Run `validate --strict`. List the drift again, and reconcile only what you changed, by `--id`. Without it, `reconcile` touches every entry. Leave a grilling drifted if its page changed after it: nobody has grilled the new text.
6. Apply the same changes to `.atelier/`, also to `.atelier/.local/` where the upgrade needs it. Carry over only what you meant to change. Names, keys, addresses, and timestamps of your trial must not come along: search for them, and use a search that reads hidden folders.
7. Look at `git diff --stat -- .atelier` for surprises, and run the full checks once more on the result.

## 5. Finish

1. Remove your worktrees, trial programs, and copies, and stop what you started. Keep the backup.
2. Tell the user, in this order:
   - the result, with the last table
   - how to start Atelier again, and what they have to do once, such as signing in
   - what was not tried for real, what is still drifted and why, and anything that went wrong on the way
   - where the backup is
3. Ask whether to commit. Code and `.atelier/` belong in the same push, because CI exports the workspace with the code next to it.
