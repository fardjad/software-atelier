---
slug: problem-no-permissions
type: problem-brief
phase: discover
order: 14
dependsOn:
  - accepted-decisions-link-to-your-approval
  - instructions-set-the-scope-of-an-agent
title: Every agent can do everything
summary: Only instructions keep an agent to its work.
updatedAt: 2026-12-28T10:17:48.331Z
---

Any agent that can run the CLI can use every command. An agent that should correct a word can also delete a page, change a plan, or close an iteration. Only its instructions stop it.

This matters more when a smaller model does routine work, because it is more likely to misread a request.

## What we know

- Only `atelier listen` says which agent calls. The commands that change something do not.
- Accepting a decision is the only change that is checked. It needs a link to your approval (`src/playbooks/hyperagentic/approvals.ts`), but Atelier cannot check a quote of your message.
- Agents usually have shell access. They can edit the files in `.atelier/` directly, although the instructions tell them not to. Checks in the CLI cannot prevent that.
- You can already turn off the shell for each role.

## Continue

The options and the decision are in [Limit what an agent can change](page:solution-no-permissions).
