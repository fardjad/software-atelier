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
updatedAt: 2027-01-01T01:08:54.854Z
---

Part of [keys, people, and permissions](page:sign-in-model). The behavior and your choices are in [How you and the CLI sign in](page:solution-sign-in).

## Schema

The registry is one per user of a machine. It is not in the workspace.

```ts
interface Registry {
  signingKey?: { from: "store" | "variable"; publicKey: string };       // the current one. If serve finds another, it stops until the flag accepts it
  self?: ActorId;                              // you: the first printed link ever used
  people: Record<ActorId, Person>;
  keys: Record<KeyId, Key>;
  links: Record<CodeHash, SignInLink>;
  requests: Record<CodeHash, AccessRequest>;
  workspaces: Record<WorkspaceKey, {           // the resolved folder path and the random id in .atelier/.local/. Another id is another entry, and the old one stays
    trust?: { trusted: boolean; by?: ActorId }; // whether an admin trusts the project; no answer means ask
    admins: ActorId[];
    sso?: { extension: string; people: Record<ActorId, { claims?: unknown }> };  // chosen under Keys and people. Claims are kept for each workspace
    rights: Record<ActorId, Rights>;            // also of admins, whose browser key ignores them
    allowed: AllowedRoleState;                  // see Role permissions
    extensions: Record<string, { digest: string; allowedBy?: ActorId }>;  // what is allowed
    confirmed: Addition[];                      // what extensions add and an admin confirmed. The rest waits
  }>;
}
interface Person { id: ActorId; name: string; identities?: { provider: string; issuer: string; externalId: string }[] }  // names are unique; SSO never matches by name
interface Lists  { allow: "everything" | Grant[]; block: PermissionName[] }
type Grant = { set: SetName } | { permission: PermissionName };
type InitiativeId = string;                     // here: the local name, as in .atelier/.local/initiatives/. Only its time of creation counts (`findLocalName`), the id can change
interface Rights { lists: Lists; initiatives?: InitiativeId[]; endsAt?: Time }
interface Limits { lists: Lists; initiatives?: InitiativeId[] }
type Maker = KeyId | "serve" | "sso";           // "sso": the one-time link after a sign-in with the SSO extension
interface Key {
  id: KeyId; name: string; person: ActorId;     // for a controller key, who made it
  kind: "user" | "cli" | "client" | "controller";
  workspace: WorkspaceKey; signingKey: string;
  limits?: Limits;                              // none for a controller key
  madeBy: Maker;
  createdAt: Time; expiresAt: Time; lastUsedAt?: Time;
  endedAt?: Time; endedBy?: "person" | "admin" | "logout" | "replaced" | "signing-key";
  addresses?: string[];                          // browser keys only
}
interface SignInLink {
  codeHash: CodeHash; workspace: WorkspaceKey; for: ActorId | NewPerson;
  rights?: Rights;                               // what a new person may do here
  limits: Limits;                                // of the browser key
  keyExpiresAt?: Time;                           // only if somebody chose it
  needsAdmin?: boolean;                          // counts only while its maker is an admin
  madeBy: Maker; expiresAt: Time;
}
interface NewPerson { name: string }
interface AccessRequest {                        // auth request, or the controller
  kind: "cli" | "controller"; codeHash: CodeHash; workspace: WorkspaceKey;
  pollHash: string;                              // only the command that asked can fetch the key
  expiresAt: Time;
  allowed?: { by: KeyId; name: string; limits?: Limits; keyExpiresAt: Time };  // the browser key that allowed it, and what it left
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

A link lasts 10 minutes for yourself and one day for an invitation. A key ends after one year unless you choose another date. A role token ends with the controller key. A browser key that lasts less than a year makes no key or link that lasts longer than it does.

An ended key remembers how it ended, because a task it sent waits after `person`, `admin`, or `signing-key`, and not after `logout` or `replaced` (see [senders](page:sign-in-model-sender)). It is never removed from the registry, because work that follows a finished task takes its sender, and one web app does not see the tasks of the others.

Somebody has at most one open invitation: a new one replaces it. When a person is removed, their links go too. At most 100 access requests wait, and the oldest one makes room for another, so nobody can keep others out by asking often.

## Invariants

1. A link code is stored only as a hash and is swapped at most once, also when two browsers try at the same moment.
2. A key that a non-admin's browser key makes starts with that browser key's limits copied, its lists and its initiatives, also through an access request, and ends no later than the person's access.
3. A new key for a CLI login ends the key that it replaces, unless it is the same key.
4. A key is accepted only by the web app of its workspace, and only while its signing key is the current one. When an admin makes or accepts another signing key, `serve` saves `endedAt` on the keys of the old one, with `signing-key` as the reason, also on those that ran out, were logged out, or were replaced before.
5. Removing an admin gives them `read` and `comment` unless the admin who removes them chooses more, and ends their unused links and controller keys. For somebody whom only the SSO plugin made an admin, nobody removes anything, so `serve` checks at each use of a controller key, or of a link that only an admin can make, whether its maker is an admin now.
6. An access request gives a CLI key, or for an admin a controller key, only after a person types its code in a browser. The Allow screen names which. The key is that person's, is fetched once, and only by the command that asked. If the browser key that allowed the request ends before that, the request ends too, as an unused link does.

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

The signing key and the CLI logins go through a second small port over the password store (`adapters/secret-store.ts` exists). The environment variable is the fallback of the signing key, and for the CLI it wins over a saved login. The registry saves whether the signing key came from the store or from the variable. If that changes in either direction, `serve` stops until you accept it with the flag for a new signing key in a terminal. For a login of the CLI, the fallback without a password store is a file with mode `0600` in the configuration folder.
