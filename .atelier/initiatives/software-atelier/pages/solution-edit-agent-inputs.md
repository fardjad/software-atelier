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
  - atelier-uses-bearer-tokens-and-pluggable-authorization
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
  - admin-is-the-one-role-above-everybody-else
  - skills-mcp-servers-and-pi-extensions-follow-one-rule
  - the-assistant-starts-with-decide-and-send-work
title: How to edit what agents read
summary: You edit AGENTS.md in Atelier first. Skills, MCP servers, and
  extensions get a directory of Atelier. You import what agents should use, and
  Atelier reports when a copy differs from its origin.
updatedAt: 2027-01-01T12:08:41.487Z
updatedBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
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

- Agents load only what is in the folder of Atelier. This is about skills, MCP servers, and extensions: `.pi/SYSTEM.md` and `.pi/prompts/` stay as they are today. "Only shown" suggests it, and you [confirmed it](/initiatives/software-atelier/views/decisions#record-built-in-agents-load-only-from-the-directory).
- Global MCP servers: you named extensions and skills as global, and MCP servers only for the project. You chose to [import them like the rest](/initiatives/software-atelier/views/decisions#record-own-mcp-servers-are-imported-like-the-rest).
- Keys in MCP entries are kept out of the folder, importing waits for the login, and changing the folder is a permission of the set "Decide and send work", not one that stays with admins alone. These follow from earlier decisions and from Git tracking the folder.
- You still start adopting with a URL. It now saves into the folder of Atelier, and the agent no longer asks before it adds an extension.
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

Importing makes a copy, and Atelier changes nothing in the place that it came from. If that is a link, such as `~/.agents/skills/omarchy`, Atelier copies the files behind it, and shows before where the link leads. If it leads to something that an import leaves out, Atelier does not import it. It follows a link inside the folder only if it stays in the folder. It leaves out other links, `.env` files, `node_modules`, and `.git`, says so, and does not count them when it compares the copy with its origin. If the name is there already, a single import asks before it replaces the copy. The import in one step takes the one that agents load today.

The rules of your project for what Git ignores also count in the directory. If they ignore a file of the copy, for example because of `dist/`, it works for you and is missing for everybody else. So after an import or an adoption, Atelier names each such file, there and under **Agents**, and says which rule ignores it. It does not change your rules. For everybody else, such a file counts as missing, and not as a change of the copy.

These are the places that Atelier shows:

| Kind | Project | Your own setup |
| --- | --- | --- |
| Skills | `.agents/skills/`, also in the folders above up to the repository, and `.pi/skills/` | `~/.agents/skills/` and `~/.pi/agent/skills/` |
| MCP servers | `.pi/mcp.json` | `~/.pi/agent/mcp.json` |
| Extensions | `.pi/extensions/` | `~/.pi/agent/extensions/` |

If the controller starts in a terminal, `PI_CODING_AGENT_DIR` replaces `~/.pi/agent/`.

Only built-in agents read the directory of Atelier. Claude Code, Codex, and Pi in your terminal keep reading their own folders.

### Where the directory is

[It is `.atelier/agents/`, tracked by Git](/initiatives/software-atelier/views/decisions#record-the-directory-of-atelier-is-tracked-by-git). I suggest `skills/`, `pi-extensions/`, `mcp.json`, and a file with the origins in it. `.atelier/extensions/` already contains [extensions of Atelier](/initiatives/software-atelier/views/glossary), which are something else.

[[hyperagentic:question:q-agent-inputs-directory]]

### What agents load

[Built-in agents load only from the directory of Atelier](/initiatives/software-atelier/views/decisions#record-built-in-agents-load-only-from-the-directory). Today they load the skills and MCP servers from all places in the table, so after the update they have none until you import them. Atelier therefore offers to import all that they load today in one step.

[[hyperagentic:question:q-agent-inputs-loading]]

### MCP servers

You can import the servers in the `.pi/mcp.json` of the project and [those of your own setup](/initiatives/software-atelier/views/decisions#record-own-mcp-servers-are-imported-like-the-rest). Atelier changes neither file. An entry of the project without a command or an address of its own only changes a server of your own setup. Atelier then imports the two together, as agents use them today. Such an import has both files as its origin. An entry with its own command or address replaces a server of the same name, also as today. A server with `auth` needs a login of Pi, which agents do not get. So Atelier does not import it, and says why. One in the project does not replace yours, as today.

[[hyperagentic:question:q-agent-inputs-global-mcp]]

An entry can contain keys as plain text, in `env`, `headers`, `oauth.clientSecret`, `args`, or `url`. The directory never gets a key that Atelier recognizes. References such as `${DOCS_TOKEN}`, `$DOCS_TOKEN`, and commands such as `!gh auth token` are copied as they are, also in a value such as `Bearer ${DOCS_TOKEN}`. If the text around a reference or in a command looks like it has a key, Atelier replaces the whole value. For a plain value in `env`, `headers`, or `oauth.clientSecret`, Atelier replaces it with a reference, and an admin can save it in [the password store of your system](/initiatives/software-atelier/views/decisions#record-keys-stay-in-the-password-store-of-the-system), because entering keys stays with admins. Without a password store, for example in a container, Atelier reads the reference from an environment variable that **Agents** names. Until then, the server has no key, and **Agents** says so. Atelier never copies such a value, because nobody sees whether it is a key. For one that is no key, such as `LOG_LEVEL=info`, a person who may change the directory types it in the browser, and it is saved in the entry. In `args` and `url`, Atelier replaces what looks like a key in the same way, for example after `--api-key` or in a part named `token`. Pi does not fill in references there, so Atelier does it just before it starts or calls the server. It fills in only the references that it put there itself, in a form that cannot be confused with other text, such as `$filter` in an address. It cannot recognize every key there. So the import shows `args` and `url` without what it replaced, and only the names in `env`, `headers`, and `oauth.clientSecret`, to whoever starts it, which can be an agent, and warns that Git will track it. A saved key belongs to everything in the entry that decides where it goes: the address with the `oauth` settings, or the command with the arguments, folder, and other variables. The key of a model belongs to its address in the same way today. If one of these changes, an admin enters the key again. Otherwise `npx` with another package would get it. The same counts for a login to an MCP server: if its address or its `oauth` settings change, an admin signs in again. Today, such a login belongs only to the name and the address. So **Agents** asks for the open plain values before the key. This protects only keys in the password store: one in an environment variable goes wherever the entry points.

The browser never gets the values of `env`, `headers`, and `oauth.clientSecret`, only their names. `args` and the path of an address are only for those who may change the directory, and before the login for nobody. **Connections** shows more than that today, and has to follow the same rule.

### When the origin differs

[Atelier reports when an import differs from its origin](/initiatives/software-atelier/views/decisions#record-atelier-reports-when-an-import-differs-from-its-origin). For each import, it saves the place or the URL, the commit if there is one, and a hash of the content. For example, an update of Omarchy changes `omarchy` in `/usr/share/`, and Atelier then says that your copy is older.

| Origin | Your copy | Atelier shows | You can |
| --- | --- | --- | --- |
| Same | Same | Nothing | |
| Changed | Same | The origin changed | See the difference and import again |
| Same | Changed | Changed in Atelier | Keep it, or import again and lose the change |
| Changed | Changed | Both changed | See the difference and choose one. Atelier does not merge them |
| Not there | Any | The origin is not on this machine | Keep it or remove it |
| None saved, for example because an agent wrote the file itself | Any | Added here, without an origin | Keep it or remove it |

Atelier compares files on this machine by itself. For a URL, [you start the check](/initiatives/software-atelier/views/decisions#record-you-start-the-check-of-an-origin-on-the-web), and an agent downloads the files for it. I read "external/web ones" as origins that are a URL; comment if you also meant paths outside the project. Atelier does not compare the values of an MCP server that it replaced or that somebody typed for them, only their names. It keeps them when you import again, unless what a key belongs to has changed.

A copy that you replace or remove goes to [a folder for removed files](/initiatives/software-atelier/views/decisions#record-removed-skills-and-extensions-are-kept-in-a-folder), `~/.config/atelier/removed/`. The entry of an MCP server goes there too, as a file.

[[hyperagentic:question:q-agent-inputs-removed-files]]

### Adopting from a URL

[You enter the URL under Agents](/initiatives/software-atelier/views/decisions#record-you-start-adopting-with-a-url-under-agents), and Atelier sends a task to the agent that you choose. It works for [skills and extensions](/initiatives/software-atelier/views/decisions#record-an-agent-can-adopt-extensions-from-a-url-too). The agent needs a shell, the network, and the permission to change the directory. Auto takes the assistant, which [has both from the start](/initiatives/software-atelier/views/decisions#record-the-assistant-starts-with-decide-and-send-work), as the architect and the editor do. The list shows an agent that cannot do it as not available, and says why. If this is the assistant, for example because you took a permission from it, Auto is not available either. The same counts for an agent that checks an origin on the web.

1. It downloads the files into a temporary folder and runs nothing of them, also no install scripts.
2. The agent saves these files in the directory, with their origin and commit. A built-in agent does this with a tool of Atelier, which checks its role, and an external agent with a command, which checks your CLI key. It leaves out the same files as an import, and says so. The agent does not write there itself. If something with this name is there already and came from elsewhere, or was changed in Atelier, Atelier says so, and the agent asks before it replaces it. Whoever may answer questions and change the directory can answer that. What it replaces goes to the folder for removed files.
3. It counts from then on, [without your click](/initiatives/software-atelier/views/decisions#record-skills-mcp-servers-and-pi-extensions-follow-one-rule), for a skill and for an extension. The result of the task shows the files, scripts, packages, license, and commit, and you can remove it under **Agents**.

An MCP server has no files to download. An agent adds its entry in the same way, and it counts from then on too. If the entry has keys or other plain values, the server starts only after somebody entered them. This is the one exception to the rule that everything counts at once: Atelier cannot tell a plain value from a key, and a key that is in Git once stays in its history.

Adopting again after a change of the origin works the same way. `pi install` does not help here, because it puts a package where Atelier does not look.

These steps are instructions, and text in a downloaded file can tell the agent to do something else. An agent can also add something that you did not ask for. Other agents follow the text of a skill, and an MCP server or an extension is a program that runs with your rights, also if the agent that added it is in a sandbox. Git shows each change, and **Agents** shows who made it if it was made through Atelier. `SECURITY.md` has to say this. If you do not want it, take the permission from your CLI key, from the roles in every initiative, and from the people who have it. Do this again for each new CLI key and each new initiative, because they start with it, and what an agent adds in one initiative reaches all of them.

[[hyperagentic:question:q-agent-inputs-adopt-start]]

[[hyperagentic:question:q-agent-inputs-auto-agent]]

[[hyperagentic:question:q-agent-inputs-folder-depth]]

### Turning them on

[Skills, MCP servers, and extensions follow one rule](/initiatives/software-atelier/views/decisions#record-skills-mcp-servers-and-pi-extensions-follow-one-rule): a new one is on for every role, and nobody has to allow it. [Each role has its own skills and tools](/initiatives/software-atelier/views/decisions#record-each-agent-has-its-own-skills-and-tools), as today, so you can turn each one off for a role. Turning it on again counts at once. This needs the permission to change pages and records, as [the sign-in page](page:solution-sign-in#when-the-shell-of-a-role-is-blocked) says, and not the one for the directory. These settings use names, so a copy with the same name keeps them. Extensions get the same setting as skills, a list of what is off. Today they have a list of what is on, which is only yours and stays on your machine. The import in one step reads your lists of all initiatives, takes over each extension that is on somewhere, and turns it off in every initiative for the roles that did not have it. In an initiative that you create later, all are on. If somebody else imported before you, what is in the directory already stays, with its settings for the roles: your import adds only what is missing. It shows the list first and leaves out what somebody removed in Atelier, unless you select it. It saves the copies and these settings together or not at all, and only somebody who may change all initiatives can start it.

[Atelier's own extensions](/initiatives/software-atelier/views/decisions#record-atelier-asks-before-it-runs-a-new-or-changed-extension) in `.atelier/extensions/` are something else: an admin still allows those.

Everything in the directory needs your trust in the project, as skills and MCP servers in `.agents/skills/` and `.pi/` do today. Atelier asks once, and not again when something changes, for example after a `git pull`. The controller checks this only when it starts (`src/infrastructure/adapters/project-trust.ts`), and looks only in `.pi/` and `.agents/skills/`. So it also has to look in `.atelier/agents/`, and check again with every reload. This is new for your own skills and servers, which run without it today. If the project is not trusted yet, Atelier asks an admin as soon as something is in the directory, however it got there, and until then agents load nothing from it.

After a change, instances reload, and after a change to an extension that is on, they restart. They do this by themselves, as after a change to the settings of a role today, and one that is working does it after its task. When you remove something, you can also restart them right away.

### Who may change the directory

[Editing what agents read waits for the login](/initiatives/software-atelier/views/decisions#record-editing-what-agents-read-waits-for-the-login). Until it works, the UI shows `AGENTS.md` and you can comment on it, but it cannot save, add, or remove it. Once the login works, editing `AGENTS.md` comes first, and only signed-in people who may decide can change it. Changing MCP servers, removing skills and extensions, importing, and adopting come after, because they also save programs through the server. The changes now stay in one project, but these programs still run with your rights.

[Admin is the one role above everybody else](/initiatives/software-atelier/views/decisions#record-admin-is-the-one-role-above-everybody-else). Changing MCP servers, removing skills and extensions, importing, and adopting are not among the rights that stay with admins. They are one permission, which is [part of the set "Decide and send work"](/initiatives/software-atelier/views/decisions#record-skills-mcp-servers-and-pi-extensions-follow-one-rule), so agents have it too, through your CLI key or their role. The rights that stay with admins in the browser are: inviting people and selecting permissions, allowing an extension of Atelier, a wider list of a role, trusting the project, entering provider and MCP keys, typing in the console of an agent, and changing the other settings of a role, such as its model, cost limit, and shell. Only the browser key of a person can have them; no CLI, agent, or controller gets them. A CLI never accepts a decision or answers in your name. The directory belongs to no initiative, so this permission also counts for a person, key, or role that is limited to some of them, as every built-in role is. What they add then reaches the agents of all initiatives. The same counts for whoever may change `AGENTS.md`, which belongs to no initiative either. Instances also reload after it is saved in Atelier.

[[hyperagentic:question:q-agent-inputs-write-protection]]

You answered the next question while MCP servers and extensions still waited for an admin. That no longer counts, because all three now follow one rule. For the same reason, other answers on this page no longer count where they say that an agent asks before it installs an extension, that an extension starts off or needs the owner, that only you change MCP servers or remove skills and extensions, or that your own Pi in the terminal loads an adopted extension. Atelier also removes only what is in its own directory, and not a skill in your home folder, as an example in another answer says:

[[hyperagentic:question:q-agent-inputs-cli]]

| Who | `AGENTS.md` | Directory of Atelier |
| --- | --- | --- |
| Admin, in the browser | Edit, add, remove | Everything, and enter keys |
| May decide and send work, in the browser | Edit, add, remove | Import, adopt, change, and remove |
| May only comment | Read | View |
| CLI, assistant, architect, and editor | Not through Atelier | Import, adopt, change, and remove, as [you decided](/initiatives/software-atelier/views/decisions#record-skills-mcp-servers-and-pi-extensions-follow-one-rule) |

This is how the sets start. An admin can give the permission to others or take it away.

An agent that can write in the project, with a shell or from a sandbox that allows it, can still change the files directly, as it can today. Atelier then shows them as changed.

## AGENTS.md

[Atelier edits AGENTS.md as the file itself](/initiatives/software-atelier/views/decisions#record-atelier-edits-agents-md-as-the-file-itself). It waits for the login: until then, Atelier shows the file and you can comment on it, but the UI cannot save, add, or remove it. Once the login works, editing `AGENTS.md` comes first, and only signed-in people who may decide can change it. A program with a shell and without a sandbox can still write the file directly, and so can a built-in agent with its file tools, also without a shell, and Atelier then shows the change.

[[hyperagentic:question:q-agents-md-in-atelier]]

- Atelier offers a fixed set of files, starting with the `AGENTS.md` at the root of the project. It refuses to save over a change that it has not shown you.
- If the file is a link, for example to `CLAUDE.md`, Atelier saves to the file behind it. Removing it removes only the link. If a link leads out of the project or to a `.env` file, Atelier shows only where it leads, and not what is in the file. Otherwise a changed link could show a private file of yours to everybody who may read.
- A removed `AGENTS.md` goes to the folder for removed files, because Git may not have your last changes.

Pi reads the first of `AGENTS.override.md`, `AGENTS.md`, and `CLAUDE.md` (the last two also with the ending `.MD`) in the project, and one from each folder above it. So Atelier says when an `AGENTS.override.md` hides your file, and before you add or remove an `AGENTS.md` next to a `CLAUDE.md`. It names the files from the folders above, without changing them.

You can comment only on `AGENTS.md` in the first version, not on skills or extensions.

Editing `AGENTS.md` waits for the login too, although the answer about protecting the directory says that it does not have to.

## Does it need a model?

Yes. Before somebody can build it, a page has to say:

- how a comment points at a project file, in which initiative it shows up, and what happens when the file changes under an open comment, an unsaved edit, or a task
- what the file with the origins contains, and what of it is only true on one machine
- how an extension that needs npm packages gets them, and what happens to one that loads files from outside its own folder
- whether the server or the controller compares and copies the files, and what works without a controller
- how a server that waits for its key shows this
- how the instances of all initiatives learn that they should reload
- How a question of an agent says that its answer also needs the permission to change the directory.
