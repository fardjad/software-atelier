---
slug: chain-review-and-tests
type: note
phase: discuss
order: 20
parentSlug: discussions
dependsOn:
  - q-chain-shared-history
  - q-chain-local-commit
  - visible-chain-plan
  - commit-the-workspace-after-review
  - an-iteration-keeps-a-copy-of-a-shared-page
title: Before executing the chain plan
summary: What to do before you execute the plan, your answers about it, and why
  the GitHub run failed.
updatedAt: 2026-12-28T12:49:43.085Z
---

## Before the first 15 steps

This checklist and the verification below are for the completed chain work. For the 25 steps that followed and their completed build report, see [the plan](page:visible-chain-plan).

1. **Done:** the grilling of [the chain plan](page:visible-chain-plan) ended clear. A fresh agent read all fifteen steps and found only smaller points, which are corrected.
2. **Done:** the reviewed changes in `.atelier/` are in a local commit of their own, without the fixes for the tests and extensions.
3. Choose **Execute** on the plan.

[[hyperagentic:question:q-chain-local-commit]]

You chose a separate local commit after the review. That is [Commit the workspace after review](/initiatives/software-atelier/views/decisions#record-commit-the-workspace-after-review).

[[hyperagentic:question:q-chain-shared-history]]

You chose a copy as it was when you closed. That is [the decision that an iteration keeps a copy of a shared page](/initiatives/software-atelier/views/decisions#record-an-iteration-keeps-a-copy-of-a-shared-page), and the step **Archive whole chains** follows it.

## Why the GitHub run failed

[Run 52236688659](https://github.com/fardjad/software-atelier/actions/runs/52236688659/job/161536513040) on `4194e93` passed 423 tests and failed 29. The first failure came when the test that pauses an agent during a lost connection exceeded 20 seconds. Bun killed nine dangling processes. Later tests repeatedly hit their time limits, including several unrelated tests that start the web app.

**What I could reproduce.** Bun 1.5.0 loaded the shared agent test helper once. Its cleanup hook ran only in the first test file that imported it. In a two-file check, the second file carried a cleanup into the next test. In the full suite, old agent workspaces accumulated. Each of the 11 files now registers the shared cleanup itself. The two-file check passed all four cases. This explains how processes could accumulate. I could not reproduce the exact GitHub timeout, and the fix has not run on GitHub.

**A separate build failure.** With Atelier in `app` and an extension in `app-demo`, the builder treated both paths as internal. The live app and export test failed to resolve React. Checking for a directory separator after the root fixed that test.

## Verification

**All 452 tests passed locally** in one Bun process across 44 files in 136 seconds, with four CPU cores, an empty home directory and temporary projects outside the repository. The type check and formatting checks passed too.

The first run ran out of temporary storage. Moving the temporary projects inside the repository exposed six extra project skills to Pi. Two console tests failed there on both the original and revised code. All six console tests passed separately outside the repository and again in the full run.

After a restart of the machine, all 452 tests passed again in one process, in 114 seconds.

The fixes for the tests and the extensions are not committed. Nothing was pushed or published, so the GitHub run is still red. Only a push can show if the fix is enough.
