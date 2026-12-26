# Executable plan and build report contract

## Executable plan (`atelier record upsert --collection plan --id default`)

Read the active plan with `atelier record get default --collection plan` and write updates with `atelier record upsert --collection plan --id default --json <path-or-json>`.

Frame plans around intent, domain invariants, explicit constraints, and deterministic verification checks ("constraints before instructions"):

- `title` and `intent`: what problem is being solved and why.
- `constraints`: explicit boundaries and non-goals.
- `invariants`: domain rules that must always hold.
- `steps`: high-level implementation slices (not line-by-line micromanagement), including updating affected project documentation (`README.md`, `docs/`, `references/`, CLI/API docs), each with `status` (`todo`, `in-progress`, `done`, or `on-hold`).
- `checks`: deterministic commands (`invariant`, `fitness-function`, `acceptance`, `property`, and doc format/lint checks when docs change).
- `measures`: quantifiable hypothesis measures (`metric`, `target`, `timeframe`) carried from Discovery.
- `reportInstruction`: mandatory instruction for the implementing agent to update affected project documentation, run all checks, and submit a build report.

## Build report (`atelier record upsert --collection report --id default`)

Submit only after verification checks run:

- `status`: `passed`, `partial`, or `blocked`
- `summary`, `builtItems`, `checkResults`, `blockers`, `deviations`, `remainingWork`, `machineryImprovements`
