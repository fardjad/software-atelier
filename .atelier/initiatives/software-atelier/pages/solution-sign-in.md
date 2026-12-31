---
slug: solution-sign-in
type: note
phase: discuss
order: 40
dependsOn:
  - problem-web-app-does-not-know-who-asks
  - atelier-uses-bearer-tokens-and-pluggable-authorization
  - a-sign-in-link-works-once
  - serve-prints-a-link-where-you-are-not-signed-in
  - you-issue-keys-only-in-the-browser
  - each-person-makes-keys-for-their-own-devices
  - a-flag-allows-extensions-for-one-export
  - controller-uses-per-role-scoped-tokens
  - models-record-actor-identity
  - several-people-can-use-one-web-app
  - the-cli-keeps-one-access-for-each-web-app
  - a-proxy-encrypts-connections-and-atelier-does-not
  - browsers-and-the-cli-can-connect-from-other-machines
  - the-cli-and-the-listener-are-clients-of-the-server
  - agents-use-the-cli-and-listen-for-signals
  - agents-let-atelier-through-their-sandbox
  - keys-stay-in-the-password-store-of-the-system
  - one-controller-runs-the-agents-of-an-initiative
  - only-changed-data-needs-an-upgrade
  - you-select-the-permissions-of-every-client
  - you-choose-a-permission-set-for-core-and-one-for-the-playbook
  - atelier-asks-before-it-runs-a-new-or-changed-extension
  - you-allow-each-extension-that-supplies-a-key
  - seeing-what-agents-do-is-a-separate-permission
  - a-command-without-the-web-app-stops-and-says-how-to-start-it
  - the-open-initiative-is-remembered-locally
  - built-in-agents-load-only-from-the-directory
  - atelier-edits-agents-md-as-the-file-itself
  - admin-is-the-one-role-above-everybody-else
  - roles-have-permissions-too
  - each-playbook-and-extension-without-one-has-its-own-sets
  - a-role-starts-with-the-sets-its-playbook-names
  - you-see-who-gets-a-new-permission-when-you-allow-an-extension
  - editing-what-agents-read-waits-for-the-login
  - a-new-cli-key-starts-with-all-that-you-may-do
  - a-key-holds-no-permissions
  - every-key-person-and-role-has-an-allow-list-and-a-block-list
  - names-from-outside-core-start-with-their-namespace
  - an-update-of-atelier-gives-its-new-permissions-at-once
  - a-wider-list-of-a-role-waits-for-you
  - waiting-work-waits-for-somebody-who-may-send-it
  - a-shell-is-blocked-while-your-cli-may-do-more-than-its-role
  - a-shell-that-is-turned-on-counts-at-once
  - a-new-key-ends-after-one-year
  - a-key-works-in-one-workspace-only
  - only-the-author-or-a-decider-resolves-or-deletes-a-comment
  - your-cli-resolves-and-deletes-comments-as-you
  - an-upgrade-lists-drift-without-a-web-app
  - an-agent-may-start-the-web-app-and-signing-in-needs-no-terminal
  - only-its-owner-sends-work-to-a-private-agent
  - without-a-password-store-the-cli-keeps-its-login-in-a-file
  - the-controller-asks-for-its-key-with-a-code-that-an-admin-allows
  - extensions-can-add-sso-from-the-start
  - with-sso-on-only-admins-still-get-in-by-a-link
  - core-holds-no-code-of-any-sso-provider
  - turning-sso-off-ends-the-keys-of-people-who-came-through-it
  - your-block-list-also-counts-for-sso-people
  - skills-mcp-servers-and-pi-extensions-follow-one-rule
  - agents-have-shell-access-by-default
  - agent-defaults-are-shared-and-personal-settings-are-local
  - the-assistant-starts-with-decide-and-send-work
title: How you and the CLI sign in
summary: Every client sends a bearer key with its identity, and Atelier looks up
  its permissions; browsers get their key from a link that works once. Every
  key, person, and role has an allow list and a block list, a key is bounded by
  its person as a live link, only a browser key speaks in your name, a wider
  list of a role waits for you, a role has no shell while your CLI may do more
  than it, and work waits once its sender may no longer send it.
updatedAt: 2026-12-31T16:46:17.120Z
---

Solves [The web app does not know who sends a request](page:problem-web-app-does-not-know-who-asks).

Every client authenticates with an `Authorization: Bearer <jwt>` token carrying actor identity: browsers, the CLI including `atelier listen`, programs of your own that call the HTTP API, and the controller for built-in agents. This page calls such a token a key. A key holds no permissions or initiative scope: `serve` looks them up for each request. A sign-in link is not a key: a browser swaps it for one. Authorization is pluggable (for SSO, permission mapping, and custom policies), and Core ships a simple default implementation. Nothing of this is built yet. Until it is, the web app stays on `127.0.0.1`, and the warnings in `SECURITY.md` and in the documentation stay as they are.

On this page, you are the person who runs the web app: its files, agents, and model keys are on your machine. You are an [admin](#admins), like anybody whom you name. There is no role above admin.

## In short

A key says who is asking, and permissions say what they may do. `serve` looks the permissions up for every request. A person, a key, and a role each have an allow list and a block list. A key never does more than its person, and a role has no parent. Admins can do anything.

The diagrams and data are in the Model phase:

- [Parts and flows](page:sign-in-architecture): processes, secrets, sign-in, a request, an agent at work
- [Keys, people, and permissions](page:sign-in-model): the permission rule, the kinds of keys, an example, and what must always be true
- [Code layout](page:sign-in-code-layout): where it goes, what each route needs, and what is missing today

## Decisions

- [Atelier uses bearer tokens and pluggable authorization](/initiatives/software-atelier/views/decisions#record-atelier-uses-bearer-tokens-and-pluggable-authorization) (replaces OAuth + separate session flows)
- [A key holds no permissions](/initiatives/software-atelier/views/decisions#record-a-key-holds-no-permissions)
- [A sign-in link works once, for a short time](/initiatives/software-atelier/views/decisions#record-a-sign-in-link-works-once) and [Keys are issued only in the browser](/initiatives/software-atelier/views/decisions#record-you-issue-keys-only-in-the-browser) (together they replace "The owner bootstraps with a token and issues keys")
- [serve prints a link at each address where you are not signed in](/initiatives/software-atelier/views/decisions#record-serve-prints-a-link-where-you-are-not-signed-in), [Each person makes keys for their own devices](/initiatives/software-atelier/views/decisions#record-each-person-makes-keys-for-their-own-devices), and [A flag allows the extensions of a workspace for one export](/initiatives/software-atelier/views/decisions#record-a-flag-allows-extensions-for-one-export)
- [Controller uses per-role scoped tokens](/initiatives/software-atelier/views/decisions#record-controller-uses-per-role-scoped-tokens)
- [Models record actor identity](/initiatives/software-atelier/views/decisions#record-models-record-actor-identity)
- [A new key of a CLI starts with all that you may do](/initiatives/software-atelier/views/decisions#record-a-new-cli-key-starts-with-all-that-you-may-do)
- [Every key, person, and role has an allow list and a block list](/initiatives/software-atelier/views/decisions#record-every-key-person-and-role-has-an-allow-list-and-a-block-list) (replaces "You choose an allow list or a block list, for keys and for people", "A key of your CLI follows what you may do", and "A key for a program of your own has what you selected for it")
- [The CLI keeps one access for each web app](/initiatives/software-atelier/views/decisions#record-the-cli-keeps-one-access-for-each-web-app) (replaces "The CLI has one access for a machine")
- [Only its owner sends work to a private agent](/initiatives/software-atelier/views/decisions#record-only-its-owner-sends-work-to-a-private-agent)
- [An agent may start the web app, and signing in needs no terminal](/initiatives/software-atelier/views/decisions#record-an-agent-may-start-the-web-app-and-signing-in-needs-no-terminal)

- [Names from outside Core start with their namespace](/initiatives/software-atelier/views/decisions#record-names-from-outside-core-start-with-their-namespace)
- [An update of Atelier gives its new permissions at once](/initiatives/software-atelier/views/decisions#record-an-update-of-atelier-gives-its-new-permissions-at-once)
- [A wider list of a role waits for you](/initiatives/software-atelier/views/decisions#record-a-wider-list-of-a-role-waits-for-you)
- [Waiting work waits for somebody who may send it](/initiatives/software-atelier/views/decisions#record-waiting-work-waits-for-somebody-who-may-send-it)
- [A shell is blocked while your CLI may do more than its role](/initiatives/software-atelier/views/decisions#record-a-shell-is-blocked-while-your-cli-may-do-more-than-its-role)
- [A key works in one workspace only](/initiatives/software-atelier/views/decisions#record-a-key-works-in-one-workspace-only)
- [An upgrade lists drift on a copy without a web app](/initiatives/software-atelier/views/decisions#record-an-upgrade-lists-drift-without-a-web-app) Which records depend on which comes partly from the code of the Playbook, so for a Playbook of an extension the command runs that code only if the same code was allowed on this machine, and otherwise says so. Upgrades from a version without a login list drift as today.
- [A CLI resolves and deletes comments as its person may](/initiatives/software-atelier/views/decisions#record-your-cli-resolves-and-deletes-comments-as-you)
- [A comment is resolved or deleted by its author or somebody who may decide](/initiatives/software-atelier/views/decisions#record-only-the-author-or-a-decider-resolves-or-deletes-a-comment)
- [A new key ends after one year unless you choose another date](/initiatives/software-atelier/views/decisions#record-a-new-key-ends-after-one-year)
- [A shell that is turned on in a role file counts at once](/initiatives/software-atelier/views/decisions#record-a-shell-that-is-turned-on-counts-at-once)

These earlier decisions still apply:

- [The CLI and the listener are clients of the server](/initiatives/software-atelier/views/decisions#record-the-cli-and-the-listener-are-clients-of-the-server), so there is one place that checks who asks. Apart from `init` before there is a workspace, and `recovery activate`, the one thing that the CLI still writes there itself is the random id in `.atelier/.local/`, with the `.gitignore` that keeps this folder out of Git, because a copy whose web app is elsewhere has no `serve` that could.
- [Several people can use one web app](/initiatives/software-atelier/views/decisions#record-several-people-can-use-one-web-app) and [Browsers and the CLI can connect from other machines](/initiatives/software-atelier/views/decisions#record-browsers-and-the-cli-can-connect-from-other-machines).
- [A proxy encrypts connections, and Atelier does not](/initiatives/software-atelier/views/decisions#record-a-proxy-encrypts-connections-and-atelier-does-not).
- [Keys stay in the password store of the system](/initiatives/software-atelier/views/decisions#record-keys-stay-in-the-password-store-of-the-system).
- [You select the permissions of every client](/initiatives/software-atelier/views/decisions#record-you-select-the-permissions-of-every-client), [You choose a permission set for Core and one for the Playbook](/initiatives/software-atelier/views/decisions#record-you-choose-a-permission-set-for-core-and-one-for-the-playbook), and [Each Playbook and extension without one has its own sets](/initiatives/software-atelier/views/decisions#record-each-playbook-and-extension-without-one-has-its-own-sets).
- [Admin is the one role above everybody else](/initiatives/software-atelier/views/decisions#record-admin-is-the-one-role-above-everybody-else) (replaces "You can name other people as admins").
- [Roles of built-in agents have permissions too](/initiatives/software-atelier/views/decisions#record-roles-have-permissions-too) and [A role starts with the sets its Playbook names](/initiatives/software-atelier/views/decisions#record-a-role-starts-with-the-sets-its-playbook-names).
- [Atelier asks before it runs a new or changed extension](/initiatives/software-atelier/views/decisions#record-atelier-asks-before-it-runs-a-new-or-changed-extension), [You allow each extension that supplies a key](/initiatives/software-atelier/views/decisions#record-you-allow-each-extension-that-supplies-a-key), and [You see who gets a new permission when you allow an extension](/initiatives/software-atelier/views/decisions#record-you-see-who-gets-a-new-permission-when-you-allow-an-extension).
- [Seeing what agents do is a separate permission](/initiatives/software-atelier/views/decisions#record-seeing-what-agents-do-is-a-separate-permission).
- [Agents have shell access by default](/initiatives/software-atelier/views/decisions#record-agents-have-shell-access-by-default). The setting stays on, and the calls of the shell are [refused while your CLI may do more](#when-the-shell-of-a-role-is-blocked).
- [Only changed data needs an upgrade](/initiatives/software-atelier/views/decisions#record-only-changed-data-needs-an-upgrade).
- [Sandboxed agents let `atelier` through](/initiatives/software-atelier/views/decisions#record-agents-let-atelier-through-their-sandbox) and [Without the web app, a command stops and says how to start it](/initiatives/software-atelier/views/decisions#record-a-command-without-the-web-app-stops-and-says-how-to-start-it).
- [Editing what agents read waits for the login](/initiatives/software-atelier/views/decisions#record-editing-what-agents-read-waits-for-the-login). After that, only signed-in people who may decide can change `AGENTS.md`.

## Signing keys and plugins

The signing key is in the password store of the system, with `ATELIER_SIGNING_KEY` as fallback, and only `serve` reads it. Where there is neither, `serve` does not start. An SSO plugin can replace how a browser signs in and say what a person may do. The registry saves which plugin a workspace uses. If it does not load, Core refuses everybody but the admins whom you named in Atelier, and does not fall back to its own rules.

[Extensions can add SSO from the start](/initiatives/software-atelier/views/decisions#record-extensions-can-add-sso-from-the-start): Atelier builds the plug-in interface, and ships no SSO plugin of its own.

[[hyperagentic:question:q-auth-47-sso-now]]

**What of SSO is in Core.** [Core holds no code of any SSO provider](/initiatives/software-atelier/views/decisions#record-core-holds-no-code-of-any-sso-provider), and no dependency for one. It has only the plug-in point:

- the interface that an extension implements: start the sign-in, finish it, and say what that person may do;
- the start and callback routes, which pass the request to the extension;
- the identity that the extension returns, saved on the person and not interpreted;
- the rules that an extension cannot override: the admins whom you named in Atelier always get in, and no CLI or program key gets admin rights.

With no SSO extension on, nothing changes. With one on, [only admins still get in by a link](/initiatives/software-atelier/views/decisions#record-with-sso-on-only-admins-still-get-in-by-a-link). Turning it on ends every key that people other than those admins had before, so their CLIs stop and their queued work waits. Somebody whom you invited by a link before signs in through SSO as a new person. The web app says this before you turn it on. An admin turns SSO on and off under **Keys and people**.

[[hyperagentic:question:q-auth-48-links-with-sso]]

[Turning SSO off ends the keys](/initiatives/software-atelier/views/decisions#record-turning-sso-off-ends-the-keys-of-people-who-came-through-it) of everybody who came through it, except admins whom you named in Atelier, so you invite those who still belong with a link.

[[hyperagentic:question:q-auth-49-sso-off]]

[Your block list also counts](/initiatives/software-atelier/views/decisions#record-your-block-list-also-counts-for-sso-people) for people who come through SSO: the extension gives, and you can take away.

[[hyperagentic:question:q-auth-50-sso-blocks]]

## Bootstrapping, issuing keys, and signing in

### First sign-in

- At each start, `serve` looks in the key registry for a browser key of yours that still works and that a browser used at the address of its links, for this workspace. If there is none, as on the first start, in a new worktree on another port, or after 30 days without use, it makes a sign-in link (`#token=…`), and prints it in its terminal or, [without a terminal](#without-a-terminal), opens it in your browser. With a recovery flag (e.g. `atelier serve --bootstrap-token`) it makes one anyway, and prints it only in a terminal. No other command prints one. A key of your CLI or controller does not count here: agents keep it in use, while the one of your browser can end unused.
- The address of a link is the public address if there is one, and `http://localhost:<port>` otherwise.
- `serve` cannot see into your browser. If you cleared its data, or use another browser, paste a link that you made in a browser that is signed in, or restart with the recovery flag.
- The browser that signs in with a link that `serve` printed is an admin's, so whoever can use the terminal of `serve` can always get back in. On the first sign-in, you enter a name. A person is one actor in the registry for all workspaces, with rights for each one, so in a new workspace your link signs you in as that same person and asks for no name. Atelier suggests the one from Git. Later links sign you in as the same person.
- **A link works once, for a short time** ([A sign-in link works once, for a short time](/initiatives/software-atelier/views/decisions#record-a-sign-in-link-works-once)), such as 10 minutes for yours and one day for an invitation. It holds a code and not a key. It works only in the web app of the workspace where it was made. The browser swaps the code for a key of its own, stores this key in `localStorage`, and clears the fragment. Pasting the link into the sign-in screen does the same. So each browser is listed and can be ended alone. The page swaps a code only after you click, so that a scanner that opens links cannot use it up, and a browser that is signed in already says that the link replaces its key, and names the open links that end with it.
- The `#` fragment is never sent to the server or proxy logs. It is still in the terminal, and in the logs of whatever keeps its output, but it is worth nothing once it is used or too old.
- If somebody else used a link first, it fails for you. Start `serve` with the recovery flag, sign in, and end all your other keys, also those that no longer work, because they had your rights and may have made more. With an admin's rights they could also have added admins, people, keys, links, extensions, and role permissions, trusted the project, chosen an SSO extension, and saved keys of providers and MCP servers. They were signed in as you, so only the key tells you apart. **Keys and people** therefore shows for each key what was changed with it, also after it ended. Undo there what you did not do. It also lists the decisions that were accepted and the questions that were answered with it, because these stay as they are until you change them. Stop the agents that work on tasks that were sent with it. If they may have run code on your machine, also [make a new signing key](#admins).

[[hyperagentic:question:q-auth-18-printed-link]]

A browser keeps its key for one address. Without `--port`, `serve` takes the first free port from 4173, so the web app of a second workspace or a new worktree can have another address, where your browser has no key, and the key that it keeps for port 4173 does not count there. That is why `serve` looks for a key at each address:

[[hyperagentic:question:q-auth-19-browser-without-key]]

The two earlier ways to sign in, a code from the terminal and an invitation in the browser, are replaced by keys and links:

[[hyperagentic:question:q-auth-1-sign-in]]

[[hyperagentic:question:q-auth-6-invitations]]

### Issuing keys for browsers, CLI, listeners, and other people

- In the **Web UI** (and the API behind it), admins can issue additional keys and sign-in links with:
  - a new actor or one that exists, with its name, and the kind of the key (`user`, `cli`, `controller`, etc.). Names are unique. One actor can have several keys, such as a laptop, a phone, and a CLI, and an admin can end one of them or all of them. Each person sees and ends their own.
  - for a new person, both an allow list and a block list. Their allow list starts with read and comment, or you select sets (Core + each Playbook + each standalone extension, plus individual overrides) to include, and their block list names permissions taken away. For each key you also set both lists. A key of a CLI starts with an allow list of everything that its person may do and a CLI can have, and its block list starts empty; you can take permissions away in its block list in the same dialog. A key of a program of your own starts with an allow list of read and comment, and you select its sets and single permissions or take some away in its block list. The block list wins, also over a set that gains the permission later. Both lists can be changed later without a new key.
  - optional initiative scope (`initiatives: string[]`)
  - expiry, [one year ahead unless you choose another date](/initiatives/software-atelier/views/decisions#record-a-new-key-ends-after-one-year). Every key also ends after 30 days without use
- A person gets a sign-in link, and needs a new one for each further browser. A CLI, a controller, or a program of your own gets a key that you copy, and that works until it ends. Each of these keys comes with the public half of the signing key, so that a program can also check which web app holds the port before it sends its key.
- [Each person makes links and keys for their own devices](/initiatives/software-atelier/views/decisions#record-each-person-makes-keys-for-their-own-devices): for their browsers, their CLI, and programs of their own. For somebody who is not an admin, a new one has at most the rights of the browser key that makes it, and those limits are copied into the new key: the allow and block lists, and the initiatives. It ends no later than the access of the person. When their rights shrink or end, those of the key do too, and a key whose allow list is everything, or names a set that gains a permission, also gains what they gain unless its block list names that permission. A link stops working when the key that made it ends. Only admins make controller keys, because the roles of a controller have permissions of their own, which can be more than those of the person.
- Each person can change later the allow and block lists of their own keys, within their rights, and admins those of the keys of anybody. The key itself stays the same. Unless you are an admin, a change to a key of your own gives at most what the browser key that makes it may do, so that a restricted browser key cannot give back what was taken from it.
- Only the browser key of a person makes keys and links, or changes or ends another key. Otherwise an agent with the key of the CLI could make a second key that stays after `atelier auth logout`, which ends only its own.
- Somebody who steals a browser key can make more. So shutting them out means ending all keys of that person, which also ends their unused links, and each login that they allowed and that was not fetched yet.
- [Keys are issued only in the browser](/initiatives/software-atelier/views/decisions#record-you-issue-keys-only-in-the-browser): no command issues one. The link that `serve` prints is the only thing that comes from a terminal. A server without a display is reached from a browser through the public address or an SSH tunnel. The tunnel needs the same port on both ends, such as `ssh -L 4180:localhost:4180`, because the web app proves its own address with its port. `serve --port` picks one that is free on both. If the port differs, the CLI says so.
- Keys and links are never committed to Git.

[[hyperagentic:question:q-auth-17-terminal-keys]]

[[hyperagentic:question:q-auth-32-key-end-date]]

Your answer about devices:

[[hyperagentic:question:q-auth-20-own-devices]]

An admin can also make a link for a person who exists already. You first limited this, and that answer no longer counts, because an admin can do anything:

[[hyperagentic:question:q-auth-34-links-for-others]]

A key for a program of your own, such as a script, starts with an allow list of read and comment. It may do what its person may still do, what its allow list names, and not what its block list names:

[[hyperagentic:question:q-auth-25-program-keys]]

Every key, person, and role has both an allow list and a block list. It may do what its parent may do, its allow list names, and its block list does not, and a block list wins also over a set that gains the permission later. A browser key and a CLI key start with an allow list of everything, a program key and a person with read and comment, and a role with the sets its Playbook names; block lists start empty. Both lists can be changed later without a new key, a key never has more than its person, and where a key works does not change.

In the next question, you chose one of the two lists for each key and person. You then asked for both on every one, so that answer no longer counts:

[[hyperagentic:question:q-auth-27-allow-or-block]]

### The key of the CLI

- `atelier auth login` takes the address of the web app and what you copied when you made the key: the key and the public half of the signing key. It saves them in the password store, [apart for each web app](/initiatives/software-atelier/views/decisions#record-the-cli-keeps-one-access-for-each-web-app). Where there is none, as often in a container or in CI, [the CLI saves them in a file](/initiatives/software-atelier/views/decisions#record-without-a-password-store-the-cli-keeps-its-login-in-a-file) in your configuration folder that only your user can read. Environment variables win over every saved login. They hold the key, the address of the web app, and, for an address on this machine, the public half. Such a key counts in one workspace too: in another one the command is refused, and says that the key comes from the variable.
- **Which login a command uses.** In a workspace folder with a running web app on this machine, it uses a login that this web app proves and that works for its workspace. That is at most one of your logins, because a key works in one workspace. Each workspace needs its own `atelier auth login`, also a new worktree. A moved or renamed folder counts as new, with its own people and allowances. So does another project that you later put in the same folder: `serve` saves a random id in `.atelier/.local/`, which Git ignores, and a workspace is the same only if both the folder and this id match. The registry keeps an entry for each pair, so a project that comes back to its folder still has its people and keys, and two projects can take turns in the same folder. Keys, links, logins, and the proof of the web app name the pair too. This also counts for whether you trust the project, so Atelier asks again for the other one. If you delete `.atelier/.local/`, for example with `git clean -fdx`, you sign in again with a new link, and invite people again. Your trust in the project, the allowed extensions, and what you allowed for roles are gone too, and so is a block that is no longer in the file of its role. In another folder, it uses the one that you logged in to from there, so run `atelier auth login` in the project, or name it with `--workspace`. A new copy or worktree of a project whose web app is elsewhere needs a login from there. Which folder uses which login is saved in the configuration folder of your user, and not in `.atelier/`. In a project, this names the folder and its random id too, and `atelier auth login` and `auth request` save that id if it is missing. So if you delete the copy and put another project there, no login counts for it, and the CLI says how to log in. A folder without `.atelier/`, such as in a container, counts by its path.
- A login is saved under its web app, which is named by the signing key and the workspace together. The signing key alone does not name one, because there is one for each user of a machine, so all projects of a colleague have the same one. Logging in to a web app again replaces only its login, and ends the key that it replaces if that is a different one, as a logout does, so its tasks do not wait.
- The CLI sends the key to that address. Before it sends a key to an address on this machine, also the one that it logged in to, or that of a new worktree, the web app there has to prove that it holds the signing key and name its own address and workspace, because another program, or the web app of another project of yours, can have taken the port. A key pair lets the CLI check this without the secret. Because the public half comes with the key that you copied, and not from the web app, the CLI can check already before it sends the key for the first time. Today it trusts the address in `.atelier/.local/web-app.json`, a file that a cloned project can bring and a sandboxed agent can write.
- It sends a key over plain HTTP only to `127.0.0.1`, `[::1]`, or `localhost`.
- It only takes a key of kind `cli`. All agents on the machine use these logins, so a browser key there would give each of them your rights.
- `atelier listen` uses the same login. A program of your own that calls the API gets its own key.
- `atelier auth whoami` and `atelier auth logout` are about the login of the folder. `whoami` shows the actor, `keyId`, permissions, initiative scope, and expiry. `logout` ends that key in the web app and deletes it, also for every other folder that used it. Ending it stops your agents in this workspace only. If the web app does not run, it deletes the key and says that you still have to end it in the browser.
- Without a key that works, a command changes nothing and says how to log in, and that an agent uses `auth request`, [which you allow in the browser](#without-a-terminal).

When you make a key for a CLI, its allow list starts as everything: it may do [all that its person may do and a CLI can have](/initiatives/software-atelier/views/decisions#record-a-new-cli-key-starts-with-all-that-you-may-do), and its block list starts empty. You can take permissions away in its block list in the same dialog. For your own, the allow list includes sending work and seeing what agents print. Admin rights, making keys, and accepting or answering in your name are never among them. Both lists can be changed later without a new key.

[[hyperagentic:question:q-auth-22-cli-rights]]

Because the key's parent is its person, as a live link, it follows what you may do: with an allow list of everything it gains what you gain, unless its block list names that permission. Atelier saves both lists on the key, and where a key works does not change. When somebody allows an extension that brings a new permission that your CLI would get, they see your CLI among those who get it, and leaving it out adds the permission to its block list.

Where the next answer says that your other projects work with the same key, it no longer counts, because [a key works in one workspace only](/initiatives/software-atelier/views/decisions#record-a-key-works-in-one-workspace-only).

[[hyperagentic:question:q-auth-23-key-follows]]

A machine can work with web apps of different people, such as your own and that of a colleague. The CLI keeps [one access for each web app](/initiatives/software-atelier/views/decisions#record-the-cli-keeps-one-access-for-each-web-app), so a second login does not stop the agents of your own project:

[[hyperagentic:question:q-auth-24-several-web-apps]]

You answered that a key works in one workspace only, so of the logins that a web app can prove, at most one works for its workspace:

[[hyperagentic:question:q-auth-33-which-login]]

Your agents share these logins. You first chose one login for a machine. Your answer on several web apps, above, changed that to one for each web app:

[[hyperagentic:question:q-auth-3-agents]]

### Without a terminal

[An agent may start the web app, and signing in needs no terminal](/initiatives/software-atelier/views/decisions#record-an-agent-may-start-the-web-app-and-signing-in-needs-no-terminal). You type in the chat and in the browser, and the agent sees no link and no key.

- When `serve` runs in a terminal, it prints the sign-in link as before. Without one, as when an agent starts it, it opens the link in your browser and prints only the address. It opens a file that only your user can read and that forwards to the link, so the link is not in the list of processes, and deletes the file once the link is used or too old. The file is in a folder under your home folder that is not hidden, because some browsers cannot read the others. Where there is no display or it can open no browser, it says so and asks you to run `serve` in a terminal. All of this holds with the recovery flag and after a new signing key too: "in a terminal" means that both input and output are one.
- The agent runs `atelier auth request`, like the [device flow of OAuth](https://www.rfc-editor.org/rfc/rfc8628). The command shows a short code and waits. You type the code into a signed-in browser and click **Allow**, and the CLI saves its key in the password store. The web app never asks by itself, so that a stranger's request does not appear for you to allow. A request lasts 10 minutes, several can wait at once, each with its own code, so nobody can block the others, and it never replaces a working login by itself. If you already have a login for that web app that works, for example from another copy of the project, the command only links this folder to it, without a code. Before that, also a web app elsewhere has to give the signed proof, for the address that you named and with the public half that is saved with the login. Without it, the CLI sends no saved key and asks for a new login with a code. Otherwise a server that repeats what the real one tells everybody would get your key. The **Allow** screen says that the agent will act as you, names the workspace, and lets you take permissions away. Behind an SSH tunnel, where the CLI has neither your configuration folder nor `https`, it uses `auth login`.
- On this machine, `auth request` needs no copied public half: `serve` writes it into the configuration folder of your user, and the command works only with a web app that proves it holds that key. For a web app elsewhere, `https` proves the address that you named.
- Where there is no password store, the CLI [saves its login in a file](/initiatives/software-atelier/views/decisions#record-without-a-password-store-the-cli-keeps-its-login-in-a-file), so `auth request` works there too. A web app there still needs `ATELIER_SIGNING_KEY`. In a container, it also needs the configuration folder of its user on storage that outlives the container. Otherwise a new container knows no people, keys, admins, or allowances, and you start again with a new link. A web app that an agent started gets its environment from the agent. So the signing key comes from the variable only where there is no password store. Without a terminal, `serve`, the CLI, and the controller also find the password store through your account and not through a variable, on Linux at `/run/user/<uid>/bus`, so that an agent cannot make it look missing with `DBUS_SESSION_BUS_ADDRESS`. A store that is there but does not open, for example because it is locked, does not count as missing: the command stops and says so, and saves no key in a file. A CLI whose key is in a variable needs no store, so this does not stop it. Where the bus of your session is elsewhere, as on some Linux systems without systemd, start `serve` in a terminal, and your agents get a login in a file. The CLI looks for a login in the variable, then in the store, and then in the file. `auth login` and `auth logout` replace or end the logins of this web app in both places, and say so if they could not look in the store. [When the signing key moves](#admins) between the store and the variable, `serve` stops until you accept it. Without a terminal, `serve` calls the opener of the system by its full path, with an environment that it builds itself: your home folder, name, and runtime folder from the account, a fixed `PATH`, the fixed folders of installed apps (also those of Flatpak), and from outside only which display and desktop you use. Otherwise an agent could choose the program that gets the link, with `BROWSER`, `PATH`, `XDG_CONFIG_HOME`, or `XDG_DATA_HOME`. `serve`, the CLI, and the controller always take the configuration folder from your account and not from a variable, also in a terminal, so that all of them find the same people, keys, and allowances. In a container, a user can have no account entry, and so no such folder. There, a CLI with its key in a variable, `serve --export`, `init`, and the command that lists what an upgrade has to change, work without it, and everything else stops and says why.

This does not protect against an agent that controls your browser, or that runs without a sandbox as your user. Such an agent could click Allow itself, as it can already act in your signed-in web app. Nor does it hide the file with the link from a sandboxed agent that reads your files and reaches the port: it could use the link before your browser does. You then see the link fail, and follow [First sign-in](#first-sign-in). A pseudo-terminal could also make `serve` print the link, and a variable such as `LD_PRELOAD` changes a program before it runs. So look at the command before you let an agent start it.

[[hyperagentic:question:q-auth-43-no-password-store]]

[[hyperagentic:question:q-auth-44-controller-key]]

[[hyperagentic:question:q-auth-41-without-a-terminal]]

### Browser storage: why `localStorage` instead of cookies

- **Cross-port cookie leak on `127.0.0.1`:** Cookies are scoped by host, not port ([RFC 6265, section 8.5](https://www.rfc-editor.org/rfc/rfc6265#section-8.5)). A cookie set on `127.0.0.1:4173` is automatically sent to `127.0.0.1:3000` (for example, any dev server started by an agent). `localStorage` is scoped to the exact origin (`scheme + host + port`), so other ports cannot read it. The browser keeps one key for each workspace, because two projects can use the same port after each other.
- **Both loopback addresses:** `serve` listens on `127.0.0.1` and on `[::1]`, and takes a port only if it is free on both. On a machine without IPv6, it leaves out `[::1]`. Today it listens on `127.0.0.1` only, so another program can listen on `[::1]` at the same port while Atelier runs, and `http://localhost:4173`, the address that `serve` prints, then reaches that program. `vite preview`, for example, uses port 4173. Such a program could read your key or use your link.
- **What stays:** on another port, you sign in again. A program that takes the port while Atelier does not run can read the key of a browser that opens the page. `--port` prevents the first, and the second stays a risk.
- **CSRF immunity:** Sending `Authorization: Bearer` from `localStorage` is immune to cross-site request forgery.
- **XSS tradeoff & mitigations:** Any JavaScript running in Atelier's own origin can read `localStorage`. This is mitigated by strict CSP, sanitized markdown/HTML rendering, and requiring the approval of an admin before running any new or changed Atelier extension.

## Controller and built-in agent roles

- The `controller` authenticates to `serve` with a key of kind `controller`. You or an admin issue it like any other key, or [the controller asks for it with a code that an admin allows](/initiatives/software-atelier/views/decisions#record-the-controller-asks-for-its-key-with-a-code-that-an-admin-allows), as `auth request` does, also without a terminal. Without a password store, it takes the key from an environment variable. Otherwise the controller keeps it in the password store under a name of its own, not the CLI's, with one for each workspace, so that the controller of a second project does not replace it. It runs on the machine of the web app, because its agents work on the files there.
- The controller finds the web app through `.atelier/.local/web-app.json`, which a cloned project or a sandboxed agent can write. So it checks the web app as [the CLI does](#the-key-of-the-cli) before it sends its key: the web app proves that it holds the signing key and names its address and workspace. The public half comes with the controller key, also in an environment variable. If `serve` wrote its public half into the configuration folder of your user, that one has to be the same. Without the proof, the controller sends nothing. A stolen controller key could otherwise get the token of any role.
- The key of the controller itself only does what running the agents needs, such as to connect for its initiative, get the tokens of roles, report what the agents print, and clean up the names of saved keys. Its rights are fixed and it has no allow or block list: what agents do goes by the permissions of their roles.
- When spawning a built-in agent run for a role (e.g. `hyperagentic.researcher`, `hyperagentic.architect`, `hyperagentic.reviewer`), the controller exchanges its token with `serve` for a **short-lived role-scoped JWT** carrying `{ kind: "agent", role, initiative, actorId, name, controllerKeyId }`. `initiative` is part of who asks, because each initiative has its own roles and one controller key can serve controllers of several. It is not the initiative scope that [a key does not hold](/initiatives/software-atelier/views/decisions#record-a-key-holds-no-permissions). The token says nothing about what the role may do: for a role, `serve` looks them up in what Atelier saves about the role, [see below](#where-the-lists-of-a-role-are-saved) (its allow list starts with the sets named by its Playbook, it also has a block list, and admins can change both; a role has no parent). It only covers the initiative of the controller, follows changes of the role at once, and ends with the key of the controller.
- The controller keeps this token and sends it with each tool call of the agent. The process of the agent never gets it. The controller also removes the signing key and every Atelier key from the environment of that process. Today it only removes the variables with model keys (`instance-process.ts`), so anything else reaches the shell of an agent.
- Every tool call therefore goes through the **exact same bearer-token verification and authorization plugin** as humans and external CLIs.
- A role that answers another, such as the researcher, works with its own lists, because a role has no parent. So what you block for the editor is not blocked for the researcher that it asks.
- The shell of a role runs as you, so it can call `atelier` with the key of the CLI, as [Roles of built-in agents have permissions too](/initiatives/software-atelier/views/decisions#record-roles-have-permissions-too) says, and can read your password store and files. So [it is blocked](#when-the-shell-of-a-role-is-blocked) while your CLI may do more than the role.
- Without a terminal, as when an agent starts it, the controller finds the password store and the folder of Pi through your account and not through a variable, as `serve` does. So its own key and the key of a model come from a variable only where there is no password store.
- Only an admin answers whether to trust a project, in the browser. `serve` saves the answer in the key registry, with the workspace. The controller no longer asks in its terminal, as it does today.

### Where the lists of a role are saved

The lists of a role are saved with its other settings in `.atelier/initiatives/<id>/roles/`, tracked by Git, because [they are shared with the initiative](/initiatives/software-atelier/views/decisions#record-agent-defaults-are-shared-and-personal-settings-are-local). They count for one initiative, so a new initiative starts from the sets of the Playbook. A sandboxed agent or a `git pull` can change the file, so [a wider list waits for you](/initiatives/software-atelier/views/decisions#record-a-wider-list-of-a-role-waits-for-you):

- A role may do what both the lists in the file and the lists that this machine allowed let it do. A block that the file gains, or a set or permission that it drops, counts at once. What adds a permission counts only after an admin allows it in the browser, and until then the web app shows that it waits.
- What counted here once holds until you allow more. A block that came with a pull and then disappears from the file still counts.
- A change that you make in the web app is allowed already, but only what you changed. What else still waits in the file is not allowed along with it.
- A set that gains a permission is no change of a list, and neither are other sets that a Playbook names for a role that has no lists of its own. Both follow the rules for [new permissions](#everybody-else). A rename in an update goes into the file and into what was allowed, so it asks for nothing.
- The key registry saves what was allowed, for the workspace, which is its folder and random id, and the initiative. It tells initiatives apart by the time of their creation, as the other data on this machine does, also where a person or a key is limited to some. So a new initiative with the id of a deleted one gets nothing from it, and one whose id changes keeps everything. This time is in `initiative.json`, which Git tracks. A pull or an agent that changes it makes the initiative count as new: its roles go back to the sets of the Playbook, and it loses its other data on this machine, such as its signals, the Pi extensions that you turned on, and your own model for a role. Atelier does not prevent this. For people who come through SSO, the extension names initiatives by the id that you see, so there the id counts. In a new clone or worktree, blocks count at once, and you allow wider lists once.

[[hyperagentic:question:q-auth-28-role-lists]]

### When the shell of a role is blocked

Every role starts with a shell on, and a shell can call `atelier` with your CLI key. So [a shell is blocked while your CLI may do more than its role](/initiatives/software-atelier/views/decisions#record-a-shell-is-blocked-while-your-cli-may-do-more-than-its-role):

- Before each call of the shell, also one from a script of the agent, `serve` compares what your CLI may do with what the role may do. **Your CLI** is every CLI key of an admin that still works for this workspace, also one made for another machine, because `serve` cannot tell where a key is saved. With no such key, nothing is blocked. The CLI keys of somebody who is no longer an admin are not compared. They may do at most what [that person still may](#admins).
- If one of them may do anything that the role may not, the call is refused. The agent is told why, and the web app shows on the role that its shell is blocked, which keys may do more, and what. The other tools go on.
- You turn the shell off, give the role all that your CLI has, or take the rest from your CLI. Only the person of a key, or an admin, can take from it.
- So a block on a role keeps its shell blocked until your CLI keys have the same block. A new CLI key starts with all that you may do, so it blocks shells again until you take the same from it.
- A new permission of an extension or of an update can reach your CLI and not a role, and then blocks its shell. The dialog that allows an extension names these roles.
- It compares permissions only. It does not compare initiatives or projects, or what only the kind of a key decides. A shell in one workspace can read your login for another one, name that workspace with `--workspace`, and do there what that key may do. Also through its shell, a role can still report an approval of yours, which stays marked as reported.
- Turning a shell on in the file [does not have to wait](/initiatives/software-atelier/views/decisions#record-a-shell-that-is-turned-on-counts-at-once), because each call is compared. So with no CLI key, or a CLI that may do no more than the role, a `git pull` or a sandboxed agent can turn back on a shell that you turned off.
- **MCP tools and extensions of Pi** are not compared, because Atelier cannot tell what they run. Turning one on or off for a role [counts at once](/initiatives/software-atelier/views/decisions#record-skills-mcp-servers-and-pi-extensions-follow-one-rule), as for a skill, in the web app, with `atelier role set-tools`, or in the file. It needs the permission to change pages and records, and not an admin. The Pi extensions that are on stay in `.atelier/.local/agents/personal.json`, which Git ignores, until the directory of Atelier exists. So they can give a role more than its lists say.

**Example:** you block sending work for the editor. Its shell is blocked until you turn it off, lift the block, or block sending work for each of your CLI keys. With the last one, your own Claude Code cannot send work either.

**What it does not do:** it catches settings that give more than you meant, and does not stop an agent that goes after more. A shell that is not blocked runs as you. It can read your password store or use a link that `serve` prints, and a command that it left running goes on when your CLI gains a permission. Work that it sends through `atelier` without saying which task it works on is sent by your CLI alone.

**File tools:** those of a built-in agent do not read or write in the configuration folder of your user, do not open the file that forwards to a sign-in link, and do not write in `.atelier/`, as they do not open `.env` files today. The exception is `.atelier/extensions/`, the code of your own extensions, which does not run before somebody allows it. Otherwise a role without a shell could save a task in your name, or lift its own blocks in the registry. They still write elsewhere, also files that something runs later, such as a script or a Git hook.

[[hyperagentic:question:q-auth-30-role-shell]]

That answer covers what a shell may do through `atelier`. For a shell that is turned on again, you kept the comparison alone. What the answers before and after this say about MCP tools and Pi extensions that wait no longer counts, because [turning one on counts at once](/initiatives/software-atelier/views/decisions#record-skills-mcp-servers-and-pi-extensions-follow-one-rule).

[[hyperagentic:question:q-auth-31-shell-turned-on]]

## Permissions and admin rights

- **Where Core checks:** where a change is made, also inside what `atelier` offers to a route, so that a route of a Playbook or an extension cannot save, send work, or answer for a caller who may not. A route or operation can also name what it saves as part of its own work, such as the question for an answer, or the state of a grilling that somebody starts. Its caller needs no right to change records for that. Whatever it does not name needs that right. Whatever sends work, such as running a plan or starting a grilling, also needs the permission to send work, so that blocking it cannot be gone around. An answer or a comment is saved without it, and [what it would send waits](#who-sent-a-task-and-when-it-waits). A route also names the permission that it needs, as an operation does. A route that names none, and uses a method other than `GET`, needs the permission to send work, because Atelier cannot know what its code does. An operation that names none needs it too, so the existing operations of extensions need it until they name one.
- **Taking work** is a permission too, and read and comment do not have it. Without it, `atelier listen` is refused. Otherwise somebody who may only comment could take your tasks and report them as done.
- [You select the permissions of every client](/initiatives/software-atelier/views/decisions#record-you-select-the-permissions-of-every-client), choosing a permission set for Core, one for each Playbook, and one for each extension without a Playbook, plus individual additions or removals. Each person, key, and role has both an allow list and a block list. An allow list is either everything or selected sets and single permissions; a block list names permissions taken away and wins, also over a set that gains them later. Admin rights are never in a block list.
- **Admin rights** ([Admin is the one role above everybody else](/initiatives/software-atelier/views/decisions#record-admin-is-the-one-role-above-everybody-else)): inviting people and selecting permissions, allowing an extension of Atelier, a wider list of a role, trusting the project, entering provider and MCP keys, typing in an agent's console, and changing the other settings of a role, such as its model, cost limit, and shell. The browser that signs in with the printed link has them, so for one person nothing changes. They belong to the person, so a further browser of yours, or of an admin, has them too. Only the browser key of a person (kind `user`) can have them. Core never gives them to a key of kind `cli`, `agent`, or `controller`, or to the key of a program of your own. A browser key comes only from a sign-in link or an SSO plugin, and the web app never shows it. A key works for whoever holds it, so such a key must not reach an agent.
- **A CLI never accepts a decision or answers in your name.** The kind of the key says who speaks, not the route or what a request claims, because the key of the CLI reaches the same routes as your browser. Only the browser key of a person writes a comment as that person, answers, accepts, confirms, or changes `AGENTS.md`. With any other key, a comment is from an agent, and the words of a person's comment cannot be changed. Only its author, or an admin, changes the words of a comment: today `updateComment` checks no author, so somebody who may only comment could rewrite your queued comment before you send it. [Its author, or somebody who may decide, resolves or deletes it](/initiatives/software-atelier/views/decisions#record-only-the-author-or-a-decider-resolves-or-deletes-a-comment). The same rule covers other changes of its status, such as taking it out of the queue. Sending it needs the permission to send work instead. Finishing the task that a comment was sent as resolves the comment, whoever does the task. [The CLI of somebody who may decide counts too](/initiatives/software-atelier/views/decisions#record-your-cli-resolves-and-deletes-comments-as-you) if its own lists allow it, so an agent can remove a comment that you have not sent yet. Others reply. An approval or answer that an agent reports stays marked as reported, as today, and names the key, not a person. Only a key that may decide, of a person who may decide, can report one. A role of a built-in agent links to what a person said, as today.

Whether your agents count as somebody who may decide:

[[hyperagentic:question:q-auth-39-cli-resolves-comments]]

### Who sent a task, and when it waits

Work can wait for an agent long after it was sent, so [it waits for somebody who may send it](/initiatives/software-atelier/views/decisions#record-waiting-work-waits-for-somebody-who-may-send-it) once its sender may not. Each task records who it comes from: a person and their key, or a role and the key of its controller. Atelier checks them each time an agent takes the task, also after the answer to its question, or after a claim ran out.

- What your own words or clicks send, such as a comment, an answer that no agent waits for, or running a plan, is sent by you. If you may answer but not send work, your answer is saved, and its task waits.
- What Atelier sends by itself to go on with work, such as the next round of a grilling or the findings of a review, comes from whoever sent the work that it follows. Otherwise ending somebody's access would not stop what they started.
- What an agent sends while it works on a task counts for both: the agent needs to be allowed to send work, and the task also carries the sender of the task that it came from. Asking a helper role, such as the researcher, is not sending work: it makes no task, stays inside the controller, and needs no permission. If the helper sends work itself, it needs the right, and that task carries the same senders. An agent that does not say which task it works on sends with its key alone. What somebody types in the console of a built-in agent is sent by the admin who types it.
- If the SSO extension does not load or does not answer, tasks of its people are not started, and go on by themselves once it works again. Only a clear no lets a task wait until somebody sends it again.
- A task waits when its person or key loses the right to send work there, the person's access ends, or somebody ends the key in the web app. You can also end a key that ran out, was logged out, or was replaced, so that whoever stole one cannot save their tasks by logging out. A new signing key ends every key, so your own waiting work waits too. A task that a role sent waits when the role loses the right to send work, or somebody ends the controller key, and not when that key only runs out. It also waits while SSO no longer makes the person of that controller key an admin.
- A task does not wait because a key runs out or you log out. In the browser, **Sign out** does that for the key of this browser. Ending a key under **Keys and people** is for one that somebody else may have. A task whose sender the registry does not know waits. At the update, all saved tasks are marked as sent before the login, and they count as yours. Finished ones are marked too, because work can still follow from them. A round of a grilling that starts because somebody answered is sent by whoever answered. One that Atelier sends after a round without questions takes the sender of that round. Your coding agent does this as part of the upgrade of `.atelier/.local/signals.json`, before it writes the new version of the data. `serve` never marks a task by itself. Comments from before the login, which name nobody, also count as yours, so they can still approve a decision. A task without a sender and without this mark waits, also one that an older Atelier saved again. So does a comment of a person that was written before the login and not sent yet.
- The web app lists each waiting task with who sent it and with which key. Somebody who may send work sends it, and is then its sender, or cancels it.
- A task that an agent already works on goes on. You can stop one of a built-in agent in its console.

[[hyperagentic:question:q-auth-29-waiting-work]]

### Admins

[An admin can do anything](/initiatives/software-atelier/views/decisions#record-admin-is-the-one-role-above-everybody-else) in their workspace, also to other admins: name and remove them, end their keys, make links in anybody's name, and make a new signing key. Somebody whose admin role is removed gets the lists of a new person, read and comment, unless the admin chooses others. Their keys follow at the next request. The one exception: [an admin cannot send work to somebody else's private agent](/initiatives/software-atelier/views/decisions#record-only-its-owner-sends-work-to-a-private-agent). All admins are equal, and there is no role above them. Whoever can use the terminal of `serve` can always print a sign-in link and get back in as an admin.

- Admins answer the questions of agents that are meant for a person with admin rights, such as whether a task may cost more than its limit. Other people see these questions and cannot answer them, and the CLI cannot either.
- When somebody stops being an admin, the links that they made and nobody used yet stop working. Keys that they made stay, and the list shows who made each. Their controller keys end, because those can do more than a person who is not an admin. This also counts for somebody whom only the SSO extension made an admin: `serve` checks at each use of a controller key, and of a link that only an admin can make, whether the one who made it is an admin now. While the extension does not answer, it refuses them.

You answered these two by saying that an admin can do anything:

[[hyperagentic:question:q-auth-37-end-then-relink]]

[[hyperagentic:question:q-auth-38-keys-made-from-admin-links]]
- Ending the keys of somebody who could run commands on your machine, as an admin or through an agent with a shell, does not undo what they may have kept, such as the signing key. So `serve` has a way to make a new signing key, which ends all keys. An admin makes it, in the browser or with a flag of `serve`. In the browser, a dialog says before that this signs out everybody, also this browser, and that the new link appears only on the machine of `serve`. Where the key comes from `ATELIER_SIGNING_KEY`, you replace the variable yourself, in the same way for all your projects, and start `serve` with the flag. The new key ends keys in every workspace, not only in the one whose `serve` made it, because one signing key covers them all. The registry records which signing key signed each key and counts a key from another one as ended, also when you replaced the variable. It saves that these keys ended, so they do not work again if the old signing key comes back. So `serve` prints a new link, the dead keys no longer block shells, and their waiting tasks wait. Web apps that already run read the new signing key before they sign or check anything. One that has the old variable stops and says why. `serve` prints a new link right after the change. The registry also saves which signing key is the current one, and whether it came from the password store or from the variable. If `serve` finds another one, it stops, says what changed, and that going on ends all keys in every workspace. This happens for example if you installed or removed a password store, or if two projects set different values for the variable. In a terminal, the flag for a new signing key accepts the change: `serve` then uses the variable if there is no store, and otherwise makes a new key in the store. Without the flag, no key ends.

You first kept this to the terminal. That answer no longer counts either:

[[hyperagentic:question:q-auth-35-new-signing-key]]

[[hyperagentic:question:q-auth-16-owner-rights]]

Who may resolve or delete a comment, apart from changing its words:

[[hyperagentic:question:q-auth-36-others-comments]]

### Everybody else

- Without a choice, a new person starts with an allow list of read and comment and an empty block list. A comment of somebody who may not send work waits until somebody who may sends it. Until then, Atelier does not give it to an agent, neither as a task nor as earlier text of its thread, and only a comment of somebody who may decide can approve a decision. A comment can come with a `git pull` from somebody whom the registry of this machine does not know, also from you on another machine. It approves nothing, and waits like that of somebody who may not send work. A comment also approves nothing any more once you or an admin ended the key that it was written with, or after a new signing key, because somebody else may have written it. If somebody changed the words, this has to hold for the last one who did, too. The same rules count for everything else that a decision can link to as your words: an answer to a question, and a message in the console of an agent. An answer keeps the question and the options as you saw them, so a later change of their names does not change what you said. A decision that was accepted before stays accepted. If one of these approves nothing, you can still accept the decision in the browser. A comment is saved in the workspace, so an agent that reads or searches the comments can still find it. An admin can set a person's allow list to everything or to selected sets, and can take permissions away in their block list. A block list wins also over a set that gains a permission later, but never removes admin rights.
- The button that sends your comments sends only those that you wrote yourself in a browser, that nobody else changed last, and whose keys nobody has ended since, also not with a new signing key. All others are listed apart, with who wrote them, and you send each by choosing it. Today, sending, also a reply, sends every comment in the queue, and an agent gets the earlier comments of a thread as said by the user.

- [Seeing what agents do is a separate permission](/initiatives/software-atelier/views/decisions#record-seeing-what-agents-do-is-a-separate-permission) (read-only console/output vs. sending work). Without it, you see whether agents work and the result of each task. Every set with the right to send work also has this permission, and selecting that right alone selects it too. When it is taken away, open consoles close.
- [You see who gets a new permission when you allow an extension](/initiatives/software-atelier/views/decisions#record-you-see-who-gets-a-new-permission-when-you-allow-an-extension): when a new or changed extension brings a new permission, the admin who allows it sees every person, role, and key that would get it, also those whose allow list is everything. Leaving any of them out adds the permission to its block list. For a role, this holds in the initiatives that exist. A new initiative starts from the sets of the Playbook. For an admin, this limits their CLI and program keys, and not their browser or what they sent or wrote there. A block list wins also over a set that gains the permission later. Admin rights are in no set and cannot be taken away by a block list, so an extension cannot add them this way. The same dialog shows what the sets that a changed Playbook names would newly give its roles, also when these are permissions that exist already. An extension names its permissions in its code, so the web app can show them only after that allowed code has loaded. Until the admin confirms them in a second step, nobody gets them.

An update of Atelier can add a permission too, to a set of Core or of a Playbook that comes with Atelier, and there is no extension to allow then. It [reaches at once](/initiatives/software-atelier/views/decisions#record-an-update-of-atelier-gives-its-new-permissions-at-once) everybody whose lists allow it. An update that renames or splits a permission does not add a new one: each block list that had the old name also gets the new ones, and keeps the old one for older web apps, so that no update lifts a block. Allow lists get the new names in the same way. This holds for an update of an extension too.

[[hyperagentic:question:q-auth-26-permissions-of-updates]]

The questions that you answered about this. Where they say only you or the owner, read an admin, because there is one [admin role](#admins):

[[hyperagentic:question:q-auth-9-agent-output]]

[[hyperagentic:question:q-auth-10-permission-sets]]

[[hyperagentic:question:q-auth-12-agent-roles]]

[[hyperagentic:question:q-auth-13-new-permissions]]

[[hyperagentic:question:q-auth-14-sets-of-playbooks]]

[[hyperagentic:question:q-auth-15-role-start]]

Two earlier answers no longer count. Permission sets replaced the first, and [admins](#admins) replaced the rights that only one person had in the second:

[[hyperagentic:question:q-auth-7-rights]]

[[hyperagentic:question:q-auth-11-owner-only]]

## Who did what

Atelier saves who did something from the key, never from what a client says about itself. Your own agents share one key, so it also saves the name that a command gives, marked as not checked. The names are in the workspace, so everybody who can read the repository sees them. A name is information and no proof. [Senders and names](page:sign-in-model-sender) lists what records it.

### Whose agent is it

[Only its owner sends work to a private agent](/initiatives/software-atelier/views/decisions#record-only-its-owner-sends-work-to-a-private-agent).

- The owner is the person of the key that the agent connects with, never what the agent says. The web app shows it, such as "Claude Code (Ann)", to everybody.
- An agent is told apart by its owner, its name, and the initiative, so your `claude-code` and Ann's are two agents.
- It is private unless it says otherwise: `atelier listen --shared`. Tasks and claims record the owner and the name. Agents that were saved before the upgrade are forgotten until they listen again, and a task that was chosen for one waits. Only the owner can also change this in the web app. An admin can still remove the agent or end its key.
- Only the owner sends work to a private agent, also not an admin. Everybody with `send-work` can send work to a shared one, by choosing it.
- **Auto** uses only your own agents, so a shared agent of somebody else gets your work only when you choose it. So does a task that nobody chose an agent for. A reply in a thread goes to the agent that handled it last only if that is your own.
- Your answer to a question of your private agent goes straight back to it. The answer of somebody else is saved, and goes to the agent when you send it.
- A task for an agent that became private waits until somebody chooses another.

A shared agent runs other people's work with its owner's files and tools, so share one only with people whom you trust with them. It can also call Atelier with your key, so they can reach what you can.

Making private agents private also from admins closed these two questions:

[[hyperagentic:question:q-auth-45-admin-agents-and-private]]

[[hyperagentic:question:q-auth-46-answers-to-private]]

[[hyperagentic:question:q-auth-42-whose-agent]]

## Extensions and security boundaries

- Commands stop loading extension code themselves, also `init`, `recovery activate`, and a command that finds no web app. Only `serve` (and `controller` for key-supplying extensions) loads extensions, after an admin allowed them. So `init` takes a Playbook that comes with Atelier. An initiative with the Playbook of an extension is created in the web app, once the extension is allowed. The one exception is [an export with `--allow-extensions`](/initiatives/software-atelier/views/decisions#record-a-flag-allows-extensions-for-one-export). The command that lists drift during an upgrade also reads files without a web app, [as described below](#what-changes-for-what-exists).
- The approval covers all code that the extension runs, also what it imports from an npm package. It is saved outside the workspace. Open tabs keep the version that was allowed. After the update, Atelier asks once for each extension that a workspace has.
- The login protects the web app, not local files. Somebody who can write to `.atelier/` can save an accepted decision or a signal there, also one that names you as its sender. So the guides tell you to forbid a sandboxed agent to write there, where the sandbox can do that. For an upgrade of the data, which your coding agent does in these files, you allow it and forbid it again afterwards. The guides and the upgrade instructions say so. Unsandboxed agents running as the OS user of `serve` remain outside this boundary, as documented in `SECURITY.md`. They can read the terminal, the password store, and the browser.
- The skills and MCP servers of a project are trusted once and not asked again when they change. An agent that can write them can add a program that the controller later starts. This changes little once built-in agents load only from [the directory of Atelier](page:solution-edit-agent-inputs), which is not part of the plan for the login. There, trust still counts once for the project, and [skills, MCP servers, and Pi extensions follow one rule](/initiatives/software-atelier/views/decisions#record-skills-mcp-servers-and-pi-extensions-follow-one-rule): what somebody with the permission adds counts at once.
- There is no option to disable authentication, including on `127.0.0.1`.

[[hyperagentic:question:q-auth-8-extensions]]

### What agents may start

[Sandboxed agents let `atelier` through](/initiatives/software-atelier/views/decisions#record-agents-let-atelier-through-their-sandbox), and the rule in the guides lets every `atelier` command run outside the sandbox. With that rule, an agent could run `atelier serve` without asking you. So:

- The rule that lets `atelier` through leaves out `serve`, `controller`, `recovery` (`recovery activate --stop` stops the web app, controllers, and listeners), `auth login`, with which an agent could replace your saved login or point a folder to another web app, and `auth logout`, which would stop your agents. The guides add a rule that makes the agent ask you each time that it starts `serve`, also where it approves sandboxed commands by itself, and `serve` runs outside the sandbox: in Claude Code an `ask` rule, in Codex a `prompt` rule. [No link is printed to the agent](#without-a-terminal). The rule allows `auth request`, which takes no address and works only for a web app on this machine. For another one there is a command of its own, `auth request-from <address>`, because a rule sees only how a command starts. For the same reason, the action has to follow `auth` directly: Atelier refuses `atelier auth --workspace . login`, and says to put options after the action. The agent asks you before it runs that one, because another server could allow its own request and bind your folder to it. Otherwise the two work the same, and this page means both when it says `auth request`. The agent also asks you before it starts `controller`, and before `export`, by the same kind of rule. `export` writes files into a folder that the agent names, which can be outside the sandbox, and replaces files with the same names there. `recovery`, `auth login`, and `auth logout` stay forbidden: in Codex by a second rule, and in Claude Code by denying them.
- The rules only allow an `atelier` that is installed outside the project. `bun run atelier` and `bunx software-atelier` run what the project contains, which a sandboxed agent can change.
- The instructions for agents, and the message of a command that finds no web app, say how to start it, and an agent starts it only once you allow that.

### What the login protects

| Who tries | With the login |
| --- | --- |
| Another website, device, or user account, or somebody who comes through a tunnel or proxy | Needs a key |
| An agent in a sandbox that may reach the port | Needs a key. If it can read what `serve` prints, it can use a link before you do. Where there is no password store, it can read the file with the login of the CLI, if the sandbox lets it, and then has the rights of the CLI |
| An agent in a sandbox that may run `atelier` outside of it, with the rules above | Gets the rights of the CLI, in every workspace that you have a login for. By default they include sending work, so it can have a built-in agent write files, or run commands through a role whose shell is not blocked, outside the sandbox, until you take that away from the key. With the permission to change pages and records, it can also turn on the MCP servers and Pi extensions that you have for a role. Take away both to close this way |
| An agent without a sandbox, or a built-in agent whose shell is not blocked | Gets the rights of the CLI, and can take more by reading your terminal, password store, or browser |
| A built-in agent whose shell is off or blocked | Has the rights of its role. Its MCP tools, its extensions of Pi, and files that something runs later can give it more |
| A person who may answer, but not send work | Can steer an agent that asked them a question, also one with a shell |
| A person who may decide and send work | Can run commands on the machine of the web app through an agent with a shell |
| An admin | Can run any code on the machine of the web app, and so get everything, also your other workspaces |

### Multi-user boundaries

- **Per-connection WebSocket scoping:** `serve` filters all broadcast events and agent console streams per WebSocket connection using the permissions and initiative scope that it looks up for the key and its person (or for a role), so restricted users never receive events or console output they are not authorized to read.
- **Per-user local state:** User-specific state (such as UI preferences and seen/unread markers) is stored client-side or keyed by `actorId` via the storage adapter, and the open initiative is always kept by the web app for each actor, because commands use it, never once for all people. What was checked for drift stays shared, because people and agents work on the same pages.
- **Shared host execution (accepted boundary for now):** Built-in agents run on the host machine with its OS user and shell, so granting permission to send work to agents is intended for trusted team members. Untrusted multi-tenant isolation (containers/VMs) is out of scope for now. For somebody who may send work, the initiative scope saved for a key or role is therefore no boundary.

[[hyperagentic:question:q-auth-2-people]]

## Reaching Atelier from other machines

- [A proxy encrypts connections, and Atelier does not](/initiatives/software-atelier/views/decisions#record-a-proxy-encrypts-connections-and-atelier-does-not). Start `serve` with the public address (e.g. `https://atelier.example.com`); it accepts `Host`/`Origin` for the public address and `127.0.0.1`, `[::1]`, and `localhost`, and refuses others (including WebSockets). It refuses a public address without `https`, needs a name of its own and not a path, uses this address in links, and never takes it from a request. A request from `127.0.0.1` is treated like any other. The proxy has to pass on WebSockets and the `Host`, and must not cut off long requests.
- `serve` listens beyond `127.0.0.1` and `[::1]` only when both a listen address and a public address are given, and warns at startup that the hop behind the proxy is unencrypted.
- A CLI in a container or on another machine connects through the public address, with a key of its own. As far as its lists allow, it can read and change the workspace, listen, and finish tasks. It needs the same version as the web app. Atelier cannot list what an agent changed in another copy of the project.
- The controller stays on the machine of the web app. Signing in to an MCP server under **Connections** returns to an address on that machine, so it cannot finish on another device.

[[hyperagentic:question:q-auth-5-remote]]

[[hyperagentic:question:q-auth-4-encryption]]

## What changes for what exists

- **Saved roles and permissions** that a Playbook or an extension saved under a short name get the prefix `<namespace>.` in workspace data, such as `hyperagentic.editor`. Names of Core stay as they are. Commands that take the name of a role, such as `listen --role` and `role set-tools`, take the new name. This is an [upgrade of the data](/initiatives/software-atelier/views/decisions#record-only-changed-data-needs-an-upgrade): of Hyperagentic for its roles, and of Core for the roles that extensions define, because an extension of a Playbook has no upgrades of its own. In the code of an extension, a short name still finds a role of the Playbook that it extends, or its own. What this machine saves under the old name of a role, such as your own model for it and a model key of its own in the password store, moves to the new name too. Atelier does this itself, because the upgrade is done by your coding agent, which must not touch the password store.
- **The check of the binary in CI** (`scripts/check-agents-binary.ts`) starts `serve` without a login and points `HOME` at a temporary folder, which `serve` will ignore. It builds a program of its own, whose configuration folder and folder of Pi are fixed when it is built and which finds no password store, so that its keys come from variables. It signs in with the link that `serve` prints in a pseudo-terminal, and allows its test extension like an admin does. A released program has no such setting, and no option skips the login. `scripts/compare-agent-models.ts` also starts `serve` and a controller, and changes in the same way. For the commands that they run, both make a CLI key that may only read. Every role may read, so this key blocks no shell. `scripts/measure-agent-workflow.ts` runs no built-in agents, but its agent takes and finishes work, so it uses an ordinary CLI key. It starts the web app inside its own process and not with `serve`, so it passes that web app a temporary configuration folder and signing key, and swaps a link code there. It sends its comments over HTTP with that browser key.
- **Commands and listeners** need a key. After the update, each one stops once and names `atelier auth login`, in every workspace and every new Git worktree. A controller stops too, until it has a controller key.
- **Trust** is asked once more for each project, in the browser. Today's answers name only a folder, and another project could be in it by now.
- **Tasks** that are open at the update have no sender, and count as yours.
- **Agents in a sandbox** keep a rule for `atelier`, without `serve`, `controller`, `auth request-from`, `export`, `recovery`, `auth login`, and `auth logout`. The agent asks before the first four, and the others are forbidden. The command then runs outside and reaches the password store. An agent that may only connect from inside the sandbox may not reach it, and needs the key in an environment variable.
- **Upgrade instructions** (`check-versions/upgrade-gate.ts`) today tell your coding agent to start `serve` and then run `validate`, `drift`, and `reconcile`. They now tell it to start the web app once you allow it, and to sign in with `atelier auth request`, [which you allow in the browser](#without-a-terminal). The instructions also check drift on a copy of the workspace, which is a new workspace. [One command lists that drift without a web app or a login](/initiatives/software-atelier/views/decisions#record-an-upgrade-lists-drift-without-a-web-app):

[[hyperagentic:question:q-auth-40-drift-on-a-copy]]
- **Shells of built-in agents:** once you have a CLI key, the shell of each role with less than your CLI is [blocked](#when-the-shell-of-a-role-is-blocked), and again in each new initiative. A role starts with the sets that its Playbook names, and the assistant with those that Core names. So with a CLI key that may do everything, this is every role but the architect, the editor, and [the assistant](/initiatives/software-atelier/views/decisions#record-the-assistant-starts-with-decide-and-send-work), which start with all permissions of Core. Until you change that, they cannot run tests, Git, or scripts of skills, also not the researcher that runs checks for others.
- **CI**, such as `scripts/export-pages.ts` and the user guide for exporting, starts a web app and runs `atelier export`. Nobody can sign in there, and no command issues a key. So `serve` writes the export itself and stops, with `atelier serve --export <dir>`. It opens no port, reads no signing key, prints no link, and needs no key. It runs an extension of the workspace only if somebody allowed it on this machine, which nobody can in CI. The workflow of a workspace with extensions adds `--allow-extensions`, which [allows them for this export only](/initiatives/software-atelier/views/decisions#record-a-flag-allows-extensions-for-one-export) and saves nothing. Without the flag, the export stops and names the extensions that are not allowed, and does not leave them out.

[[hyperagentic:question:q-auth-21-ci-extensions]]

- **Documentation:** `SECURITY.md`, `README.md`, the user guides, `docs/maintainers/how-to/run-atelier-while-working-on-it.md`, the instructions for agents, and the upgrade instructions change in the same plan. The last two let agents start the web app today.

## Gaps in 0.4.0 to fix

These are in the released version and do not wait for the login. They matter when a rule from the guide lets a sandboxed agent run `atelier` outside of its sandbox.

| Gap | Fix |
| --- | --- |
| A command that finds no web app runs the extension code of the workspace that it names | Commands no longer run code of extensions |
| The guide describes rules for `bun run atelier` and `bunx software-atelier`, which run what the project contains | Remove the two rules, or name the risk |
| The rule for `atelier` also allows `serve`, `controller`, and `recovery` | The guide leaves these out |
| The rule for `atelier` also allows `export`, which replaces files in any folder that the agent names | The guide makes the agent ask before it |
| Trust is not asked again when `.pi/mcp.json` changes | Say so in `SECURITY.md` and the guide |
