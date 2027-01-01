---
name: test-hygiene
description: >-
  Write, review, and prune automated tests that protect observable behavior
  without burdening reviewers. Use when adding features or tests, changing or
  deleting tests, fixing bugs, assessing coverage, choosing test levels or
  doubles, using the test pyramid, or dealing with slow, flaky, or bloated
  suites. Apply when a request only says to add tests or make sure something
  works.
---

<!-- skill-linter-disable: llm-prescriptive-opinions -- intentionally opinionated testing workflow -->

# Test hygiene

Tests exist to give a human justified confidence that the right thing was built
and still works. Nothing else justifies a test. Coverage numbers, symmetry with
the code structure, and "more is safer" are not reasons.

## Why this matters with agents

When an agent writes the implementation, reviewing every line may not be
practical or the best use of a human's time. A focused test suite gives the
reviewer a way to answer two questions: *did we build the right thing?* and *can
we prove it works?* That only works if:

- **The suite is small enough to read.** Redundant tests make review harder
  and can hide the important ones.
- **Each test reads like a specification.** The name and body state a behavior,
  the edge case, and the expected result, without chasing helpers or fixtures.
- **The edge cases that matter are visibly present.** The reviewer should be
  able to spot a missing one without having to find it through noise.

Treat reviewer attention as the scarce resource. Every test you add spends it.
Every test you delete gives it back.

## Decide what to test

Use red/green/refactor. Before adding a test, identify the behavior or risk it
protects and the breakage that would make it fail. If an existing test at the
same or a lower level catches that breakage, do not add another. If the test
cannot add useful information, do not write it.

Confirm each new test fails against the broken behavior, then make it pass and
refactor. For a bug fix, write the test and see it fail before fixing the bug.

Work in small slices: one test, then the code for it, then the next test. Tests
that are written in bulk before the code check imagined behavior, and ignore
what each step teaches you.

- Test observable behavior. A test should survive a refactor that preserves
  behavior and fail when that behavior breaks.
- Cover the happy path and plausible edge and error cases. Use a representative
  case per equivalence class rather than every input permutation.
- Check the result through the interface that callers use, not by looking into
  the storage behind it. Look there only if the stored format is itself a
  promise, such as a file that other programs read.
- For a bug fix, test the invariant that should hold, not the incorrect
  behavior. Test it where the bug really happens. If it needs several callers or
  a certain order, a test of one function gives false confidence. If there is no
  good place for the test, tell the user, because that is a finding about the
  design.
- Use concrete, independently derived expected values. Do not compute
  expectations with the same logic as the code under test.
- Do not test trivial getters, setters, passthroughs, declarations, or the
  language and framework themselves. Test library use when the integration is
  the risk.
- Do not test private methods directly or add test-only hooks to production
  code. If important logic is hard to reach, extract a collaborator with a
  public interface, but only if it makes sense on its own. Bugs also hide in how
  small functions are called, so keep a test of the code that calls it.
- Use mocks to isolate slow, nondeterministic, or awkward dependencies. Do not
  assert on mock interactions; mocks are not the subject of the test.

## Choose the test level

A good test is fast, depends on nothing outside its program, gives the same
result every time, and says exactly what broke. Each higher level of the test
pyramid gives up some of that. So use the lowest level that can show the
behavior, and place a test higher only with a good reason: something that no
lower level can show. Write the reason where a reviewer sees it, such as at the
top of the test file.

- "It is closer to what users do" or "it covers more" is not a reason. "The
  rule depends on a save that another process made in between" is one.
- The pyramid has no target numbers. Do not aim for a count, a ratio, or a
  coverage percentage per level, and do not write or delete tests to get a
  shape.

Use these levels, or the ones that the project already has:

- **Unit:** logic, branches, calculations, and domain rules, with each of their
  cases. A unit may include several collaborators; use real ones when practical.
- **Narrow integration:** one boundary at a time, such as an HTTP client or
  handler, a database, a queue, or a filesystem, against the real dependency or
  a verified fake. Use it wherever data is serialized or deserialized. It
  catches errors such as wrong SQL or JSON shapes.
- **Contract:** both sides of an interface agree, including a fake and the
  service that it stands for.
- **Component:** the parts of one system work together, in one process and with
  fakes at its edges.
- **End-to-end:** a few core journeys through the real system. Do not repeat
  edge cases that smaller tests cover.
- **Smoke:** what you release starts and does its main job. Run it on the built
  artifact, because a build can break what every other test shows to work.

Do not try to cover combinations of logic through broad tests. Test the logic in
small tests and the boundaries in narrow ones, and use broad tests only to show
that the parts are wired together.

## Keep the outside out

The tests that run on every change should not start programs, open network
connections, write to the real disk, read the system clock, or sleep. Each of
these makes a test slower, or lets it fail for reasons that have nothing to do
with the code.

- Pass such dependencies in, and give tests a fake that works in memory. Fake
  the outside at the edge of the system, and run your own code for real.
- Let the test control time. It sets the clock, and moves it to when something
  is due.
- Wait for the condition that you need, never for a fixed time. Use a time limit
  only to report what did not happen.
- Keep the tests that need the real outside in a suite and a command of their
  own. Run them in CI and before a release.
- Compare every fake with the real thing: run the same checks against both, in
  that separate suite. Otherwise the tests still pass after the real one
  changed.
- If the real one needs an account or costs money, save what it answered,
  without secrets, and compare the fake with that in the default suite. Give the
  recording a command, and say when to run it again. If nobody can compare a
  fake, say so.
- Where practical, make the default suite fail when a test touches the outside,
  so that it stays isolated without anyone watching.

If a dependency cannot be replaced yet, do not redesign the system just for one
test. Say what it would take.

## Make tests readable

Name each test for its behavior and condition, such as
`rejects a refund larger than the original payment`. The list of names should
read like a specification. Keep the relevant inputs and concrete expected
values in the test. Hide irrelevant setup behind a well-named helper rather
than a fixture the reader has to decode. Some duplication is better than
obscuring the case.

Keep arrange, act, and assert in order. Focus each test on one condition and
make failures specific enough to identify the broken behavior. Apply the same
care to test code as production code.

## Prune as you work

When changing tests, inspect nearby tests and remove those that no longer earn
their place, including tests you did not write. Remove tests that:

- Duplicate the same failure coverage at the same or a lower level, or cover
  trivial code.
- Assert implementation details or mock interactions instead of behavior, or
  break on behavior-preserving refactors.
- Have never been seen to fail and have no identifiable failure they would
  catch.
- Are flaky when the cause cannot be fixed quickly, or are skipped, commented
  out, or expected to fail without a live reason.
- Assert removed behavior, or were edited to pass after a behavior change
  without checking the intended contract.

Update tests for intentional contract changes rather than blindly making them
pass. Remove a higher-level test when its assertions are fully covered lower
down. If lower-level coverage is missing, add it first. If a higher-level test
caught a bug that lower-level tests missed, add the lower-level test before
considering its removal.

Before you remove a test because another one covers it, break the code that it
protects and check that the other one fails. Do this in a copy if something else
uses the working tree.

Merge near-duplicates into one clear test or a small parameterized set when the
cases exercise the same behavior with different data. Do not keep a test just
because it was hard to write. Delete obsolete tests rather than leaving skips,
comments, or TODOs. If an old test's value is unclear, flag it instead of
deleting it.

Keep a feature's tests focused enough for a reviewer to read in one sitting. If
they grow beyond that, reconsider the test level and cut or consolidate. If you
are writing the tenth variation of the same check, stop. Use coverage reports
to find important gaps, not to hit a percentage. They show which code runs in
tests, and not whether a test would notice a mistake there.

To make a whole suite faster, more isolated, or better placed, follow
[Improve a test suite](references/improve-a-suite.md).

Before finishing, check that new tests fail for the intended breakage and that
boundaries and fakes have appropriate integration or contract coverage. Keep any
end-to-end tests focused on core journeys. Tell the user what tests were added
and removed and why, and name the risks that no test covers.

## Sources

- Kent Beck, [Test Desiderata][beck].
- Ham Vocke, [The Practical Test Pyramid][vocke].
- J. B. Rainsberger, [Beware the Integrated Tests Scam][r].
- Matt Pocock, [tdd][pocock] and related skills.

[beck]: https://medium.com/@kentbeck_7670/test-desiderata-94150638a4b3
[vocke]: https://martinfowler.com/articles/practical-test-pyramid.html
[r]: https://blog.thecodewhisperer.com/permalink/integrated-tests-are-a-scam
[pocock]: https://github.com/mattpocock/skills/tree/main/skills/engineering/tdd
