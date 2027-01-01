---
slug: sign-in-code-layout
type: architecture-boundaries
phase: model
order: 45
dependsOn:
  - solution-sign-in
  - sign-in-gets-a-code-area-of-its-own-called-access
title: "Sign-in: code layout"
summary: Where the code goes, what each route needs, what is missing today, the
  upgrade, and the boundary checks.
updatedAt: 2027-01-01T01:09:02.678Z
---

This page says where [sign-in](page:solution-sign-in) goes in the code, so that the plan can follow it. It builds on [keys, people, and permissions](page:sign-in-model) and [parts and flows](page:sign-in-architecture). All of it is built. Where a sentence says "today", it describes the code before the login.

## A new area, Access

[[hyperagentic:question:q-model-access-area]]

[Sign-in gets a code area of its own, called Access](/initiatives/software-atelier/views/decisions#record-sign-in-gets-a-code-area-of-its-own-called-access). The layout is:

```mermaid
flowchart LR
  WS["web-server<br/>one gate"] --> APP["application/access<br/>sign-in, keys, people,<br/>authorize"]
  APP --> M["model/access<br/>ActorRef, lists,<br/>permission rule"]
  APP --> PORTS["ports: KeyRegistry,<br/>SigningKey, AuthProvider"]
  AD["adapters<br/>registry file, secret store,<br/>JWT"] -.implements.-> PORTS
  W["model/workspace<br/>model/signals<br/>model/agents"] --> M
```

| Folder | Gets |
| --- | --- |
| `model/access/` | `ActorRef`, kinds, `Lists`, `may` and `covers`, link and key rules. Pure, so the rules are tested without files |
| `application/access/` | One folder for each use case: `sign-in`, `manage-keys`, `manage-people`, `authorize`, `request-access`, `prove-web-app`, `change-signing-key`, `check-actors`, `speak-for-roles`, `read-activity`, `trust-project`, `approve-extensions`, `confirm-additions`, `ask-sso`, and `use-sso` |
| `adapters/access/` | File registry, password store, JWT, the default `AuthProvider` |
| `web-server/` | The gate, and the routes for sign-in and keys |
| `web-ui/access/` | Sign-in screen, Keys and people, permission dialog |
| `commands/` | `auth login`, `auth request`, `auth request-from`, `auth whoami`, `auth logout`; each command sends its key |
| `controller/` | Proof check, role tokens, shell check, file tool guard |

The existing `application/agents/manage-keys` handles the names of saved model keys, not access keys. So it is now called `manage-model-keys`.

## One gate, declared needs

The web app checks each request in one place, before any route runs. A route, operation, command, WebSocket action, and controller call says what it needs, and Core also checks inside the `Atelier` interface that routes of Playbooks and extensions use.

```ts
interface Operation { /* today's fields */ permission?: PermissionName }   // none means send-work
type Need = PermissionName | "admin" | "person" | "controller" | "public";
registerRoutes(ctx)   // ctx.router.post(path, needs("write"), handler); none means send-work, GET means read
interface AccessBundle {                                   // part of PlaybookBundle and of an extension's server module
  permissions?: { name: string; description: string; replaces?: string[] }[];  // replaces: old names after a rename or split
  sets?: { name: string; title: string; permissions: string[] }[];
}
interface Role { /* today's fields */ sets?: SetName[] }   // what the role starts with
interface AuthProvider {                                   // SSO plugin, `auth?:` of an extension's server module
  issuer: string;                                           // the address of the provider. The same externalId of another one is somebody else
  startSignIn(callbackUrl): Promise<Response>;              // redirects to the identity provider
  finishSignIn(request): Promise<Identity | undefined>;     // undefined refuses
  // `initiatives` has the ids that people see; Core turns them into local names at each request
  rightsOf(externalId, claims): Promise<(Rights & { admin: boolean; keysEndAt?: Time }) | undefined>;
}
interface Identity { externalId: string; name: string; claims?: unknown }  // Core stores claims for each workspace
```

**Permissions of a Playbook or extension.** The names in `AccessBundle` are short, and Core adds the namespace. A set names only permissions of its own source. If an extension extends a Playbook and names a set of that Playbook, its permissions are added to that set. Core checks the names when it loads the code. New ones wait until an admin confirms who gets them. The key registry saves what is confirmed.

**How SSO works.** An extension has `auth` in its server module. Approving the extension lets its code run. An admin then chooses it for the workspace in a separate step, and the registry saves the choice. Core owns two public routes, start and callback, which call it; only the callback skips the `Origin` check, because a provider may send a form to it. After `finishSignIn` returns an identity, Core finds the person by provider, `issuer`, and `externalId`, and makes one if there is none. It never matches by name, and gives a taken name a suffix. With SSO on, a link works only for an admin named in Atelier, apart from the one-time link that the callback makes, which never gives admin. Every key of a non-admin without an identity is refused, of any kind, and their queued work waits. Turning SSO off also forgets what admins blocked for the people who came through it. An admin chooses or clears the plugin under **Keys and people**; choosing one ends every key that non-admins had before, and clearing or changing it ends every key of non-admins who came through it. Here and above, an admin means one named in Atelier, not one whom only the plugin makes admin. Open connections and listeners are also checked again when a key reaches its end, and regularly while SSO is on. A person's Atelier block list is taken away from what `rightsOf` returns. Core has no code of any provider and no dependency for one. Core then redirects the browser to a one-time `#token=` link. The people whom you made admin in Atelier stay admins whatever the plugin says, and can always use a link. For everybody else the plugin decides: `undefined` is refused. `keysEndAt` applies to browser keys too.

Today, `serve` counts any HTTP request as `browser`, and `asCommand` marks commands as `cli` (`content-changes.ts`). Both are replaced by the actor from the key: `browser` means a key of kind `user`, `agent` a role, and `cli` everything else. Record rules that read `origin` keep working, but need two things more: `RecordSaveContext` also says whether the actor may `decide`, and whether the author and last editor of a comment, or the one who gave an answer or typed a console message, that an approval links to may. One that names nobody counts as yours, and one that names somebody whom the registry does not know as one of somebody who may not `decide`. The routes for records need `write`, so only the rules for decisions and questions (`model/decisions/approvals.ts`) can refuse a new, changed, or removed approval, confirmation, replacement, or answer of a person or CLI without `decide`. Deleting follows the same rule: `RecordDeleteContext` also says whether the actor may `decide`, and without it nobody deletes an accepted or replaced decision or an answered question. A proposal and an open question need only `write`. Closing an iteration archives records and is not a deletion in this sense. Roles keep their rule of linking to what a person said, and a comment of somebody who may not decide approves nothing, also when a role links to it. A plugin can map a group of the IdP to admins. It says what a person may do now; one that learns this only at sign-in sets `keysEndAt` for CLI and program keys. A controller key, and a link that only an admin can make, count only while `rightsOf` or Atelier says that their maker is an admin, and not while the plugin does not answer. Core, and not the plugin, keeps admin rights off every key that is not a browser key. The registry saves which plugin a workspace uses, so a plugin that is missing or not yet allowed never falls back to Core's rules.

## What each route needs

`person` means the browser key of a person, `controller` a controller key, and `public` no key. A route of an extension can't declare `public`.

| Permission | Routes and commands |
| --- | --- |
| `read` | All `GET`, except the lists of keys (`person`: your own, an admin: all) and of people (admin), search, outline, `export`, `list-chains`, opening an initiative, marking your own inbox seen |
| `comment` | Post, reply, edit own comment (or any, as an admin); resolve or delete (author, or `decide`) |
| `write` | Pages, records, creating an initiative (not with a key or person limited to some initiatives), initiative settings (not `agentLimitPerDay`) and delete, reconcile, close iteration, plan step result and cleanup, measures, inbox, `apply-change-set`, `incorporate-decision`, `save-grilling-round`, `stop-grilling` |
| `decide`, and `person` | Accept and confirm a decision, answer a question. A CLI may report either, marked as reported, if its lists and its person allow `decide` |
| `send-work` | Send comments and signals, send again, execute and send back a plan, close a gap, correct a decision, `request-decision-task`, start and continue a grilling, choose another agent for a task, release and cancel tasks |
| admin | `PUT /roles/:id/settings`: lists, cost limit, and the other settings of a role, without its skills and tools; `agentLimitPerDay` of an initiative |
| `see-output` | Agent consoles, run history, the output in agent state |
| `take-work` | `listen`, `finish`, `signal`, result commands |
| `write` | `role set-tools`, and the skills, MCP tools, and Pi extensions of a role in the web app, through a route of their own; both count at once |
| admin | Allowing wider role lists, trust, provider keys, type in a console, people, extension approval |
| `person` | Make, change, and end your own keys and links, allow an access request, change your own external agents (an admin can only remove another's) |
| `controller` | Role tokens, claiming for roles, agent output, instance state, `/api/saved-keys`, whether an extension is approved and the project is trusted |
| `public` | Atelier's web files, swapping a link code, making and fetching an access request (also for a controller, which only an admin allows) (several can wait, rate-limited; the answer carries the signing key's public half and the workspace), SSO routes, `GET /api/web-app`, which also gives the signed proof |

Work a route starts also needs `send-work`. So an answer from somebody with `decide` alone is saved, and its task waits. The `Atelier` interface that a route or operation gets is bound to its request, and checks again:

- Saving or deleting a page or record, or changing the initiative, needs `write`, except for what the route or operation declares in `saves`.
- `saves` lists what an action writes as part of its own work. It is a list of collections, and `phases` for the enabled phases of the initiative, and stands next to the need: `saves?` on `Operation`, and a second argument of `needs` on a route. It also covers reconciling what it names. It counts only together with a need that is declared too, never with the default. So no nested call is refused in the middle of an action, which would undo all of it.
- The rules for decisions and questions always apply. Without an actor, as in `createAtelier`, they check what they check today, and not the right to decide.
- What Core saves by itself is not checked against the caller, such as a plan step that becomes ready because its question is answered. So this check is in the interface of the request, and not in `save-record`.
- Work that is sent without `send-work` is saved as waiting, and not refused. A route or operation that declares `send-work` is already refused at the gate. When `answerQuestion` or `acceptDecision` starts an operation such as `request-decision-task`, this counts as work sent inside, not as a new request, and what that operation declares in `saves` counts too. Work that follows other work, such as the next round of a grilling, takes the sender of that work, and not the right of the role that finished it. An operation says so with `sendTask(task, { follows: <origin> })`, such as the grilling. `serve` itself looks for the unfinished task of that origin whose claim the caller holds: a key of the same person, or for a role the claim that the controller names. It takes the sender from that task, and never from `--task`. If there is none, the work is new work of the caller's key, and is saved in any case.
- Saving the result of a claimed task, such as a finished plan step, needs only `take-work`.

| Action | Needs | `saves` |
| --- | --- | --- |
| Answer a question | `decide` | questions, grillings |
| Accept or confirm a decision | `decide` | decisions, questions |
| Start, continue a grilling | `send-work` | grillings, questions |
| Execute or send back a plan | `send-work` | plan, grillings |
| Close a gap | `send-work` | `phases` |

This is the same for Hyperagentic and for every extension. `createAtelier`, the interface for programs that use Atelier as a library, works on the files directly, without a web app or a login, so it checks nothing. Work that it sends has no sender and waits until somebody sends it in the web app. The same goes for code of an allowed extension that runs outside a request, such as a timer.

A program can host the web app through two exports of `src/index.ts`: `startAtelierServer`, and `createAtelierAppWithExtensions`, which now needs the address that the program serves it at. Both have the same login and approval of extensions as `serve`, with no option to leave them out, and return the first sign-in link, or a new one if the program asks for it. The program shows it to its user. The gate is one function that both the Hono app and the `fetch` of `startAtelierServer` use, which today answers commands, `listen`, the export, and WebSockets outside that app.

`createAtelierApp` and `mountContributorRoutes` are no longer exported, because they cannot return a link or look up a key. The upgrade instructions for extensions say so. The approval is checked at the three places that touch the code of an extension: where its server module is imported (`importServerModule`), where its browser code is bundled (in `listClientExtensions`, which `buildClient` and `buildStandaloneExtensions` both use, so that an extension with only `client.tsx` is checked too), and where the controller imports it for a model key (`adapters/key-suppliers.ts`). The last one compares only the files in the folder today. It now asks `serve` whether the full digest, with everything imported except Atelier's own files, is the approved one. It asks again when an approval changes. While `serve` does not answer, as during a restart, the controller gets no new key from the extension, and asks again once it is connected. It does not report the extension as changed. If an extension that it has loaded is approved with another digest, it says that the controller has to restart, because Bun keeps imported packages in memory. `serve` has to restart too, as today. A test fails if any other file in `src/` imports a path that is not fixed, apart from `web-ui/main.tsx`, which loads the bundle that `serve` made from approved code. Files without code, such as `playbook.yaml` and templates, are read without approval. So `loadWorkspaceExtensions`, `listClientExtensions`, and the exported `buildClient` all have it. `buildClient` leaves out extensions that are not approved, and never puts any extension into `client.js`. An export has their browser code in a file of its own, `assets/extensions.js`. In the web app, the browser fetches that bundle and its styles with its key after sign-in, and loads them from memory, because `import` and `<link>` cannot send a key. A module that a program imports and passes itself is code of that program. Temporary configuration folders and signing keys for tests are internal arguments, not part of `ServerOptions`.

 A test lists all of them, also the socket actions and controller calls of `web-server/hub.ts`, and fails if one has no declared need.

| Socket action | Needs |
| --- | --- |
| Start, stop, restart, reload, interrupt an agent | `send-work` |
| Raise a limit, allow more today, model access, MCP sign-in, trust, type in a console | admin |
| Read state | `read`; without `see-output` it has no output, run history, or console content |
| Read consoles | `see-output` |
| Controller calls, such as claim and finish for a role | `controller`; a role needs no `take-work` |

## What was missing before

The design relies on Atelier asking before it runs a new or changed extension. The code has no such check: `workspace-extensions.ts` imports every `.atelier/extensions/*/server.ts`. The plan built it, with the approval saved in the registry and the browser bundle built from the allowed code. That bundle, stylesheet included, is separate from `client.js` and given out only with a key. `serve` keeps builds in memory and serves no browser code from project files such as `.atelier/.local/client-cache/`. Core adds the key to `fetch` calls made by code of Playbooks and extensions.

Also missing then: the server listens on `127.0.0.1` only, not `[::1]`; browser code of extensions is served from a project folder that an agent can write.

## Upgrade

| Data | Change |
| --- | --- |
| Role names of Playbooks and extensions | Get the prefix `<namespace>.` everywhere a role id is saved: role files, `role` of plan steps, also of archived ones, `agent` and `handledBy` of comments, `agent` and `freshAgent` of grillings, `agent`, `chosenAgent`, and `thread` in `signals.json`, `roles` of external agents, and `roleId` in usage and run files. The rename of `scout` in `model/playbook/upgrades.ts` is the pattern. Roles of extensions are renamed by an entry in `CORE_UPGRADES`. Atelier itself, and not the coding agent, moves personal settings and saved model keys |
| All saved tasks | Marked `beforeLogin` by the coding agent, in a `CORE_UPGRADES` entry for `signals.json` |
| `ActorRef` fields | Optional, no upgrade |
| Seen marks and the open initiative | No upgrade. What is saved counts for everybody until a person has their own |

One command lists drift on a copy of the workspace without a web app. It runs the code of a Playbook from an extension only if that code was allowed.

## Checks of the boundaries

- `test/architecture.test.ts`: `model/access` imports nothing else from Atelier; only `adapters/access` touches the registry, and reads or saves the signing key and access keys in the password store. Model keys and MCP logins stay where they are.
- Every route and operation declares a permission or is on the public list. A role can still save an accepted decision that links to what a person said. Tool names of the model keep to `^[A-Za-z0-9_-]{1,64}$`, so `controller/instance/tools.ts` replaces `.` in the name of a role. A key finishes or releases a claim of its own person with `take-work`, and the controller those of its roles. In the browser, somebody with `send-work` can release anybody's claim. Every way of starting `serve`, the controller, and the CLI finds the configuration folder from the account and not from `XDG_CONFIG_HOME` or `HOME`. Without a terminal, all three find the password store from the account too, and `adapters/secret-store.ts` tells a store that is missing from one that does not open.
- No file under `.atelier/` contains a key or a link code after a full sign-in run.
- The rules on [the model page](page:sign-in-model) have one test each.
