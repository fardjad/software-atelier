---
slug: sign-in-model-role-lists
type: domain-entity
phase: model
order: 43
parentSlug: sign-in-model
dependsOn:
  - solution-sign-in
  - sign-in-model
title: Role permissions and the shell
summary: Which lists of a role count, what waits to be allowed, and when the
  shell is blocked.
updatedAt: 2026-12-31T03:35:31.898Z
---

Part of [keys, people, and permissions](page:sign-in-model). It covers what a built-in agent may do. Your choices are in [How you and the CLI sign in](page:solution-sign-in).

## Where the lists are

```ts
// .atelier/initiatives/<id>/roles/<role>.json, shared through Git
interface RoleSettings { /* today's fields */ allow?: "everything" | Grant[]; block?: PermissionName[] }

// in the key registry, for each workspace, initiative, and role
interface AllowedRole { lists: Lists; mcpTools: string[]; piExtensions: string[] }
```

A role without lists in its file uses the sets that its Playbook names.

## Which lists count

```text
counts.allow = permissions(file.allow) ∩ permissions(allowed.lists.allow)
counts.block = file.block ∪ allowed.lists.block
// before anything is allowed, `allowed` is the Playbook's own sets
``` 

Whenever `serve` reads a role file, it writes new blocks and dropped allow entries into what was allowed, so that they still count after they disappear from the file.

| What changes in the file | Effect |
| --- | --- |
| A block is added, or an allow entry dropped | Counts at once |
| A permission is added | Waits until an admin allows it in the browser |
| A change saved in the web app | Allowed at once, only for what was changed |
| A block disappears from the file | Still counts until allowed |
| An MCP tool or Pi extension is turned on again | Waits, like a wider list |
| The shell is turned on | Counts at once, because every call is compared |

## Shell check

```text
shellAllowed(role, initiative):
  for each working CLI key of an admin for this workspace:
    if permissions(key) is not a subset of permissions(role): refuse, naming key and difference
  allow
```

The controller asks `serve` before each shell call, also one from a script of the agent. A refusal goes to the agent as the tool result and shows on the role in the web app. Only permissions are compared, not initiatives.

This catches settings that give more than you meant. It does not stop an agent that goes after more.

## File tools

The `read`, `edit`, and `write` tools already refuse `.env` paths in `controller/instance/secrets.ts`. The same guard refuses reads and writes of the user's configuration folder, where a CLI login can be a file, and of the file that forwards to a sign-in link. It refuses writes into `.atelier/`, apart from `.atelier/extensions/`.

## Invariants

1. A role has no parent: only its own lists bound it, never those of whoever runs the controller.
2. Nothing a `git pull` or a sandboxed agent writes into a role file widens what the role may do before an admin allows it.
3. The agent process never receives a token or a key.
4. A rename of a permission in an update is applied to the file and to what was allowed, so it asks for nothing.
