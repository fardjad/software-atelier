---
slug: decision-check
type: note
phase: discuss
order: 7
title: Check of all decisions
summary: Which decisions no longer apply, which contradicted each other, and
  what I changed.
updatedAt: 2026-12-27T18:40:30.139Z
---

I read all 135 decisions next to each other, and compared them with the plan and the code. 12 no longer apply, and 16 contradicted something newer. A newer decision of yours settled each conflict, so there is no new choice to make.

Everything on this page is changed already, because you asked me to fix it. **To see each new text and confirm it, open Living Decisions and select To check.** If one is wrong, comment on it.

## Replaced

These are hidden in the list. The filter Replaced shows them. The six from your earlier answer do not need a check.

| Decision | What applies instead |
| --- | --- |
| Agents convert existing workspaces | Upgrades are a gate with a prompt |
| All five agentic problems are in scope | Nothing. It chose what to work on, and that work is finished. |
| Core and Playbook have separate jobs | Decisions and plans belong to the Playbook, Questions and diagrams belong to the Playbook, Playbooks define their own phases |
| Each finished step is committed | Projects decide when agents commit |
| Old files are converted when they are saved | Upgrades are a gate with a prompt |
| Playbooks own their migrations | Upgrades are a gate with a prompt |
| Tasks and operations are built first | Nothing. It was only about the first plan for the agentic work, which is finished. |
| The CLI is the only interface for agents | Your own agents use the CLI |
| The first agents come with chat and settings | Watch and configure agents in the browser, There are six agents |
| The first plan checks approvals | Accepted decisions link to your approval |
| The first plan is built in the main folder | Nothing. It was only about the first plan for the agentic work, which is finished. |
| The whole glossary proposal is applied | Nothing. The proposal is applied, so nothing is left to do. |

## Corrected, because something newer contradicted it

| Decision | What was wrong |
| --- | --- |
| Your own agents use the CLI | It said that all agents only use the CLI. Built-in agents came later and have tools of their own. |
| You can choose the agent for a task | It sent every answer to the architect. You agreed later that the editor takes answers that only select an option, and Atelier already works that way. |
| Agents continue with independent steps | It let the agent judge which steps are independent. Plans now say which steps depend on each other. |
| Extensions share one folder layout | It made the code for the browser optional. A new Playbook now has to bring its screens. |
| Each extension has its own routes | It named an address that the new decision about commands and routes changes. |
| Each record has its own file | It split the plan into many files. All records are now stored in the same way, and the plan is one of them. |
| Playbooks do not know how data is stored | It still had code for upgrades. The gate replaces that. |
| Generated ids are random | It included decisions, which now have readable names. Initiatives get them as well. |
| Work is tracked as tasks | It called a signal a request, and named a command that the plan removes. |
| Claims expire after thirty minutes | It called tasks a separate proposal, although they exist, and it did not say the 30 minutes. |
| Measures come from workspace data | It named fields that the plan removes. |
| Editing a page does not reconcile it | It said outdated and align. The words are drifted and reconcile. |
| Show what drifted before an agent starts | It said Align. The button becomes Reconcile. |
| Pages are Markdown and records are JSON | It named a wrong place for the files of a Playbook. |
| A workspace has many initiatives | It named rules for a plan compiler, which does not exist. |
| Tasks that change the same page wait | It said that all agents have to send a revision. For your own agents, it is optional. |

## Same choice, clearer text

These only named a command that the plan renames. The choice now stands on its own, and the reasons give the command as it is today.

- Agents read only the parts they need
- Commands answer with short results
- Edit a page by section or by text
- One command can make several edits

I also corrected the reasons of a few others, where only an example or a side remark was out of date. Their choice is the same, so they need no check.

## How it stays this way

- A decision can now be replaced. It says what applies instead, and only you can approve that.
- Agents have to look for older decisions on the same topic before they record a new one, and ask you if one of them no longer applies.
- `atelier validate` warns when a page or a decision builds on a replaced one. It found six such links, and all of them are fixed.
- Atelier cannot notice by itself that two texts contradict each other. The review at the end of a plan is a good moment to compare them again.
