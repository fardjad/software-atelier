# Executable plan and build report contract

## Executable plan (`atelier record upsert --collection plan --id default`)

Read the active plan with `atelier record get default --collection plan` and write updates with `atelier record upsert --collection plan --id default --json <path-or-json>`.

Frame plans around intent, domain invariants, explicit constraints, and deterministic verification checks ("constraints before instructions"):

- `title` and `intent`: what problem is being solved and why.
- `constraints`: explicit boundaries and non-goals.
- `invariants`: domain rules that must always hold.
- `steps`: high-level implementation slices (not line-by-line micromanagement), including updating affected project documentation (`README.md`, `docs/`, `references/`, CLI/API docs), each with `status` (`pending`, `in-progress`, `done`, `on-hold`, `waiting`, or `blocked`). Also give each step:
  - `capability`: the one kind of work that it is. `atelier agents list` shows them. It decides which built-in agent gets the step, so never put the name of a model or an agent into a plan. Use `implement` if the approach is known and `implement-hard` if it needs design along the way. If you cannot tell, ask the user and leave it out
  - `dependsOn`: the ids of the steps that have to be done first
  - `acceptance`: what has to be true when the step is done, with commands in backticks. Split a step only if each part can be checked separately
- `checks`: deterministic commands (`invariant`, `fitness-function`, `acceptance`, `property`, and doc format/lint checks when docs change).
- `measures`: quantifiable hypothesis measures (`metric`, `target`, `timeframe`) carried from Discovery.
- `reportInstruction`: mandatory instruction for the implementing agent to update affected project documentation, run all checks, and submit a build report.

### Executing the plan

Every step in an `execute-plan` signal has its own task. Finishing the task with `atelier finish` saves the result in the plan, so you do not have to change the step yourself:

| Result                       | The step becomes                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| `--as done`                  | `done`, with your summary as its note                                                      |
| `--as failed`                | `blocked`, with the reason. The user can try it again                                      |
| `--as skipped`               | `pending`, with the reason                                                                 |
| `--waits-for questions/<id>` | `waiting`, with a link to the question. It becomes `pending` once the question is answered |

If a step fails or waits, continue with the steps that do not depend on it. Let a step that depends on a waiting step wait for the same question. Skip a step that depends on a failed step, and say so in the reason. `atelier ack` closes the remaining tasks but does not mark their steps as done.

## Build report (`atelier record upsert --collection report --id default`)

Submit only after verification checks run:

- `status`: `passed`, `partial`, or `blocked`
- `summary`, `builtItems`, `checkResults`, `blockers`, `deviations`, `remainingWork`, `machineryImprovements`
