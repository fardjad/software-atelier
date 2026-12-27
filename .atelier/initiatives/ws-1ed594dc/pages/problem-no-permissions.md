---
slug: problem-no-permissions
type: note
phase: discover
order: 15
parentSlug: agentic-problems
dependsOn:
  - dec-agentic-approval-source
  - dec-agentic-capabilities
title: Every agent can do everything
summary: Atelier does not know which agent is calling, so it cannot limit what
  that agent changes.
updatedAt: 2026-12-26T20:17:38.202Z
---

You accepted this for now. [Instructions](page:solution-capabilities) tell each agent the scope of its work, and enforced limits come later.

## The problem

Any agent that can run the CLI can use every command. An agent asked to fix wording can also delete a page, change a plan, or close an iteration. Instructions are the only thing that stops it.

This matters more when a smaller model does routine work, because it is more likely to misread a request.

## What happens today

- CLI commands do not identify the caller.
- Accepting a decision is the only change that is checked. Since 2026-12-26 it needs a link to your approval (`src/playbooks/hyperagentic/approvals.ts`), but Atelier cannot check a quote of your message.
- Agents usually have shell access. They can edit `.atelier/` files directly, although the instructions tell them not to. Checks inside the CLI cannot prevent that.
