---
slug: problem-reload-misses-skill
type: problem-brief
phase: discover
order: 18
title: A reload sometimes misses a new skill
summary: Seen in 2 of 36 reloads under heavy load. One cause is found and corrected.
updatedAt: 2026-12-29T00:57:24.099Z
---

You can reload an agent so that it finds new skills and servers and keeps its context. Under heavy load, the skill or the tools of a new server were missing after 2 of 36 reloads.

## Example

You add a skill for commit messages and click **Reload**. The agent works on without it, and nothing says so. A second reload finds it.

## What we know

- One cause was found and is corrected. Atelier saved the skills and tools it found with calls that could overtake each other, so an older, empty list could replace the new one. The controller now sends one save after the other.
- Before the correction, 5 of 576 runs under load lost the new skill from the saved list. With it, none of 480 runs did.
- The first sightings (a request without the skill) can come from the test: when the computer is busy, the first task needs a second request, and the test read that one as the request after the reload. The test now picks the right request.
- No run showed an agent that lacked the skill after its reload.
- The log of a failed run is `/tmp/atelier-reload-stale-save.log` until the computer restarts.

## Continue

The options and the decision are in [Make a reload reliable](page:solution-reload-misses-skill).
