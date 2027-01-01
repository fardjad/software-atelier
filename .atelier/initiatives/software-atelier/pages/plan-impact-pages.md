---
slug: plan-impact-pages
type: executable-plan
phase: plan
order: 100
dependsOn:
  - solution-impact-pages
  - model-impact-pages
title: "Plan: impact pages and an archive that you can undo"
summary: Twelve steps with two reviews. The workspace is upgraded after the code
  is reviewed.
updatedAt: 2027-01-01T14:07:09.809Z
createdBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
updatedBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
---

Carries out [Impact as a page of each chain](page:solution-impact-pages) as modeled in [Impact pages, measures, and the archive](page:model-impact-pages). The steps and checks are below.

```mermaid
flowchart TD
  O[Take the old Impact out of Core] --> M[Measures and the phase Impact]
  M --> U[Update and results] --> P[Impact page]
  P --> A[Archive and unarchive] --> AU[Archive in the UI]
  AU --> D[Delete a page with its decisions]
  D --> R1{{Review the code}}
  R1 --> G[Upgrade instructions] --> W[Upgrade this workspace]
  W --> DOC[Documentation] --> R2{{Review the data and the docs}}
```

**While it is built**, Atelier runs from a copy of today's commit, because the new code cannot open the workspace before its upgrade. You can go on working in Atelier. The address stays the same, and it restarts twice: at the beginning, and after the upgrade.

**This workspace is upgraded late**, after the first review, while this plan still runs. So the upgrade is tried on a copy that has a running execution too. The state from before has to be in Git first. That step also gives the iterations 1, 2, 3, 4, 6, 10, 11, 13, 14, and 15 their impact pages.

**This chain is the first one with an impact page.** The upgrade moves the measures below to a page for it. So you see at the end whether the work helped, and archive it the new way.

Nothing is pushed or released by this plan.
