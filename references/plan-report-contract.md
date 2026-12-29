# Plan and build report

## Plan (`atelier hyperagentic record upsert plan`)

Read the plan with `atelier hyperagentic record get plan` and write updates with `atelier hyperagentic record upsert plan --json <path-or-json>`.

Say in a plan what it is for, what must hold, and how to check it, before you say what to do:

- `title` and `intent`: what problem is being solved and why.
- `constraints`: limits, and what the plan leaves out.
- `invariants`: domain rules that must always hold.
- `steps`: the parts of the work, each of which can be checked on its own. Write coherent, independently verifiable steps, because an agent sends its whole context to the model with each turn. Merge tightly coupled edits that change the same subsystem, share the same working set, and cannot be meaningfully accepted on their own into one step with multiple acceptance conditions; split only when work repeats across many files or has parts that can be verified independently without re-reading the same files. Assign verification at three levels instead of requiring the full test suite on every step: implementation steps run only the relevant tests and step-specific acceptance checks; risky integration boundaries run broader checks covering affected subsystems; the full test suite and plan-level checks run once in the final report (with a command timeout of at least 600s, never 120s). Place reviewer steps at risk-based boundaries rather than automatically after every problem. A review step leaves the checks of the plan to the build report; it runs only what its own step lists and what it needs to check a finding. Each step ends with a project that works, and steps that change the same files depend on each other so two agents do not edit them at once. Example: to change a word in 80 files, write four steps of 20 files, each depending on the one before, and check only in the fourth that the old word is gone. Include the update of the documentation that the change affects (`README.md`, `docs/`, `references/`, CLI/API docs), each with `status` (`pending`, `in-progress`, `done`, `on-hold`, `waiting`, or `blocked`). Also give each step:
  - `role`: the role that does it. A step has only one. `atelier role list` shows them. Never put the name of a model or of an agent such as Claude Code into a plan. Use `implementer` if the approach is known and `engineer` if it needs design along the way. If you cannot tell, ask the user and leave it out. Add a step for the `reviewer` that depends on the code steps if their changes are risky or larger, because nobody reviews the code otherwise. The plan page says so if there is none. If two reviews look at the same step, one depends on the other, so that they cannot find something in it at the same time. A review looks at the steps that it depends on, also through other steps, up to an earlier review. If it has `carriesOut`, it only looks at those of them that are for these pages, so a review of several problems names all of them. `atelier validate` warns about a plan that does it differently
  - `dependsOn`: the ids of the steps that have to be done first
  - `acceptance`: what has to be true when the step is done, with commands in backticks.
- `checks`: commands that pass or fail (`invariant`, `fitness-function`, `acceptance`, `property`), including those for the documentation if it changes.
- `measures`: numbers that show whether the plan achieved what you wanted (`name`, `target`, `timeframe`).
- `reportInstruction`: tells the agents to update the documentation, run all checks, and submit a build report.

### Executing the plan

Every step in an `execute-plan` signal has its own task. Finishing the task with `atelier finish` saves the result in the plan, so you do not have to change the step yourself:

| Result                       | The step becomes                                                                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--as done`                  | `done`, with your summary as its note                                                                                                                                                                   |
| `--as failed`                | `blocked`, with the reason. The user can try it again. If a review names the steps to correct with `--about <step-id>`, its findings go back to their agents by themselves, up to the limit of the user |
| `--as skipped`               | `pending`, with the reason                                                                                                                                                                              |
| `--waits-for questions/<id>` | `waiting`, with a link to the question. Repeat it for several questions. It becomes `pending` once all of them are answered                                                                             |

If you hold a whole plan, you decide the order yourself, and `dependsOn` of each task lists what comes first. Once no agent holds a step any more, Atelier closes its task as skipped if a step it depends on is not done and nobody is going to do it. This also covers steps that the user put on hold, cancelled, or removed. The browser refuses to send such a step and says which one is missing.

Add `--next "..."` to a result to tell the next agent what it could not see in the changes, in at most 1000 characters. Atelier compares the project and the initiative with the moment you claimed the work, or with your last result, and lists what changed. It leaves out dotenv files. If others changed something in the same time, it is in the list as well. Without Git, there is no list.

These commands show the work of others without their whole history:

- `atelier result list` prints one line for each step, with its status, the files it touched, and the size of what you can open. `atelier result list <step-id>` prints only related and running steps
- `atelier result get <step-id>` prints what was done and what changed
- `atelier result get <step-id> --changes [--file <name>]` prints the changes themselves, or those of one file, page, or record. They stay on the machine where the work was done

A step that depends on finished steps already comes with their results, in `context`.

If a step fails or waits, continue with the steps that do not depend on it. Let a step that depends on a waiting step wait for the same question. Skip a step that depends on a failed step, and say so in the reason. `atelier signal finish` closes the remaining tasks but does not mark their steps as done.

## Build report (`atelier hyperagentic record upsert report`)

Submit it after the checks ran. A check that did not run has `passed` false and `notRun` true:

- `status`: `passed`, `partial`, or `blocked`
- `summary`, `builtItems`, `checkResults`, `blockers`, `deviations`, `remainingWork`, `machineryImprovements`
