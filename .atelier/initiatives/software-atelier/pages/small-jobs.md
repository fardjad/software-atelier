---
slug: small-jobs
type: note
phase: discover
order: 40
title: Small jobs
summary: Work that needs no decision.
updatedAt: 2026-12-28T12:22:12.044Z
---

These need no decision. Each can be done at any time, also together with other work.

| Job | Why |
| --- | --- |
| Run the checks of a plan once | The final review and the build report both run all checks, although nothing changed in between |
| Make the npm package smaller | `client.js.map`, a file that only helps with debugging, takes 17 of its 23 MB |
| Let `page upsert` clear a list | An empty `--depends-on ""` changes nothing and does not say so. Today only `apply-change-set` can remove the last page or record |
| Count pages the same way in **Close iteration** | The button says "Close with 2 pages", and the result says "3 pages", because only the result counts the copy of a shared page |
| Refuse the id of an archived question | An open question that was archived with its page can be deleted. A new question with the same id then holds no chain, unless a page shows it. Steps and decisions already refuse this |
| Leave grillings out of **Reconcile** | The dialog offers a grilling whose plan changed. If an agent reconciles it, the plan no longer says "This plan changed since it was grilled", although nobody looked at the changes. Only a new grilling can settle it |
| Delete the folders of tests | Tests leave folders in `/tmp`, by now more than 2,000 |
