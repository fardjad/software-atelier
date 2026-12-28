---
slug: visible-chain-plan
type: executable-plan
phase: plan
order: 10
dependsOn:
  - each-discussion-says-if-it-needs-a-model
  - a-decision-not-to-act-ends-the-chain
  - the-chain-of-a-problem-is-visible-in-three-places
  - you-can-archive-a-page-without-a-chain
  - a-page-depends-only-on-the-pages-it-names
  - the-architect-writes-small-steps
  - an-iteration-keeps-a-copy-of-a-shared-page
title: "Plan: show the chain of each problem"
summary: Fifteen small steps from the missing links to the first archived chain.
updatedAt: 2026-12-28T12:03:16.653Z
---

This plan carries out [Show the chain of each problem](page:solution-visible-chain). It also solves [Pages about open work count as settled](page:problem-settled-too-early), because a finished chain says which pages are settled.

## The order

1. First, Atelier saves the missing links, works out the state of each chain, and keeps the finished steps that a chain needs. You see nothing new yet, except that pages about open work are no longer settled, and a changed problem marks only its own discussion as drifted.
2. Then the chain appears in the three places that you chose: in a list, on each page, and in the sidebar.
3. After that, **Close iteration** works with whole chains and lets you add other pages, and the agents learn to keep the links up to date. A discussion or model that a second problem still needs stays, and [the iteration keeps a copy of it](/initiatives/software-atelier/views/decisions#record-an-iteration-keeps-a-copy-of-a-shared-page).
4. At the end, our own problems move into chains, and an agent without any earlier context reviews everything.

## What you have to do

- Before you choose **Execute**, the reviewed changes in `.atelier/` get a local commit of their own, without the fixes for the tests and extensions, as [you decided](/initiatives/software-atelier/views/decisions#record-commit-the-workspace-after-review). Ask an agent for this commit when the grilling of this page ended clear. One that stopped at its limit with open points is not clear: these points are corrected first, and then a new grilling has to end clear.
- While the step "Put our own problems into chains" runs, you get one question about all problems: which ones need a model, and which ones are finished because you decided not to act. The agent proposes an answer for each.
- Nothing is pushed or published. Executing the plan allows one local commit for each step.

## What it leaves out

The other problems. After this plan, each of them has its row in the list with its next action. Their steps are added here when you ask for them.

## Added on 2026-12-28: a crash can save half a change

The steps above are done. These five steps carry out [Save changes completely or not at all](page:solution-half-saved):

1. Atelier collects all files of a change and replaces them only at the end.
2. If a change has several files, it is first written into one file. After a crash, the next command or the running web app finishes it.
3. If somebody changed one of the files in the meantime, Atelier overwrites nothing and says what is left.
4. The documentation explains this.
5. An agent that did not do the work kills processes while they save, and checks what is left.

Three things to know before you choose **Execute**:

- **It covers every change,** and not only those of agents with several pages. Closing an iteration writes and deletes the most files, so half of it would do the most damage.
- **An error now saves nothing.** Today, the files that were written before an error stay.
- **After a conflict, Atelier does not finish the rest.** For example, you switch branches after the crash, and one of three pages is different there. Atelier then leaves all of them as they are and keeps the new texts in `.atelier/.local/unfinished/`. `atelier validate` shows a warning until you delete that file.

## Added on 2026-12-28: pages can keep an old decision

These four steps carry out [Correct pages after a decision changed](page:solution-old-decision):

1. Atelier remembers which pages an agent already changed, also if you run the agent yourself. Today, it only knows this for built-in agents.
2. If you accept a changed decision, an agent corrects exactly these pages.
3. The card says it next to **Accept**, with the names of the pages.
4. An agent that did not do the work reviews it.

This is only about work that was stopped in the middle. If an agent had finished applying the earlier version, nothing starts by itself, and you choose **Accept and apply** as today.

## Added on 2026-12-28: a notice does not say what to do

One step carries out [Say what you can do when a task waits](page:solution-notice-without-help). The field to choose another agent exists already, but nothing explains it. The notice gets a clear sentence and **Open Agents**, in all three places that show it. The step is small, so it has no review of its own.

## Added on 2026-12-28: lost comments are only visible on their page

These three steps carry out [Find lost comments everywhere](page:solution-unanchored-only-in-page):

1. Atelier finds the text of a comment in the saved page, although the saved text has signs such as `**` that you do not see.
2. The list of comments, `atelier validate`, `atelier artifact get`, and the task of the agent say when the text is gone.
3. An agent that did not do the work looks for comments that are wrongly called lost.

One limit to know: many comments quote something that is not in the text of the page, such as a card of a decision. Atelier cannot say from the saved page if that is gone. For these, and for comments from before this change, only the open page shows the badge, as today.

## Added on 2026-12-28: two reviews at the same time

One step carries out [Send the findings of several reviews](page:solution-two-reviews). Whoever writes a plan learns to let reviews of the same steps wait for each other, and `atelier validate` warns if a plan does it differently. The step is small, so it has no review of its own.

## Added on 2026-12-28: a long task gets slow and expensive

One step carries out [A fresh context during a long task](page:solution-long-task-context). Whoever writes a plan learns when to split a step and when not to. It only changes instructions, so nobody can prove that plans get better. You see it in the next plans.
