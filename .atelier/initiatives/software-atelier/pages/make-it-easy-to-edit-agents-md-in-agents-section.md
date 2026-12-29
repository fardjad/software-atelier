---
slug: make-it-easy-to-edit-agents-md-in-agents-section
type: problem-brief
phase: discover
order: 5
title: Make it easy to edit AGENTS.md in Agents section
summary: AGENTS.md and the skills, MCP servers, and Pi extensions of built-in
  agents can only be changed outside Atelier.
updatedAt: 2026-12-29T18:45:31.101Z
---

## Problem Statement

Built-in agents depend on the project instructions in `AGENTS.md`, and on the skills, MCP servers, and plugins (extensions of Pi) configured for them. Atelier reads these inputs at agent startup, but it gives no convenient place to see or change them:

- `AGENTS.md` is never shown or edited in Atelier. It is only mentioned in a note in each role's settings. Because it is not a workspace page, Atelier's highlighting and comments do not apply to it, and an agent cannot be sent a comment about a line of it. Today the only way to see or change `AGENTS.md` is an external editor.
- The skills, MCP servers, and plugins for built-in agents appear only as read-only names or per-role on/off controls. Adding, editing, installing, or removing any of them means finding and editing Pi's files and folders on disk, then reloading or restarting the agents.
- There is no convenient way to keep `AGENTS.md` accurate and concise, or to have an agent help review or optimize it, while the documentation it links to is edited and reviewed in Atelier.

The opportunity is one convenient place in Atelier to see and edit `AGENTS.md` with highlighting and commenting, and to manage skills (both shared or external from the user's setup and internal to the project), MCP servers, and plugins for built-in agents.

## Who Is Affected & Current Failure Modes

- **People setting up built-in agents for a project.** They must leave Atelier to open `AGENTS.md` in another editor, cannot point an agent at a specific line with a text comment, and cannot tell from Atelier whether their change was loaded until the agents reload. The per-role **Additional instructions** field is a separate textarea for one role in one initiative, not the project's instruction file.
- **Teams reviewing project instructions.** `AGENTS.md` is meant to stay short and link to documentation pages. Highlights, comment threads, and agent tasks live on workspace pages, so review of `AGENTS.md` happens outside the workspace, leaves no record, and can drift from the docs it points to.
- **People managing what agents can use.** Skills, MCP servers, and Pi extensions are configured by hand in several locations: the user's setup (`~/.agents/skills/`, `~/.pi/agent/skills/`, `~/.pi/agent/mcp.json`, `~/.pi/agent/extensions/`) and the project (`.agents/skills/`, `.pi/skills/`, `.pi/mcp.json`). Atelier lists what an agent found and lets people turn items off or on per role, but offers no way to see details, or to add, edit, install, or remove them. A typo or missing file shows up only as a load problem or a missing tool, after a reload.
- **Users of built-in agents indirectly.** When `AGENTS.md` is stale or contradicts the docs, or when a role lacks a skill, server, or extension, agent behavior is wrong and the cause is neither visible nor fixable from an Atelier page.

## Current Reality & Evidence

```mermaid
flowchart LR
  F[AGENTS.md and Pi files for skills, MCP servers, and extensions] -->|read when an instance starts, on reload or restart| A[Built-in agents]
  P[Workspace pages and records] --> C[Highlighting, comments, and agent tasks]
  F -->|not a workspace page| N[No view, editing, highlighting, or comments in Atelier]
  N --> M[Hand-edited on disk outside Atelier]
  C -.->|does not reach AGENTS.md or the config files| F
```

- **`AGENTS.md` is loaded but only referenced in role settings.** Built-in agents receive the project's instructions, such as `AGENTS.md` (`docs/user/reference/built-in-agents.md:21`). The only mention in the Agents UI is the note "The agent also follows the AGENTS.md of your project" (`src/infrastructure/web/client/agents/RoleSettingsView.tsx:724`; `docs/user/how-to/run-agents.md:71`). Role settings also offer **Additional instructions** as a textarea (`RoleSettingsView.tsx:697-716`), which applies to one role in one initiative and does not change the file.
- **The Agents screen has no file section for `AGENTS.md`.** Its sections are Instances, Costs, Connections, and Settings (`src/infrastructure/web/client/agents/AgentsView.tsx:84-88`).
- **Highlights and comments attach to saved page content.** A text-selection comment is anchored only when its quote is in the saved title, summary, or Markdown of a workspace page (`src/model/initiative.ts:105-118`, `src/model/page-text.ts:62-71`). `AGENTS.md` is a project file, not a workspace page, so it gets no text highlights or comment threads and no agent task can point at its lines.
- **Skills are shown only as names and per-role toggles.** Connections prints the skill names the controller found as a sentence (`src/infrastructure/web/client/agents/AgentConnections.tsx:46-55`), and role settings only have checkboxes to turn skills off or on (`src/infrastructure/web/client/agents/RoleSettingsView.tsx:137-191`). Documented sources are the user's setup (`~/.agents/skills/`, `~/.pi/agent/skills/`) and the project (`.agents/skills/`, `.pi/skills/`) (`docs/user/reference/built-in-agents.md:21-23`); the instance adds `~/.pi/agent/skills` (`src/infrastructure/agents/pi/instance.ts:723`). There is no UI to view, create, edit, install, or remove a skill; the how-to says to change the files and reload the agents (`docs/user/how-to/run-agents.md:73-78`).
- **MCP servers are defined only in JSON files.** Connections lists servers "Found in your setup of Pi" and offers sign in, sign out, and reconnect (`AgentConnections.tsx:24-44,127-140`), while role settings choose the servers and tools per role (`src/infrastructure/web/client/agents/McpToolsSetting.tsx`). Server definitions are read from `~/.pi/agent/mcp.json` and, when the project is trusted, `.pi/mcp.json` (`src/infrastructure/agents/pi/mcp.ts:70-73`). There is no UI to add, edit, or delete a server definition.
- **Plugins of built-in agents are Pi extensions on disk.** The controller lists extensions from `~/.pi/agent/extensions/` (`src/infrastructure/agents/pi-extensions.ts:51-65`, `src/infrastructure/agents/pi/instance.ts:672-675`). Role settings only toggle them on or off, all off by default (`RoleSettingsView.tsx:194-249`, `docs/user/reference/built-in-agents.md:31-53`). Extensions in a project's `.pi/extensions/` never run and are never listed. Installing or editing one happens in files outside Atelier, followed by a reload or restart.
- **Project files need trust, and changes need a reload.** Project skills and `.pi/mcp.json` load only after the user trusts the project (`src/infrastructure/agents/project-trust.ts:22-55`; `docs/user/reference/built-in-agents.md:23`). After `AGENTS.md` or these files change, agents load them again only on reload or restart (`docs/user/reference/built-in-agents.md:17`). The lists shown in the UI come from what an instance reports when it loads (`src/infrastructure/agents/hub.ts:585-598`, `src/infrastructure/agents/pi/instance.ts:724-731`).
