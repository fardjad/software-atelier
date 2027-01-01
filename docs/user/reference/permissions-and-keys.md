# Permissions and keys

What each permission allows, which kinds of keys there are, and what each route and command needs. [Manage keys and people](../how-to/manage-keys-and-people.md) shows how to give and take them away, and [How signing in works](../explanation/signing-in.md) explains why it is built this way.

## Permissions

| Permission   | What it allows                                                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `read`       | Read pages, records, and results                                                                                                    |
| `comment`    | Write comments and replies                                                                                                          |
| `write`      | Change pages, records, and initiatives, and turn skills, MCP tools, and extensions of Pi on or off for a role                       |
| `decide`     | Accept what is proposed, and answer what agents ask                                                                                 |
| `send-work`  | Send comments and other work to agents. Whoever has it also has `see-output`, unless that one is turned off                         |
| `see-output` | Read the consoles of agents and what they print                                                                                     |
| `take-work`  | Listen for tasks, and finish them                                                                                                   |
| `<id>.…`     | One that the Playbook or the extension with this id adds, such as `reviews.publish`. Nobody has it before an admin says who gets it |

## Sets

| Set                      | Name in files and extensions | Permissions                                                    |
| ------------------------ | ---------------------------- | -------------------------------------------------------------- |
| **Read and comment**     | `read-and-comment`           | `read`, `comment`                                              |
| **Edit**                 | `edit`                       | `read`, `comment`, `write`                                     |
| **Decide and send work** | `decide-and-send-work`       | All permissions of Atelier                                     |
| **Everything**           | `everything`                 | All permissions, also those that are added later and confirmed |

A permission that is turned off stays off, whatever the sets bring.

## Admins

An admin can do anything in the workspace from a browser, without regard to lists, initiatives, or what they turned off for themselves. Only an admin can:

- invite, limit, and remove people, and name or remove other admins
- see and change the keys of others, and make a new signing key
- allow extensions, say who gets their permissions, and choose how people sign in
- change the settings and the permissions of roles, and allow what a changed file of a role adds
- allow a controller, trust the skills and MCP servers of the project, and save keys for models
- type in the console of an agent, and raise the daily limit for costs

The one thing that an admin cannot do is send work to the private agent of somebody else.

## Kinds of keys

| Kind         | Used by                                        | May at first                   | Never                                                                                 |
| ------------ | ---------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------- |
| `user`       | A browser                                      | Everything that its person may | More than its person                                                                  |
| `cli`        | The command line, and all agents that use it   | Everything that its person may | Admin rights, making keys, allowing anything, or words that count as said by a person |
| `client`     | Another program, such as a script              | Read and comment               | The same as `cli`                                                                     |
| `controller` | `atelier controller`, allowed only by an admin | Only run the built-in agents   | Read or change anything by itself                                                     |

A built-in agent has no key. The controller gets a token for its role, which works in one initiative, ends after 15 minutes, and has [the permissions of the role](built-in-agents.md#what-a-role-may-do).

Each key works in one workspace. It stops working when one of these happens:

- its end is reached. Without another choice, that is one year after it was made
- nobody used it for 30 days
- its person signed out with it, or it was ended
- the access of its person ended, or for a controller key, its person is no admin any more
- there is a new signing key

An ended key never works again.

## Links and codes

| What                                        | Works for  | Made by                                        |
| ------------------------------------------- | ---------- | ---------------------------------------------- |
| The link of `atelier serve`                 | 10 minutes | `serve`, for the admin                         |
| A link for another browser, or **New link** | 10 minutes | Its person, or an admin                        |
| An invitation                               | 24 hours   | An admin                                       |
| The code of `auth request` or `controller`  | 10 minutes | The command, and a person types it at `/allow` |

Each one works once.

## Variables

| Variable                 | Read by      | What it has                                                                                                                                |
| ------------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `ATELIER_KEY`            | Commands     | The key. It wins over every saved one                                                                                                      |
| `ATELIER_ADDRESS`        | Commands     | The address of the server. Without it, that is the one of the workspace on this machine                                                    |
| `ATELIER_PUBLIC_KEY`     | Commands     | The public half of the signing key, which the server has to prove. `ATELIER_KEY` needs it, unless the server of your own user made the key |
| `ATELIER_TASK`           | Commands     | The task that the agent works on. See [Say what you work on](cli.md#say-what-you-work-on)                                                  |
| `ATELIER_WORKSPACE`      | All          | The folder of the workspace, if there is no `--workspace`                                                                                  |
| `ATELIER_SIGNING_KEY`    | `serve`      | The signing key, as 32 random bytes in Base64. Only counts on a machine without a password store                                           |
| `ATELIER_CONTROLLER_KEY` | `controller` | The key of the controller. Only counts on a machine without a password store                                                               |
| `ATELIER_MODEL_KEY`      | `controller` | The key for models. Only counts on a machine without a password store                                                                      |

No variable turns the login off or moves the folder below.

## Files

| Where                                | What it has                                                                                                                    |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| The password store of your system    | The signing key, the keys of your command line and controllers, and keys for models, all under `software-atelier`              |
| `~/.config/atelier/access.json`      | For all workspaces: people, what they may do, which keys and links exist, and what was allowed. It contains no key and no code |
| `~/.config/atelier/access-log.jsonl` | Each change to people, keys, extensions, and trust                                                                             |
| `~/.config/atelier/logins.json`      | Which folder uses which key. Without a password store, also the keys                                                           |
| `.atelier/.local/workspace-id`       | A random id, so that another project in the same folder is another workspace                                                   |
| `.atelier/.local/activity.jsonl`     | Each change of the content with its person and key                                                                             |

On Windows, the folder is `AppData\Roaming\atelier`. Only your user can read these files. No key, no code, and no signing key is saved in `.atelier/`.

## What each command needs

`serve`, `controller`, `recovery`, and the `auth` commands are not here, because they do not use a permission. `operation run` needs what the operation says. A `record` command, `template list`, and `phase list` belong to [the command of a Playbook or an extension](cli.md#commands-of-playbooks-and-extensions).

```text
init                 write
listen               take-work
finish               take-work
outline              read
search               read
validate             read
drift                read
reconcile            write
export               read
initiative list      read
initiative get       read
initiative create    write
initiative open      read
initiative update    write
page list            read
page get             read
page upsert          write
page patch           write
page delete          write
page archive         write
page unarchive       write
iteration unarchive  write
page scaffold        write
artifact get         read
iteration list       read
signal finish        take-work
signal renew         take-work
signal release       take-work
result list          take-work
result get           take-work
role list            read
role tools           read
role set-tools       write
agent list           read
playbook list        read
operation list       read
operation describe   read
record list          read
record get           read
record upsert        write
record delete        write
template list        read
phase list           read
```

## What each route needs

For programs with a key of their own. They send it in the header `Authorization: Bearer <key>`. Apart from a permission, a route can need:

- `public`: nothing. `/api/key` only works with a key, but takes each kind
- `person`: the key of a browser
- `admin`: the key of the browser of an admin

A route about an initiative also needs a key that reaches this initiative. What a route saves is checked again, as [for extensions](../how-to/extend-atelier.md#say-what-a-route-needs). The list has the routes of Core and of the embedded Playbook. They can change in every version.

```text
GET /api/access                                                                            person
POST /api/access-requests                                                                  public
POST /api/access-requests/allow                                                            person
POST /api/access-requests/collect                                                          public
POST /api/access-requests/look                                                             person
POST /api/access/end-keys                                                                  person
POST /api/access/keys                                                                      person
DELETE /api/access/keys/:id                                                                person
PATCH /api/access/keys/:id                                                                 person
GET /api/access/keys/:id/activity                                                          person
POST /api/access/links                                                                     person
DELETE /api/access/links/:id                                                               person
GET /api/access/new-permissions                                                            admin
POST /api/access/new-permissions                                                           admin
POST /api/access/people                                                                    admin
DELETE /api/access/people/:id                                                              admin
PATCH /api/access/people/:id                                                               person
DELETE /api/access/people/:id/admin                                                        admin
PUT /api/access/people/:id/admin                                                           admin
PUT /api/access/people/:id/block                                                           admin
POST /api/access/signing-key                                                               admin
PUT /api/access/sso                                                                        admin
GET /api/docs                                                                              read
GET /api/extensions                                                                        read
POST /api/extensions/:name/allow                                                           admin
GET /api/initiatives                                                                       read
POST /api/initiatives                                                                      write
DELETE /api/initiatives/:initiative                                                        write
GET /api/initiatives/:initiative                                                           read
PATCH /api/initiatives/:initiative                                                         write
POST /api/initiatives/:initiative/archive                                                  write
POST /api/initiatives/:initiative/comments                                                 comment
DELETE /api/initiatives/:initiative/comments/:id                                           comment
PATCH /api/initiatives/:initiative/comments/:id                                            comment
POST /api/initiatives/:initiative/comments/:id/reply                                       comment
POST /api/initiatives/:initiative/comments/:id/send-again                                  send-work
POST /api/initiatives/:initiative/comments/send                                            send-work
POST /api/initiatives/:initiative/delete-pages                                             write
POST /api/initiatives/:initiative/delete-pages/preview                                     write
DELETE /api/initiatives/:initiative/external-agents/:id                                    person
PATCH /api/initiatives/:initiative/external-agents/:id                                     person
DELETE /api/initiatives/:initiative/inbox                                                  write
DELETE /api/initiatives/:initiative/inbox/:id                                              write
POST /api/initiatives/:initiative/inbox/read                                               read
POST /api/initiatives/:initiative/open                                                     read
GET /api/initiatives/:initiative/outline                                                   read
POST /api/initiatives/:initiative/pages                                                    write
PATCH /api/initiatives/:initiative/pages/:slug/move                                        write
POST /api/initiatives/:initiative/playbooks/hyperagentic/chains/:problem/close-gap         send-work
POST /api/initiatives/:initiative/playbooks/hyperagentic/decisions/:id/accept              decide
POST /api/initiatives/:initiative/playbooks/hyperagentic/decisions/:id/confirm             decide
POST /api/initiatives/:initiative/playbooks/hyperagentic/decisions/:id/correct             send-work
POST /api/initiatives/:initiative/playbooks/hyperagentic/grillings                         send-work
POST /api/initiatives/:initiative/playbooks/hyperagentic/grillings/:page/stop              write
GET /api/initiatives/:initiative/playbooks/hyperagentic/operations                         read
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/:name                  read
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/continue-grilling      send-work
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/describe-tests         write
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/import-tests           write
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/incorporate-decision   write
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/list-chains            read
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/record-result          write
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/request-decision-task  send-work
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/request-tests-task     send-work
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/save-grilling-round    write
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/show-tests             read
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/start-grilling         send-work
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/stop-grilling          write
POST /api/initiatives/:initiative/playbooks/hyperagentic/operations/update-impact          send-work
GET /api/initiatives/:initiative/playbooks/hyperagentic/phases                             read
POST /api/initiatives/:initiative/playbooks/hyperagentic/plan/archive-done                 write
DELETE /api/initiatives/:initiative/playbooks/hyperagentic/plan/archived                   write
POST /api/initiatives/:initiative/playbooks/hyperagentic/plan/execute                      send-work
POST /api/initiatives/:initiative/playbooks/hyperagentic/plan/steps/:id/send-back          send-work
PATCH /api/initiatives/:initiative/playbooks/hyperagentic/plan/steps/:stepId               write
POST /api/initiatives/:initiative/playbooks/hyperagentic/questions/:id/answer              decide
GET /api/initiatives/:initiative/playbooks/hyperagentic/records/:collection                read
POST /api/initiatives/:initiative/playbooks/hyperagentic/records/:collection               write
DELETE /api/initiatives/:initiative/playbooks/hyperagentic/records/:collection/:id         write
GET /api/initiatives/:initiative/playbooks/hyperagentic/records/:collection/:id            read
PUT /api/initiatives/:initiative/playbooks/hyperagentic/records/:collection/:id            write
GET /api/initiatives/:initiative/playbooks/hyperagentic/templates                          read
GET /api/initiatives/:initiative/playbooks/hyperagentic/tests/code                         read
POST /api/initiatives/:initiative/reconcile                                                write
POST /api/initiatives/:initiative/roles/:id/allow                                          admin
PUT /api/initiatives/:initiative/roles/:id/permissions                                     admin
PUT /api/initiatives/:initiative/roles/:id/settings                                        admin
PUT /api/initiatives/:initiative/roles/:id/tools                                           write
GET /api/initiatives/:initiative/saved-keys                                                controller
POST /api/initiatives/:initiative/saved-keys                                               controller
GET /api/initiatives/:initiative/search                                                    read
POST /api/initiatives/:initiative/signals                                                  send-work
POST /api/initiatives/:initiative/signals/:id/agent                                        send-work
POST /api/initiatives/:initiative/signals/:id/cancel                                       send-work
POST /api/initiatives/:initiative/signals/:id/release                                      send-work
POST /api/initiatives/:initiative/signals/:id/send-again                                   send-work
POST /api/initiatives/:initiative/signals/:id/send-waiting                                 send-work
POST /api/initiatives/:initiative/unarchive                                                write
POST /api/initiatives/:initiative/unarchive/preview                                        write
GET /api/initiatives/:initiative/validation                                                read
DELETE /api/key                                                                            public
GET /api/key                                                                               public
GET /api/me                                                                                person
GET /api/saved-keys                                                                        controller
POST /api/saved-keys                                                                       controller
POST /api/sign-in                                                                          public
POST /api/sign-in/preview                                                                  public
GET /api/sso                                                                               public
GET /api/sso/callback                                                                      public
POST /api/sso/callback                                                                     public
GET /api/sso/start                                                                         public
GET /robots.txt                                                                            public
```
