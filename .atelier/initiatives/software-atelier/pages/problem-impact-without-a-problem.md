---
slug: problem-impact-without-a-problem
type: problem-brief
phase: discover
order: 100
title: Impact does not belong to a problem
summary: Atelier Impact shows the measures of all plans together, so nobody sees
  whether the work for a problem helped.
updatedAt: 2027-01-01T13:44:18.638Z
createdBy: &a1
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
updatedBy: *a1
---

Atelier Impact should say whether the work achieved what you wanted. Today it cannot say this for a single problem.

## Example

You solve the problem [Changes make the screen flash](/initiatives/software-atelier/pages/problem-changes-make-the-screen-flash). The chain is finished as soon as its step is done. Atelier never asks whether the screen still flashes. Atelier Impact shows a summary from 28 December about another plan, and the chain goes into an iteration without any result.

## What is wrong

- **Impact belongs to no problem.** One screen shows the measures of all plans of the initiative together, with one summary for all of them. You cannot see which problem a measure is about.
- **A chain ends when the work is done, and not when it helped.** A chain is finished when its steps are done. Only the page of the plan waits for the measures.
- **Nobody is asked for results.** After the last step, an agent gets a task for the build report. That task does not mention the measures or the summary.
- **It does not say how to measure.** A measure has the texts `dataSource` and `extractionTool`. The button **Check measures with an agent** sends the same general instruction for all of them, so each agent finds its own way, and two results cannot be compared.
- **Only the last result is kept.** A new one replaces it, so you do not see whether something gets better.
- **An iteration keeps little.** It has the summary and the ids of the measures, but not their results.
- **It is in two places.** Core counts comments, signals, and drift, and brings a command, a route, and the entry in the sidebar. Hyperagentic brings the screen and the measures. Every other Playbook has to bring a screen for Impact too, also if it has nothing to measure.

## What we know

| Iterations | What they said about impact |
| --- | --- |
| 1 to 3 | A summary of their own |
| 4 to 15 | The summary of iteration 3, repeated twelve times, until it was removed on 1 January 2027 |

The build report has the same weakness: the one in iteration 9 is about the release 0.3.0, and the one in iteration 7 is the one of iteration 6.
