---
slug: sign-in-model-person-key
type: domain-entity
phase: model
order: 42
parentSlug: sign-in-model
dependsOn:
  - solution-sign-in
  - sign-in-model
title: Person, key, and sign-in link
summary: What the key registry holds, how a key and a link live and end, and the
  storage port.
updatedAt: 2026-12-31T10:02:11.926Z
---

Part of [keys, people, and permissions](page:sign-in-model). The behavior and your choices are in [How you and the CLI sign in](page:solution-sign-in).

## Schema

The registry is one per user of a machine. It is not in the workspace.

```ts
interface Registry {
  self?: ActorId;                              // you: the first printed link ever used
  people: Record<ActorId, Person>;
  keys: Record<KeyId, Key>;
  links: Record<CodeHash, SignInLink>;
  requests: Record<CodeHash, AccessRequest>;
  workspaces: Record<WorkspacePath, {          // resolved folder path
    admins: ActorId[];
    ssoPlugin?: string;                        // chosen under Keys and people
    printedLinkPerson?: ActorId;                // whom a link of serve signs in: the first one who used one
    rights: Record<ActorId, Rights>;            // people who are not admins
    allowed: AllowedRoleState;                  // see Role permissions
    extensions: Record<string, { digest: string; allowedBy?: ActorId }>;  // what is allowed
    waiting: WaitingPermission[];               // new permissions that need a second confirmation
  }>;
}
interface Person { id: ActorId; name: string; identities?: { provider: string; externalId: string; claims?: unknown }[] }  // names are unique; SSO never matches by name
interface Lists  { allow: "everything" | Grant[]; block: PermissionName[] }
type Grant = { set: SetName } | { permission: PermissionName };
interface Rights { lists: Lists; initiatives?: InitiativeId[]; endsAt?: Time }
interface Key {
  id: KeyId; person?: ActorId;                  // a controller key has a person who made it
  kind: "user" | "cli" | "client" | "controller";
  workspace: WorkspacePath; signingKey: Fingerprint;
  lists?: Lists; initiatives?: InitiativeId[];  // none for a controller key
  madeBy: KeyId | "serve";
  createdAt: Time; expiresAt: Time; lastUsedAt?: Time;
  endedAt?: Time; endedBy?: "person" | "admin" | "logout" | "replaced";
  addresses?: string[];                          // browser keys only
}
interface SignInLink {
  codeHash: CodeHash; workspace: WorkspacePath; for: ActorId | NewPerson;
  lists: Lists; initiatives?: InitiativeId[];
  endsAt?: Time;                                 // access of a new person
  keyExpiresAt: Time;
  madeBy: KeyId | "serve"; expiresAt: Time;
}
interface NewPerson { name: string }
interface AccessRequest {                        // auth request, or the controller
  kind: "cli" | "controller"; codeHash: CodeHash; workspace: WorkspacePath;
  pollHash: string;                              // only the command that asked can fetch the key
  expiresAt: Time;
  allowed?: { by: KeyId; lists: Lists };         // the browser key that allowed it, and what it left
}
```

`name` and `kind` are also in the token. Everything that decides what a key may do is read from here.

## Life of a key

```mermaid
stateDiagram-v2
  state "Sign-in link" as L
  state "Working key" as W
  state "Ended" as E
  [*] --> L: for a browser
  [*] --> W: for a CLI, program, or controller
  L --> W: used once
  L --> E: too old, or the key that made it ends
  W --> E: 30 days without use
  W --> E: reaches its end date
  W --> E: ended by its person, an admin, logout, or a new login
  W --> E: the access of its person ends
  W --> E: new signing key
  E --> [*]
```

A link lasts 10 minutes for yourself and one day for an invitation. A key ends after one year unless you choose another date. A role token ends with the controller key.

An ended key remembers how it ended, because a task it sent waits after `person` or `admin`, and not after `logout` or `replaced` (see [senders](page:sign-in-model-sender)). It is never removed from the registry, because work that follows a finished task takes its sender, and one web app does not see the tasks of the others.

## Invariants

1. A link code is stored only as a hash and is swapped at most once, also when two browsers try at the same moment.
2. A key that a non-admin's browser key makes starts with that browser key's limits copied into its lists, and ends no later than the person's access.
3. A new key for a CLI login ends the key that it replaces.
4. A key is accepted only by the web app of its workspace, and only while its signing key is the current one.
5. Removing an admin gives them `read` and `comment` unless the admin who removes them chooses more, and ends their unused links and controller keys.
6. An access request gives a CLI key, or for an admin a controller key, only after a person types its code in a browser. The Allow screen names which. The key is that person's, is fetched once, and only by the command that asked.

## Storage port

The application reaches the registry only through this port, and one file adapter implements it.

```ts
interface KeyRegistry {
  read(): Promise<Registry>;
  change<T>(apply: (current: Registry) => [Registry, T]): Promise<T>;
  watch(onChange: () => void): () => void;
}
```

`change` takes a file lock, reads the file again, applies the change, and replaces the file in one step. So two web apps can't both swap one code, and a write can't bring back a revoked key. `watch` lets each web app close connections that another one revoked. A version keeps fields it does not know. `lastUsedAt` is written at most once an hour for each key.

The signing key and the CLI logins go through a second small port over the password store (`adapters/secret-store.ts` exists), with the environment variable as fallback. For a login of the CLI, the fallback without a password store is a file with mode `0600` in the configuration folder.
