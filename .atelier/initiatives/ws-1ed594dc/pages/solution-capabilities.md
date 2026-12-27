---
slug: solution-capabilities
type: note
phase: discuss
order: 24
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-approval-source
  - dec-agentic-capabilities
  - dec-agentic-core-boundary
  - dec-agentic-shell-access
  - problem-no-permissions
  - solution-operations
  - dec-plan-approval-check
  - dec-perm-report-missing
  - dec-agentic-instructions
title: Kinds of work and instructions
summary: Tell each agent the scope of its work through instructions, and choose
  a model for each kind of work.
updatedAt: 2026-12-26T22:18:48.207Z
---

Partly addresses [Every agent can do everything](page:problem-no-permissions). It gives agents a clear scope, but it does not stop them from leaving it.

## Proposal

A capability is the name of a kind of work, such as `reason`, `author`, `research`, `review`, `implement`, or `verify`. It is a label and gives no rights. Playbooks can add their own, such as `hyperagentic.grill`.

An agent has one or more capabilities. It has two parts that matter most:

- System instructions that say what its work is, what to leave alone, and when to ask you. The Playbook defines them, and you can add your own for each initiative. See [Instructions](page:solution-agent-controller)
- A model, which you choose on your own machine

For example, an editor changes pages after a decision and uses a small model. Its instructions say that it does not accept decisions, delete pages, or change a plan. If it finds something outside its scope, it finishes the rest and tells you.

`atelier --skill --capability author` would print only the instructions for that work, which also makes them shorter.

## What this does not do

Atelier does not check whether an agent follows its instructions. A small model is more likely to misread them, so watch what it does at first. Changes are visible in the workspace, and Git can restore anything that was committed.

One check already exists and stays: an agent can accept a decision only if the decision links to your approval.

## Later

Real limits need agents that run without a shell, together with checks in Atelier. That work comes later and gets its own decision.

## How we would know it works

An editor with a small model handles a set of comments. It stays within its instructions, and it reports the work it left alone.
