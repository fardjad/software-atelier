---
slug: plan-sign-in
type: executable-plan
phase: plan
order: 60
dependsOn:
  - solution-sign-in
  - sign-in-model
  - sign-in-code-layout
  - sign-in-architecture
title: "Plan: sign-in, keys, and permissions"
summary: Builds the login and permissions in 17 steps, documents them, and
  switches them on only near the end.
updatedAt: 2026-12-31T03:01:06.916Z
---

Carries out [How you and the CLI sign in](page:solution-sign-in) as modeled on [keys, people, and permissions](page:sign-in-model), [parts and flows](page:sign-in-architecture), and [code layout](page:sign-in-code-layout). The steps, checks, and measures are below.

The gaps of 0.4.0 are fixed first. Login is switched on only in `access-turn-on`, so Atelier stays usable on its own workspace until then, and there is no release with half a login.
