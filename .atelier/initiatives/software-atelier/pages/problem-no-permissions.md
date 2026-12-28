---
slug: problem-no-permissions
type: note
phase: discover
order: 11
parentSlug: open-problems
dependsOn:
  - accepted-decisions-link-to-your-approval
  - instructions-set-the-scope-of-an-agent
title: Every agent can do everything
summary: Atelier does not know which agent is calling, so it cannot limit what
  that agent changes.
updatedAt: 2026-12-28T04:27:13.672Z
---

You accepted this for now. [Instructions](/initiatives/software-atelier/iterations/iter-2dbfc48b/pages/solution-capabilities) tell each agent the scope of its work. Real limits need agents that run without a shell, together with checks in Atelier. That work comes later and gets its own decision.

## The problem

Any agent that can run the CLI can use every command. An agent asked to fix wording can also delete a page, change a plan, or close an iteration. Instructions are the only thing that stops it.

This matters more when a smaller model does routine work, because it is more likely to misread a request.

## What happens today

- Only `atelier listen` says which agent calls. The commands that change something do not.
- Accepting a decision is the only change that is checked. Since 2026-12-26 it needs a link to your approval (`src/playbooks/hyperagentic/approvals.ts`), but Atelier cannot check a quote of your message.
- Agents usually have shell access. They can edit `.atelier/` files directly, although the instructions tell them not to. Checks inside the CLI cannot prevent that.
