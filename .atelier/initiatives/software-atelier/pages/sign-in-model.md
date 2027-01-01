---
slug: sign-in-model
type: domain-model
phase: model
order: 41
dependsOn:
  - solution-sign-in
  - changing-pages-and-records-is-a-permission-of-its-own
  - the-assistant-starts-with-decide-and-send-work
title: "Sign-in: keys, people, and permissions"
summary: The models, the permission rule, the permissions of Core, what each
  kind of key can never do, and rules that must always hold.
updatedAt: 2027-01-01T01:08:45.949Z
---

This is the model behind [How you and the CLI sign in](page:solution-sign-in): who asks, what they may do, and what must always be true. [Parts and flows](page:sign-in-architecture) shows the processes, and [code layout](page:sign-in-code-layout) where each part goes. All of it is built, in `src/model/access/`.

## Aggregates

```mermaid
classDiagram
  Person "1" --> "*" Key : parent of
  Person "1" --> "*" WorkspaceRights : one per workspace
  Person "1" --> "*" SignInLink : gets
  SignInLink ..> Key : becomes
  Key --> "1" Workspace
  RoleLists --> "1" Initiative
  Person "1" --> "*" ExternalAgent : owns
  Person "1" --> "*" AccessRequest : allows
  Task --> "1" Sender
  Sender --> Key
```

| Model | Owns | Page |
| --- | --- | --- |
| Person, key, sign-in link | Who somebody is, how long a key works, and how it ends | [Person, key, and link](page:sign-in-model-person-key) |
| Role lists | What a built-in agent may do, what waits to be allowed, and when its shell is blocked | [Role permissions](page:sign-in-model-role-lists) |
| Sender | Who waiting work comes from, and who did what | [Senders and names](page:sign-in-model-sender) |

## Keys and their parents

```mermaid
flowchart LR
  P["Person<br/>allow + block list"]
  P --> B["Browser key<br/>allow + block list"]
  P --> C["CLI key<br/>allow + block list"]
  P --> G["Program key<br/>allow + block list"]
  R["Role<br/>allow + block list, no parent"] -.-> T["Role token"]
  K["Controller key<br/>fixed rights, no lists"] -- asks for --> T
```

The link from a person to a key is live. What the person loses, the key loses at its next request.

## The permission rule

```text
may(key, permission, initiative):
  key works and belongs to this workspace
  and its kind can ever have the permission
  and (key is the browser key of an admin
       or (covers(key.lists, permission) and initiative in key.initiatives
           and (covers(person.lists, permission)
                and initiative in person.initiatives)))

covers(lists, permission):
  permission not in lists.block
  and (lists.allow is everything, or names it, or names a set that has it)
```

Some checks come later than the request: whether the sender of a task may still send work, and whether the author of a comment may decide or send work. They use the same rule with the kind of key that is saved with the task or comment. So what an admin sent or wrote in the browser is not limited by their lists, and what came from their CLI is. The key may have run out by then. When the key or access was ended, or the signing key changed, is on the page about [senders](page:sign-in-model-sender), and counts for comments in the same way.

A role uses `covers` alone, on [the lists that count](page:sign-in-model-role-lists), for the initiative of its controller.

## Permissions of Core

You chose that [changing content is a permission of its own](/initiatives/software-atelier/views/decisions#record-changing-pages-and-records-is-a-permission-of-its-own).

| Permission | Allows | Read and comment | Decide and send work |
| --- | --- | --- | --- |
| `read` | Read pages, records, search, and results | ✅ | ✅ |
| `comment` | Write comments and replies | ✅ | ✅ |
| `write` | Change pages, records, and initiatives, and turn skills, MCP tools, and Pi extensions on or off for a role | ❌ | ✅ |
| `decide` | Accept decisions and answer questions | ❌ | ✅ |
| `send-work` | Send comments, signals, and plans to agents | ❌ | ✅ |
| `see-output` | Read agent consoles and output | ❌ | ✅ |
| `take-work` | Listen for tasks and finish them | ❌ | ✅ |

A third set, "Edit" (`read`, `comment`, `write`), is for roles. Hyperagentic adds no permission of its own at first: its operations and routes name these, and its role definitions (`model/playbook/roles.ts`) name which Core sets each role starts with. It can add `hyperagentic.<name>` later.

[[hyperagentic:question:q-model-write-permission]]

Admin rights are not permissions. They are in no set and no list: invite, change people's lists, allow extensions and wider role lists, trust a project, enter provider keys, type in a console, and change the other settings of a role, such as its model, cost limit, and shell.

## What the kind of a key can never do

| | Browser key of an admin | Browser key of others | CLI key | Program key | Role | Controller key |
| --- | --- | --- | --- | --- | --- | --- |
| Admin rights | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Accept, answer, or comment as a person | ✅ | ✅ if they may | ❌ | ❌ | ❌ | ❌ |
| Make, change, or end keys and links | ✅ | ✅ their own | ❌ only its own logout | ❌ | ❌ | ❌ |

## Starting values

| Who | Allow list starts as | Who can change the lists |
| --- | --- | --- |
| Admin | everything, without a limit to initiatives, also for somebody who becomes one: this replaces their lists and removes the end of their access. For somebody whom only the SSO extension makes an admin, the lists that it returns count. Their browser key ignores it, and their other keys do not | admins |
| Other people | read and comment | admins |
| Browser key, CLI key | everything | its person, admins |
| Program key | read and comment | its person, admins |
| Role | the sets its Playbook names; for the assistant, Core does | admins |

Block lists start empty. The architect starts with "Edit" and "Decide and send work", because it asks for decision tasks. So does the editor, because it records the option that you select and then sends the task that applies the decision. So does [the assistant](/initiatives/software-atelier/views/decisions#record-the-assistant-starts-with-decide-and-send-work), for which Core names the sets, because it adopts skills and tools and needs its shell for that. All other roles start with "Edit", also a role of an extension that names no sets. A role never decides as a person, whatever its sets say.

## Example

Ann may read, comment, decide, send work, and see what agents print. She blocked sending work for her CLI, and left her script with the list it started with.

| | Ann | Her browser | Her CLI | Her script |
| --- | --- | --- | --- | --- |
| Allow list | the five above | everything | everything | read, comment |
| Block list | empty | empty | send work | empty |
| Comment | ✅ | ✅ | ✅ (as an agent) | ✅ (as an agent) |
| Accept or answer as Ann | ✅ | ✅ | ❌ kind of key | ❌ kind of key |
| Send work | ✅ | ✅ | ❌ blocked | ❌ not allowed |

## Rules that must always hold

Each one has a test, most of them in `test/access.test.ts`, `test/gate.test.ts`, and `test/attacks.test.ts`.

1. A request without a working key of this workspace changes nothing and reads nothing, apart from the public routes.
2. A key never does more than its person, except for the browser key of an admin (rule 3). A permission that an admin blocks for themselves is refused for their CLI and program keys.
3. A permission on a block list is refused, also when a set gains it later. The browser key of an admin ignores lists.
4. A key of kind `cli`, `client`, `controller`, or `agent` never gets admin rights, and nothing it writes counts as said by a person. The one exception is an answer or a message typed in the console of a built-in agent: `serve` saw which admin typed it, and saves it as theirs.
5. An ended key never works again, also after web apps of different versions saved the registry.
6. A workspace always has at least the way back through `serve`: a link that it prints signs in an admin.
7. No key, link code, or signing key is written to `.atelier/`.
