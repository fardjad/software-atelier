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
summary: Builds the login and permissions in 22 steps, documents them, and
  switches them on only near the end.
updatedAt: 2027-01-01T01:09:04.340Z
---

Carries out [How you and the CLI sign in](page:solution-sign-in) as modeled on [keys, people, and permissions](page:sign-in-model), [parts and flows](page:sign-in-architecture), and [code layout](page:sign-in-code-layout). The steps, checks, and measures are below. Everything in it is done.

The gaps of 0.4.0 are fixed first. Login is switched on only in `access-turn-on`, so today's behavior stays the same until then, and there is no release with half a login. The step before it runs every test with the login on.

The new program uses the real key registry and password store of your account. So the steps try it only with a program that `scripts/try-atelier.ts` builds, which has a temporary folder and store of its own.
