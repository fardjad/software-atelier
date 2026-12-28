---
slug: find-your-way
type: note
phase: discuss
order: 5
title: Find your way in the workspace
summary: Why the workspace is hard to navigate, and how to put current work first.
updatedAt: 2026-12-28T12:20:41.418Z
---

**Everything on this page is built.** You chose all four changes and the twelve topics. The text below describes the state before that.

You said that the content is hard to navigate and to understand. I looked at each screen. Most of the trouble is not in the texts, but in where Atelier shows them: finished work takes the best places, and current work is hard to see.

[[hyperagentic:block:phase-questions]]

## What makes it hard

| Where | What you see today |
| --- | --- |
| Sidebar | The 66 pages of the five iterations come before the phases, and all of them are unfolded. You have to scroll past them to reach the three current pages |
| Start page of the initiative | It explains the four phases, but shows no page, no open question, and nothing about what comes next |
| Completion criteria | They say 67%, although no work is unfinished. The criteria ask for pages such as a decision log, and those are in the iterations now |
| Decisions | 143 cards in one list. The one-way doors come first, and the rest follows by name, so decisions about one topic are far apart. **Example:** "A key belongs to one initiative" and "Keys stay in the password store of the system" have many others between them |
| Goal of the initiative | It describes the first version in the words of that time, such as "receiver-agnostic signaling loop" |

## What I would change

**1. Current work first in the sidebar.** The phases with their pages come first, then Agents, Atelier Impact, and Iterations. Iterations start folded, and Atelier remembers what you unfold.

| Today | Then |
| --- | --- |
| Atelier Impact | **1. Discover:** What is left, Every agent can do everything |
| Agents (7 roles) | **2. Discuss:** Large output handling |
| Iterations (66 pages) | 3. Model, 4. Plan |
| 1. Discover | Agents |
| 2. Discuss | Atelier Impact |
| 3. Model, 4. Plan | Iterations (5) |

**2. A start page that says where you are.** It begins with what waits for you, such as open questions and failed steps, then the current pages, then the last iteration. The phases stay below. If no plan is in progress, it says so and does not show the completion criteria.

**3. Decisions in groups.** The list gets headings that fold, and a filter for each group. You chose groups by topic, and the topics are at the end of this page.

**4. A goal in plain words.** For example: "Atelier is a workspace in which you and your agents plan, decide, and review together. This initiative builds Atelier itself." The title becomes "Software Atelier", without "v1 Product Build".

## What stays

- All pages, decisions, and iterations keep their text and their address.
- The page [What is left](page:open-problems) stays the one list of open work. Since each problem has a chain, the view **Chains** in Discover is this list.
- The first two changes also apply to other initiatives. The sidebar belongs to Core. The start page and the list of decisions belong to the embedded Playbook.

## The topics

You chose to group the decisions by topic. These are the twelve that I propose. Each decision is in exactly one.

| Topic | What it is about | Decisions |
| --- | --- | --- |
| **Workspace and initiatives** | What an initiative is, where data is kept, and who can use the web app | 13 |
| **Pages and records** | How they are stored, edited, and checked | 12 |
| **Decisions** | How a decision is accepted, applied, and replaced | 8 |
| **Drift and iterations** | When a page is drifted or settled, and what moves into the archive | 14 |
| **Plans, grillings, and reviews** | How a plan is questioned, executed, and checked | 20 |
| **Signals and tasks** | Who gets which work, and when it waits | 17 |
| **Roles and running agents** | The setup of an agent, its instances, and the controller | 30 |
| **Your own agents** | Agents that you connect yourself, such as Claude Code | 6 |
| **Models, keys, and tools** | Access to models, cost, skills, and MCP servers | 13 |
| **Playbooks and extensions** | What belongs to Core, and what a Playbook or an extension adds | 18 |
| **Commands and upgrades** | The form of the CLI, and the step to a new data format | 12 |
| **Names and glossary** | Which words Atelier uses | 8 |

### Which decision goes where

**Workspace and initiatives:** A workspace has many initiatives; Addresses contain the initiative; An initiative has a readable id; Atelier is for local use only; Current work comes first; Generated ids are random; Local data is named after the id and the creation time of an initiative; Measures come from workspace data; Only you create an initiative; Self-Dev mode has its own switch; Share knowledge and keep signals local; The design is flat with sharp corners; The open initiative is remembered locally.

**Pages and records:** Agents cite the project for each fact; Atelier finishes a change after a crash; Changes to an old revision are rejected; Comments stay with the text they quote; Core stores all records the same way; Diagrams are drawn from data; Each record has its own file; Edit a page by section or by text; Keep the current Mermaid version; One command can make several edits; Pages are Markdown and records are JSON; Validation finds broken links.

**Decisions:** Accept and apply is a second button; Accepted decisions link to your approval; Accepting a change corrects the pages with the old text; Decisions are grouped by topic; Decisions have readable names; Links show which pages a decision affects; Replaced decisions have their own status; Work restarts when its decision changes.

**Drift and iterations:** A decision not to act ends the chain; A finished plan settles only the pages it names; A page depends only on the pages it names; A page whose sources changed is drifted; An iteration keeps a copy of a shared page; Closing an iteration archives settled pages; Editing a page does not reconcile it; Pages are open or aligned or settled; Search includes archived iterations; Show what drifted before an agent starts; The Align button becomes Reconcile; The archive replaces absorb and remove; You can archive a page without a chain; You choose the pages of an iteration.

**Plans, grillings, and reviews:** A grilling ends when only small points are left; A grilling has an agent for each role; A grilling shows which steps it changed; A plan says if it was not grilled; Agents continue with independent steps; Built-in agents share a plan; Built-in and external agents can share a plan; Change a grilling topic in the tree; Each discussion says if it needs a model; Each plan step has its own task; Each plan step names one role; Findings of a review go back up to a limit; Grilling belongs to the Hyperagentic Playbook; Projects decide when agents commit; Reviews of a plan run one after the other; The agent of a step runs its checks; The architect writes small steps; The chain of a problem is visible in three places; The grilling loop comes before the new names; The inbox and the sidebar say that a grilling needs you.

**Signals and tasks:** A notice offers what you can do; A reply goes to the agent of its thread; A signal brings the context it needs; A waiting agent keeps its place; Built-in agents go first; Claims expire after thirty minutes; Each initiative has its own inbox; Everybody sees that a comment lost its text; Finished edits appear right away; One task edits project files at a time; Related tasks share a context; Tasks that change the same page wait; Tasks wait for an agent without a model; Tasks wait for the agent that you chose; The implementer handles Self-Dev comments; Work is tracked as tasks; You can choose the agent for a task.

**Roles and running agents:** A limited agent reports what it may not do; A model reads a large output only when the agent asks; A shortened output says how to get the rest; A waiting instance counts toward the maximum; Agent defaults are shared and personal settings are local; Agent instructions come from three places; Agents have shell access by default; Agents on Windows are not tested; Agents run as instances; Agents send the researcher for large outputs; Atelier does not get in the way of tools such as RTK; Atelier shortens large outputs of commands, files, and searches; Atelier writes short text for agents; Built-in agents are optional and use Pi; Built-in agents embed the Pi SDK; Core includes one general assistant; Core runs agents and Playbooks define them; Find the cause of reloads that miss a skill; Instructions set the scope of an agent; Manage running agents in the browser; One controller runs the agents of an initiative; Outputs are shortened from 350 lines or 10 KB; Roles replace built-in agents and capabilities; The console is the interface of Pi; The controller route names the initiative; The full output is kept until the task is finished; The researcher gets outputs as Pi gives them; Watch and configure agents in the browser; You choose which Pi extensions an agent loads; You start the controller with a command.

**Your own agents:** Agents name the initiative they work on; Agents read only the parts they need; An external agent works for one initiative; Every listener names its agent; You can change a connected agent; Your own agents use the CLI.

**Models, keys, and tools:** A key belongs to one initiative; Agents bring their own integrations; Agents only use access from Atelier; An agent can have its own model access; An initiative can have a daily cost limit; Atelier manages the access to models; Each agent has its own skills and tools; Keys stay in the password store of the system; Saved keys belong to a project folder; Sign in to MCP servers in one place; The CLI can change skills and tools; Track agent cost and use caching; You allow each extension that supplies a key.

**Playbooks and extensions:** A Playbook has its own commands and routes; Core and Playbooks register operations; Core knows no page types of a Playbook; Decisions and plans belong to the Playbook; Dependencies point inward; Each extension has its own routes; Extensions share one folder layout; Extensions without a Playbook have their own place; Placeholders name the Playbook and the kind; Playbooks bring their own screens; Playbooks define their own phases; Playbooks define what the archive keeps; Playbooks define when a page is aligned; Playbooks do not know how data is stored; Playbooks own the lists of linked records; Questions and diagrams belong to the Playbook; The embedded Playbook has no privileges; What a Playbook adds is recognizable.

**Commands and upgrades:** An unknown command says where to look; Commands answer with short results; Commands start with the thing; Commits are pushed and the release waits; Local data has its own version; Old names are removed at once; Only changed data needs an upgrade; The plan lists the new command names; The upgrade gate blocks every command; The upgrade prompt has all instructions; There is one command for each thing; Upgrades are a gate with a prompt.

**Names and glossary:** Artifact and record and grilling are terms; Terms for extension authors have an area; The embedded Playbook is called hyperagentic; The glossary gets the missing terms; The glossary has five areas; Upgrade is the word for new data formats; We say page everywhere; We say signal everywhere.
