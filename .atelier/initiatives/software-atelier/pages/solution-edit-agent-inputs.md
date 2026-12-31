---
slug: solution-edit-agent-inputs
type: note
phase: discuss
order: 30
dependsOn:
  - make-it-easy-to-edit-agents-md-in-agents-section
  - agent-instructions-come-from-three-places
  - each-agent-has-its-own-skills-and-tools
  - skills-and-extensions-are-removed-or-adopted
  - atelier-has-a-directory-for-skills-mcp-servers-and-extensions
  - atelier-reports-when-an-import-differs-from-its-origin
  - atelier-edits-agents-md-as-the-file-itself
  - you-choose-which-pi-extensions-an-agent-loads
  - atelier-gets-authentication-and-the-cli-uses-oauth
  - an-agent-can-adopt-extensions-from-a-url-too
  - you-start-adopting-with-a-url-under-agents
  - removed-skills-and-extensions-are-kept-in-a-folder
  - you-choose-a-permission-set-for-core-and-one-for-the-playbook
  - you-select-the-permissions-of-every-client
  - atelier-asks-before-it-runs-a-new-or-changed-extension
  - keys-stay-in-the-password-store-of-the-system
  - you-start-the-check-of-an-origin-on-the-web
  - the-directory-of-atelier-is-tracked-by-git
  - built-in-agents-load-only-from-the-directory
  - own-mcp-servers-are-imported-like-the-rest
  - editing-what-agents-read-waits-for-the-login
  - you-can-name-other-people-as-admins
title: How to edit what agents read
summary: You edit AGENTS.md in Atelier first. Skills, MCP servers, and
  extensions get a directory of Atelier. You import what agents should use, and
  Atelier reports when a copy differs from its origin.
updatedAt: 2026-12-30T18:03:19.119Z
---

Discusses [Make it easy to edit AGENTS.md in Agents section](page:make-it-easy-to-edit-agents-md-in-agents-section).

You edit `AGENTS.md` in Atelier as the file itself. Skills, MCP servers, and Pi extensions get a directory of Atelier. What is elsewhere on your machine or in the project is only shown, and you import what your agents should use.

## What I understood from your comment

Please check this. Comment on any line that is wrong.

You wrote:

> to make this consistent and give more control, we should probably support skills, mcps, and extensions in a directory specific to atelier.
>
> Global extensions and skills are only shown and can be imported to atelier (the local directory) and then we should probably store the origin and report when they don't match and allow re-importing/re-adopting.
>
> Project specific skill, mcps, and extensions work in a similar way

This is how I read it, part by part.

| You wrote | I understand |
| --- | --- |
| "to make this consistent and give more control" | The goal: skills, MCP servers, and extensions are handled in one way, and you decide what agents get |
| "a directory specific to atelier" | Atelier gets its own folder for all three kinds. You later chose `.atelier/agents/`, tracked by Git |
| "Global extensions and skills are only shown" | Atelier lists what is in your home folder and never edits or removes it there |
| "and can be imported to atelier (the local directory)" | You can copy a global skill or extension into the folder of this project. "Local" means of this project, and not of your whole machine |
| "store the origin" | For each copy, Atelier saves where it came from: a path or a URL |
| "report when they don't match" | Atelier tells you when the copy and its origin differ, whichever of the two changed. For an origin on the web, it checks only when you trigger it, as you added in a later comment |
| "allow re-importing/re-adopting" | You can fetch the origin again: import again for a path, and have an agent adopt again for a URL |
| "Project specific skill, mcps, and extensions work in a similar way" | What is in `.agents/skills/` and `.pi/` of the project is also only shown, can be imported, has an origin, and is reported when it differs |

What I added, and you did not write:

- Agents load only what is in the folder of Atelier. "Only shown" suggests it, and you [confirmed it](/initiatives/software-atelier/views/decisions#record-built-in-agents-load-only-from-the-directory).
- Global MCP servers: you named extensions and skills as global, and MCP servers only for the project. You chose to [import them like the rest](/initiatives/software-atelier/views/decisions#record-own-mcp-servers-are-imported-like-the-rest).
- Keys in MCP entries are kept out of the folder, importing waits for the login, and changing the folder is a permission that the owner or an admin selects for each client, not one that stays with the owner and admins alone. These follow from earlier decisions and from Git tracking the folder.
- Adopting from a URL stays as you decided before, and now saves into the folder of Atelier.
- `AGENTS.md` is not part of this comment. You still edit the file itself.

| Input | Before the login | Once the login works |
| --- | --- | --- |
| `AGENTS.md` | View and comment | Edit, add, remove |
| Skills and extensions in the directory of Atelier | None yet | Import, adopt from a URL, compare with the origin, remove |
| MCP servers in the directory of Atelier | None yet | Import, compare with the origin, add, edit, remove |
| Skills, MCP servers, and extensions elsewhere | View | View and import |

The login is in [How you and the CLI sign in](page:solution-sign-in).

## Skills, MCP servers, and extensions

[Atelier has a directory for skills, MCP servers, and extensions](/initiatives/software-atelier/views/decisions#record-atelier-has-a-directory-for-skills-mcp-servers-and-extensions).

```mermaid
flowchart LR
  G["Your own setup<br/>~/.agents/ and ~/.pi/agent/"] -->|import| A["Directory of Atelier"]
  P["Project<br/>.agents/skills/ and .pi/"] -->|import| A
  U["URL"] -->|an agent adopts it| A
  A --> B["Built-in agents<br/>on or off for each role"]
```

Importing makes a copy, and Atelier changes nothing in the place that it came from. If that is a link, such as `~/.agents/skills/omarchy`, Atelier copies the files behind it.

These are the places that Atelier shows:

| Kind | Project | Your own setup |
| --- | --- | --- |
| Skills | `.agents/skills/`, also in the folders above up to the repository, and `.pi/skills/` | `~/.agents/skills/` and `~/.pi/agent/skills/` |
| MCP servers | `.pi/mcp.json` | `~/.pi/agent/mcp.json` |
| Extensions | `.pi/extensions/` | `~/.pi/agent/extensions/` |

`PI_CODING_AGENT_DIR` replaces `~/.pi/agent/`.

Only built-in agents read the directory of Atelier. Claude Code, Codex, and Pi in your terminal keep reading their own folders.

### Where the directory is

[It is `.atelier/agents/`, tracked by Git](/initiatives/software-atelier/views/decisions#record-the-directory-of-atelier-is-tracked-by-git). I suggest `skills/`, `pi-extensions/`, `mcp.json`, and a file with the origins in it. `.atelier/extensions/` already contains [extensions of Atelier](/initiatives/software-atelier/views/glossary), which are something else.

[[hyperagentic:question:q-agent-inputs-directory]]

### What agents load

[Built-in agents load only from the directory of Atelier](/initiatives/software-atelier/views/decisions#record-built-in-agents-load-only-from-the-directory). Today they load the skills and MCP servers from all places in the table, so after the update they have none until you import them. Atelier therefore offers to import all that they load today in one step.

[[hyperagentic:question:q-agent-inputs-loading]]

### MCP servers

You can import the servers in the `.pi/mcp.json` of the project and [those of your own setup](/initiatives/software-atelier/views/decisions#record-own-mcp-servers-are-imported-like-the-rest). Atelier changes neither file.

[[hyperagentic:question:q-agent-inputs-global-mcp]]

An entry can contain keys as plain text, in `env`, `headers`, `oauth.clientSecret`, `args`, or `url`. The directory never gets a key that Atelier recognizes. References such as `${DOCS_TOKEN}` are copied as they are. For a plain value in `env`, `headers`, or `oauth.clientSecret`, Atelier offers to move it to [the password store of your system](/initiatives/software-atelier/views/decisions#record-keys-stay-in-the-password-store-of-the-system) and saves only a reference to it. It cannot recognize every key in `args` or `url`, so you see the entry before it is saved.

The browser never gets the values of `env`, `headers`, and `oauth.clientSecret`, only their names. `args` and the path of an address are only for the owner and admins, and before the login for nobody. **Connections** shows more than that today, and has to follow the same rule.

### When the origin differs

[Atelier reports when an import differs from its origin](/initiatives/software-atelier/views/decisions#record-atelier-reports-when-an-import-differs-from-its-origin). For each import, it saves the place or the URL, the commit if there is one, and a hash of the content. For example, an update of Omarchy changes `omarchy` in `/usr/share/`, and Atelier then says that your copy is older.

| Origin | Your copy | Atelier shows | You can |
| --- | --- | --- | --- |
| Same | Same | Nothing | |
| Changed | Same | The origin changed | See the difference and import again |
| Same | Changed | Changed in Atelier | Keep it, or import again and lose the change |
| Changed | Changed | Both changed | See the difference and choose one. Atelier does not merge them |
| Not there | Any | The origin is not on this machine | Keep it or remove it |

Atelier compares files on this machine by itself. For a URL, [you start the check](/initiatives/software-atelier/views/decisions#record-you-start-the-check-of-an-origin-on-the-web), and an agent downloads the files for it. I read "external/web ones" as origins that are a URL; comment if you also meant paths outside the project. A difference in a key of an MCP server is not reported.

A copy that you replace or remove goes to [a folder for removed files](/initiatives/software-atelier/views/decisions#record-removed-skills-and-extensions-are-kept-in-a-folder), `~/.config/atelier/removed/`. An MCP server is only deleted.

[[hyperagentic:question:q-agent-inputs-removed-files]]

### Adopting from a URL

[You enter the URL under Agents](/initiatives/software-atelier/views/decisions#record-you-start-adopting-with-a-url-under-agents), and Atelier sends a task to the agent that you choose. It works for [skills and extensions](/initiatives/software-atelier/views/decisions#record-an-agent-can-adopt-extensions-from-a-url-too). The agent needs a shell and the network.

1. It downloads the files into a temporary folder and runs nothing of them, also no install scripts.
2. It shows you the files, scripts, packages, license, and commit. If something with this name is there already, it shows both.
3. After you agree, a command saves exactly these files in the directory, with their origin. The agent does not write there itself.

Adopting again after a change of the origin works the same way. `pi install` does not help here, because it puts a package where Atelier does not look.

These steps are instructions, and text in a downloaded skill can tell the agent to do something else. `SECURITY.md` already says this about everything that agents read.

[[hyperagentic:question:q-agent-inputs-adopt-start]]

[[hyperagentic:question:q-agent-inputs-folder-depth]]

### Turning them on

[Each role has its own skills and tools](/initiatives/software-atelier/views/decisions#record-each-agent-has-its-own-skills-and-tools), as today. A new skill or MCP server is on for every role, and [a new extension is off](/initiatives/software-atelier/views/decisions#record-you-choose-which-pi-extensions-an-agent-loads). These settings use names, so a copy with the same name keeps them. If you remove an extension, Atelier also turns its name off, so that a later one with this name does not run by itself.

An extension is code that runs with your rights. For [Atelier's own extensions](/initiatives/software-atelier/views/decisions#record-atelier-asks-before-it-runs-a-new-or-changed-extension), you decided that the owner or an admin allows new and changed code. I suggest the same for Pi extensions in the directory. Importing one yourself allows exactly this code. If an agent or a `git pull` changes it, it stops running until the owner or an admin allows it again.

Skills and MCP servers in the directory need your trust in the project, as those in `.agents/skills/` and `.pi/` do today. The controller checks this only when it starts (`src/infrastructure/adapters/project-trust.ts`), so it has to check again with every reload.

After a change, instances need a reload, and after a change to an extension that is on, a restart. Atelier makes these changes itself, so it can offer that right away.

### Who may change the directory

[Editing what agents read waits for the login](/initiatives/software-atelier/views/decisions#record-editing-what-agents-read-waits-for-the-login). Until it works, the web app shows `AGENTS.md` and you can comment on it, but it cannot save, add, or remove it. Once the login works, editing `AGENTS.md` comes first, and only signed-in people who may decide can change it. Changing MCP servers, removing skills and extensions, importing, and adopting come after, because they also save programs through the web app. The changes now stay in one project, but these programs still run with your rights.

[You can name other people as admins](/initiatives/software-atelier/views/decisions#record-you-can-name-other-people-as-admins). Changing MCP servers, removing skills and extensions, importing, and adopting are not among the rights that stay with the owner and admins. They are permissions that the owner or an admin selects for each client, so they can give them to a client too. The rights that stay with the owner and admins in the browser are: inviting people and selecting permissions, allowing an extension, trusting the project, entering keys, and typing in the console of an agent. Only the browser key of a person can have them; no CLI, agent, or controller gets them. A CLI never accepts a decision or answers in your name.

[[hyperagentic:question:q-agent-inputs-write-protection]]

Under the earlier decisions, who could change these was fixed:

| Who | `AGENTS.md` | Directory of Atelier |
| --- | --- | --- |
| Owner or admin | Edit, add, remove | Everything |
| May decide and send work | Edit, add, remove | View. If they send a URL, only the owner or an admin can agree to what the agent found |
| May only comment | Read | View |
| CLI | No | Hand over what an agent downloaded. The owner or an admin agrees in the browser |

An agent with a shell and without a sandbox can still change the files directly, as it can today. Atelier then shows them as changed.

## AGENTS.md

[Atelier edits AGENTS.md as the file itself](/initiatives/software-atelier/views/decisions#record-atelier-edits-agents-md-as-the-file-itself). It waits for the login: until then, Atelier shows the file and you can comment on it, but the web app cannot save, add, or remove it. Once the login works, editing `AGENTS.md` comes first, and only signed-in people who may decide can change it. A program with a shell and without a sandbox can still write the file directly, and Atelier then shows the change.

[[hyperagentic:question:q-agents-md-in-atelier]]

- Atelier offers a fixed set of files, starting with the `AGENTS.md` at the root of the project. It refuses to save over a change that it has not shown you.
- If the file is a link, for example to `CLAUDE.md`, Atelier saves to the file behind it. Removing it removes only the link. A link that leads out of the project is only shown.
- A removed `AGENTS.md` goes to the folder for removed files, because Git may not have your last changes.

Pi reads the first of `AGENTS.override.md`, `AGENTS.md`, and `CLAUDE.md` (the last two also with the ending `.MD`) in the project, and one from each folder above it. So Atelier says when an `AGENTS.override.md` hides your file, and before you add or remove an `AGENTS.md` next to a `CLAUDE.md`. It names the files from the folders above, without changing them.

You can comment only on `AGENTS.md` in the first version, not on skills or extensions.

## Does it need a model?

Yes. Before somebody can build it, a page has to say:

- how a comment points at a project file, in which initiative it shows up, and what happens when the file changes under an open comment, an unsaved edit, or a task
- what the file with the origins contains, and what of it is only true on one machine
- how an extension that needs npm packages gets them, and what happens to one that loads files from outside its own folder
- whether the web app or the controller compares and copies the files, and what works without a controller
- how a question of an agent is marked as one that only the owner or an admin can answer
- how the instances of all initiatives learn that they should reload
