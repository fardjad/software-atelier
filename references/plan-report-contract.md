# Executable plan and build report contract

## Executable plan (`atelier record upsert --collection plan --id default`)

Read the active plan with `atelier record get default --collection plan` and write updates with `atelier record upsert --collection plan --id default --json <path-or-json>`.

Frame plans around intent, domain invariants, explicit constraints, and deterministic verification checks ("constraints before instructions"):

- `title` and `intent`: what problem is being solved and why.
- `constraints`: explicit boundaries and non-goals.
- `invariants`: domain rules that must always hold.
- `steps`: high-level implementation slices (not line-by-line micromanagement), including updating affected project documentation (`README.md`, `docs/`, `references/`, CLI/API docs), each with `status` (`pending`, `in-progress`, `done`, `on-hold`, `waiting`, or `blocked`). Also give each step:
  - `capability`: the one kind of work that it is. `atelier agents list` shows them. It decides which built-in agent gets the step, so never put the name of a model or an agent into a plan. Use `implement` if the approach is known and `implement-hard` if it needs design along the way. If you cannot tell, ask the user and leave it out. Add a `review` step that depends on the code steps if their changes are risky or larger, because nobody reviews the code otherwise. The plan page says so if there is none
  - `dependsOn`: the ids of the steps that have to be done first
  - `acceptance`: what has to be true when the step is done, with commands in backticks. Split a step only if each part can be checked separately
- `checks`: deterministic commands (`invariant`, `fitness-function`, `acceptance`, `property`, and doc format/lint checks when docs change).
- `measures`: quantifiable hypothesis measures (`metric`, `target`, `timeframe`) carried from Discovery.
- `reportInstruction`: mandatory instruction for the implementing agent to update affected project documentation, run all checks, and submit a build report.

### Executing the plan

Every step in an `execute-plan` signal has its own task. Finishing the task with `atelier finish` saves the result in the plan, so you do not have to change the step yourself:

| Result                       | The step becomes                                                                                                            |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `--as done`                  | `done`, with your summary as its note                                                                                       |
| `--as failed`                | `blocked`, with the reason. The user can try it again                                                                       |
| `--as skipped`               | `pending`, with the reason                                                                                                  |
| `--waits-for questions/<id>` | `waiting`, with a link to the question. Repeat it for several questions. It becomes `pending` once all of them are answered |

If you hold a whole plan, you decide the order yourself, and `dependsOn` of each task lists what comes first. Once no agent holds a step any more, Atelier closes its task as skipped if a step it depends on is not done and nobody is going to do it. This also covers steps that the user put on hold, cancelled, or removed. The browser refuses to send such a step and says which one is missing.

Add `--next "..."` to a result to tell the next agent what it could not see in the changes, in at most 1000 characters. Atelier compares the project and the initiative with the moment you claimed the work, or with your last result, and lists what changed. It leaves out dotenv files. If others changed something in the same time, it is in the list as well. Without Git, there is no list.

These commands show the work of others without their whole history:

- `atelier overview` prints one line for each step, with its status, the files it touched, and the size of what you can open. `atelier overview <step-id>` prints only related and running steps
- `atelier result <step-id>` prints what was done and what changed
- `atelier result <step-id> --changes [--file <name>]` prints the changes themselves, or those of one file, page, or record. They stay on the machine where the work was done

A step that depends on finished steps already comes with their results, in `context`.

If a step fails or waits, continue with the steps that do not depend on it. Let a step that depends on a waiting step wait for the same question. Skip a step that depends on a failed step, and say so in the reason. `atelier ack` closes the remaining tasks but does not mark their steps as done.

## Build report (`atelier record upsert --collection report --id default`)

Submit only after verification checks run:

- `status`: `passed`, `partial`, or `blocked`
- `summary`, `builtItems`, `checkResults`, `blockers`, `deviations`, `remainingWork`, `machineryImprovements`
