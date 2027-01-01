# Improve a test suite

Use this for a suite that is slow, flaky, or hard to trust. The goal is the same
or more confidence from cheaper tests. Speed follows from that.

## 1. Measure first

Run the suite, and save the time of each test and file. Run it without
parallelism too, because parallelism hides what tests cost. Then find out:

- Which few files take half of the time. That is where work pays off.
- What their time goes into. Use a profiler to tell waiting from work, and
  repeated setup from what the test is about.
- Which tests start programs, use the network, the disk, or the clock, or sleep.
- Which code only high-level tests run. A failure there takes longest to
  explain.

Do not judge a test by comparing its time with another level. A level can have
few or unusual tests, and a broad test in memory can do more work than an
end-to-end one. The question is whether the test needs everything that it
starts.

## 2. Give each test file a place

Read each file, and write down what it protects, its level, and why no lower
level can show it. A file without a good reason is a candidate to move down.
List separately:

- Risks that no test covers.
- Fakes that nothing compares with the real thing.

## 3. Move tests down

Broad tests often start the whole system to check one decision.

1. Find where the code makes the decision.
2. Test it there, with its cases. If it cannot be reached, use an interface that
   exists already and play the other side of it. Extract the decision only if it
   makes sense on its own.
3. Keep one broad test that shows that the parts are wired together, and that
   the decision is called correctly. If several broad tests remain for the same
   wiring, combine them as long as the result stays readable.
4. Break the code on purpose, once for each thing that the old test protected.
   Remove the old test only if the remaining ones fail each time.

Leave a test where it is if it is about the collaboration itself. Write down the
reason, so that nobody has to ask again.

## 4. Make the rest cheaper

- Replace the outside with verified fakes, and waiting with a clock that the
  test moves.
- Share setup that is expensive and that no test changes. Keep everything that a
  test changes separate.
- Prepare data in one step instead of many, and only as much as the case needs.
- If production code is slow in the tests, it may be slow for users. Fix it
  there.

Add parallelism last. It hides expensive tests and makes shared state fail at
random, so the suite should be isolated and lean before.

## 5. Keep it that way

- Enforce the isolation of the default suite with a check, not with a rule that
  people have to remember.
- Run the suites with the real outside in CI and before a release.
- Run the default suite several times, in random order if the runner can, to
  find tests that depend on each other.

Report the times before and after, which tests moved or went away and what
covers them now, and which risks are still open.
