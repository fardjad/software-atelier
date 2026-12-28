---
slug: release-0-3-0
type: executable-plan
phase: plan
order: 60
dependsOn:
  - problem-old-release
  - solution-old-release
title: Plan the release of version 0.3.0
summary: Check for sensitive data, try the upgrade from 0.2.0, write the release
  notes, and release 0.3.0 after the user's go-ahead.
updatedAt: 2026-12-28T20:16:34.173Z
---

Solves [The published version is old](page:problem-old-release). Follows [When to release version 0.3.0](page:solution-old-release) and [Plan the release of 0.3.0](/initiatives/software-atelier/views/decisions#record-plan-release-0-3-0).

## Intent & Scope

Release version 0.3.0: push the commits on this machine, set `version` in `package.json` to 0.3.0, and let `.github/workflows/publish.yml` publish to npm and create the GitHub Release `v0.3.0`.

Nothing is pushed and nothing is published until the user gives a separate go-ahead after the checks. The steps before that go-ahead prepare and check the release.

On 2026-12-28 the user wrote on [When to release version 0.3.0](page:solution-old-release) that they want to keep this simple: bump the version to 0.3.0, run the steps of this plan, then push and wait until CI is green, the binaries are released, npm has 0.3.0, and the run logs no error or warning. Asked whether that is already the separate go-ahead, you chose "Yes, push after the plan without asking again": [Push 0.3.0 after the plan without asking again](/initiatives/software-atelier/views/decisions#record-push-0-3-0-after-the-plan). When the checks of this plan pass, step 6 pushes to `main` and watches the release without another question. The steps of this plan are unchanged.

## Explicit Constraints & Non-Goals

- No push, npm publish, or tag until the user says so after the checks.
- Before pushing: check for sensitive data, try the upgrade on a workspace from version 0.2.0, and write release notes about the new names.
- Keep the verdict of a replaced decision; the replacement is `plan-release-0-3-0`.
- Do not change the steps of other problems.

## Implementation Slices

1. `release-checks`: check for sensitive data in the files that would be published and pushed.
2. `release-upgrade-trial`: try the upgrade on a workspace from 0.2.0, on this machine.
3. `release-notes`: write the release notes about the new names.
4. `release-version`: set `version` to 0.3.0 in `package.json`, update the data versions if needed, and verify locally.
5. `release-review`: a reviewer checks the preparation with a fresh context.
6. `release-push-and-publish`: after the user's go-ahead, push to `main` and let the workflow publish.

## Documentation Impact

- `docs/maintainers/how-to/releasing.md` and the release notes.

## Deterministic Verification Checks

- `bun run check`, `bun run typecheck`, and the scoped tests of the changed files.
- The full `bun test` suite runs once, in the final report, with a command timeout of at least 600s.
- The upgrade trial passes on a workspace from 0.2.0.

## Build Report

When all steps are done, submit the build report with `atelier hyperagentic record upsert report`.
