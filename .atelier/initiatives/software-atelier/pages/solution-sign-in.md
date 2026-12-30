---
slug: solution-sign-in
type: note
phase: discuss
order: 40
dependsOn:
  - problem-web-app-does-not-know-who-asks
  - atelier-gets-authentication-and-the-cli-uses-oauth
  - you-sign-in-with-a-code-from-the-terminal
  - several-people-can-use-one-web-app
  - the-cli-has-one-access-for-a-machine
  - a-proxy-encrypts-connections-and-atelier-does-not
  - browsers-and-the-cli-can-connect-from-other-machines
  - the-cli-and-the-listener-are-clients-of-the-server
  - agents-use-the-cli-and-listen-for-signals
  - agents-let-atelier-through-their-sandbox
  - keys-stay-in-the-password-store-of-the-system
  - one-controller-runs-the-agents-of-an-initiative
  - only-changed-data-needs-an-upgrade
  - the-owner-invites-people-in-the-browser
  - the-owner-chooses-what-each-person-may-do
  - atelier-asks-before-it-runs-a-new-or-changed-extension
  - you-allow-each-extension-that-supplies-a-key
  - seeing-what-agents-do-is-a-separate-permission
  - a-command-without-the-web-app-stops-and-says-how-to-start-it
  - the-open-initiative-is-remembered-locally
  - built-in-agents-load-only-from-the-directory
  - atelier-edits-agents-md-as-the-file-itself
title: How you and the CLI sign in
summary: The owner signs in with a code from the terminal and invites others in
  the browser. The CLI gets a key after you agree. A proxy encrypts connections
  from other machines.
updatedAt: 2026-12-30T09:20:47.556Z
---

Solves [The web app does not know who sends a request](page:problem-web-app-does-not-know-who-asks).

You and others sign in to the web app, and it gives the CLI access after you agree in the browser. Nothing of this is built yet. Until it is, the web app stays on `127.0.0.1`, and the warnings in `SECURITY.md` and in the documentation stay as they are.

On this page, the owner is the person who runs the web app. Its files, agents, and keys are on the machine of the owner.

## Decisions

- [Atelier gets authentication, and the CLI uses OAuth](/initiatives/software-atelier/views/decisions#record-atelier-gets-authentication-and-the-cli-uses-oauth)
- [You sign in with a code from the terminal](/initiatives/software-atelier/views/decisions#record-you-sign-in-with-a-code-from-the-terminal)
- [Several people can use one web app](/initiatives/software-atelier/views/decisions#record-several-people-can-use-one-web-app)
- [The CLI has one access for a machine](/initiatives/software-atelier/views/decisions#record-the-cli-has-one-access-for-a-machine)
- [A proxy encrypts connections, and Atelier does not](/initiatives/software-atelier/views/decisions#record-a-proxy-encrypts-connections-and-atelier-does-not)
- [Browsers and the CLI can connect from other machines](/initiatives/software-atelier/views/decisions#record-browsers-and-the-cli-can-connect-from-other-machines)
- [The owner invites people in the browser](/initiatives/software-atelier/views/decisions#record-the-owner-invites-people-in-the-browser)
- [The owner chooses what each person may do](/initiatives/software-atelier/views/decisions#record-the-owner-chooses-what-each-person-may-do)
- [Seeing what agents do is a separate permission](/initiatives/software-atelier/views/decisions#record-seeing-what-agents-do-is-a-separate-permission)
- [Atelier asks before it runs a new or changed extension](/initiatives/software-atelier/views/decisions#record-atelier-asks-before-it-runs-a-new-or-changed-extension)

You wrote "listening on all ports". I read this as all network interfaces: the web app can also be reached from other devices, and not only through `127.0.0.1`. It still uses one port. If you meant something else, comment on this paragraph.

These earlier decisions still apply:

- [The CLI and the listener are clients of the server](/initiatives/software-atelier/views/decisions#record-the-cli-and-the-listener-are-clients-of-the-server), so there is one place that has to check who asks.
- [Agents use the CLI and listen for signals](/initiatives/software-atelier/views/decisions#record-agents-use-the-cli-and-listen-for-signals)
- [Agents let `atelier` through their sandbox](/initiatives/software-atelier/views/decisions#record-agents-let-atelier-through-their-sandbox)
- [Keys stay in the password store of the system](/initiatives/software-atelier/views/decisions#record-keys-stay-in-the-password-store-of-the-system)
- [One controller runs the agents of an initiative](/initiatives/software-atelier/views/decisions#record-one-controller-runs-the-agents-of-an-initiative)

## The owner signs in

[[hyperagentic:question:q-auth-1-sign-in]]

```mermaid
sequenceDiagram
  actor O as Owner
  participant B as New browser
  participant W as Web app
  participant T as Terminal of the web app
  B->>W: Ask to sign in as the owner
  W->>T: Print a code, and which browser asked
  O->>B: Type the code
  B->>W: Send the code
  W->>B: Signed in
  W->>O: Tell the other browsers of the owner
```

The code belongs to the browser that asked, works once, and ends after 10 minutes or five wrong tries. On the first sign-in, the owner also enters a name, which counts for all web apps of the owner on this machine. Atelier suggests the one from Git. A browser stays signed in until it was not used for 30 days, or until somebody ends it. If you lose all browsers, you sign in with a new code, so there is nothing to reset.

Everybody who can open the public address can ask for a code. So a code is long enough that guessing does not work, also with many codes, and the terminal shows only a few in a short time. Strangers who use these up must not lock the owner out.

### No code for an agent

The question said that a command prints the code. That would not be safe. The guides let every `atelier` command of an agent run outside its sandbox, so an agent could run this command and sign in as the owner. So this is different now:

- Only the running web app prints a code, in its own terminal. No command prints one, and the key of the CLI cannot ask for one.
- An agent must not start the web app, because it would then read this terminal. Nor may it start the controller: the controller asks in its own terminal whether to trust an untrusted project, so an agent could add an MCP server to the project, start the controller, answer yes, and have it run outside the sandbox. The rules in the guides leave out `serve`, `controller`, and `recovery`, because `recovery activate --stop` stops the web app, the controllers, and the listeners of the workspace. In Codex, a second rule that forbids them wins over the one that allows `atelier`. For Claude Code, the guides also have to deny them. Only the owner answers the trust question, in the browser. Today, the instructions for agents tell them to start a web app if none runs. They will say to ask you. So will the message of a command that finds no web app, which starts with `atelier serve` today. [Such a command still stops and says how to start it](/initiatives/software-atelier/views/decisions#record-a-command-without-the-web-app-stops-and-says-how-to-start-it).
- The rules may only allow an `atelier` that is installed outside the project. The guides also describe rules for `bun run atelier` and `bunx software-atelier`. Both run what the project contains, in `package.json` or `node_modules/.bin/`. A sandboxed agent can change that and so run any code outside its sandbox. The guides have to drop these two or name this risk. This repository uses `bun run atelier` itself.
- If the web app sees that an agent started it, for example because Claude Code sets `CLAUDECODE`, it prints no codes. The same applies if its output does not go to a terminal. Browsers that are signed in go on. For a service or a container, an option lets it print codes to the log, and then everybody who reads the log can sign in.

These rules help against an agent in a sandbox. An agent without one can read the terminal, for example through Herdr or tmux. The owner then sees the new browser in the list and can end it.

### Extensions are a way around it

An extension runs with the rights of the owner. Its code for the browser reloads in open tabs as soon as a file in `.atelier/extensions/` changes, and can then do what the signed-in person can. A command that finds no web app also loads the extensions of the workspace that it names. A sandboxed agent can usually write files in the project. So today, it can get code to run outside its sandbox, and no login changes that.

Commands therefore stop running code of extensions themselves. Only the web app does, and the controller for an extension that supplies a key. [Atelier asks the owner first](/initiatives/software-atelier/views/decisions#record-atelier-asks-before-it-runs-a-new-or-changed-extension) in both cases.

[[hyperagentic:question:q-auth-8-extensions]]

- Until the owner allows a new extension, Atelier works without it. An initiative that uses its Playbook can only be read, as today when an extension does not load.
- When an extension changes, open tabs keep the version that was allowed, and the owner sees which files changed. A change of `server.ts` still needs a restart, and after that the old version is gone until the owner allows the new one.
- The permission covers all code that the extension runs, also what it imports from an npm package. The check for extensions that supply a key only looks at the folder of the extension. That is not enough here, because an agent can change `node_modules/` too.
- It is saved outside the workspace. A sandboxed agent that can write there anyway could give the permission itself, so the owner should not open this folder to it.
- The permission to supply a key stays separate, because it is about your key and not about running. Such an extension needs both.
- After the update, Atelier asks once for each extension that a workspace already has.

## Other people sign in

[[hyperagentic:question:q-auth-2-people]]

Other people have no access to the terminal of the web app, so [the owner invites them in the browser](/initiatives/software-atelier/views/decisions#record-the-owner-invites-people-in-the-browser).

[[hyperagentic:question:q-auth-6-invitations]]

The owner enters the name and what the person may do, and gets a link with the code. It works once, and for one day. For each further browser of this person, the owner makes a new one. The link uses the public address, or `127.0.0.1` if there is none. The code is in the part after `#`, which a browser does not send, so it gets into no log of the proxy. An invitation that was not used yet can be withdrawn.

The name of a person is unique in the web app, and a login is for one workspace. Who may open one project does not see your others. The owner sees all people, browsers, and CLIs, and can end each of them. Each person sees and ends their own.

### What each one may do

[The owner chooses this for each person](/initiatives/software-atelier/views/decisions#record-the-owner-chooses-what-each-person-may-do). A task for an agent with a shell can run any command on the machine of the owner. So the right to decide and send work means as much as an account on this machine, and the page for inviting says so. Without a choice, a person may only read and comment.

[[hyperagentic:question:q-auth-7-rights]]

[[hyperagentic:question:q-auth-9-agent-output]]

[Seeing what agents do is a separate permission](/initiatives/software-atelier/views/decisions#record-seeing-what-agents-do-is-a-separate-permission). You wrote "separate read and write permissions". I read this as two switches for each person: one to see the consoles and the output of agents, and one to decide and send work. You can give the first one to anybody, also to somebody who may only comment. It is already on for somebody who may send work, and you can turn it off. If you meant something else, comment on this paragraph.

The output can contain keys, and the page for inviting says so. Turning it off for somebody who may send work protects little, because they can let an agent write the same into a page.

| Action | Owner | May decide and send work | May only comment | CLI |
| --- | --- | --- | --- | --- |
| Read the workspace, write and change your own comments | Yes | Yes | Yes | Yes |
| Change pages and records, archive, create initiatives, change their title and phases | Yes | Yes | No | Yes |
| Delete or resolve the comments of others | Yes | Yes | No | Yes, by finishing their tasks |
| Delete an initiative | Yes | No | No | No command, as today |
| Send comments and other work to agents, and cancel it | Yes | Yes, also the comments of others | No | Yes |
| See the consoles and the output of agents | Yes | Yes, unless the owner turns it off | Only if the owner turns it on | No |
| Accept a decision or answer in your own name | Yes | Yes | No | No. What is marked as coming from the CLI today stays marked |
| Start, reload, restart, or shut down agents, and raise a limit for costs | Yes | No | No | No |
| Change the settings of roles, such as their tools | Yes | No | No | Only the one of the owner, as today |
| Edit, add, or remove `AGENTS.md` | Yes | Yes | No, only read it | No |
| Import, adopt, change, or remove skills, MCP servers, and extensions of agents | Yes | No, only view them, without the arguments and paths of MCP servers | The same | No. It hands over what an agent downloaded, and the owner agrees in the browser |
| Allow an extension, enter keys for models, sign in to MCP servers, trust the project, type in the console of an agent | Yes | No | No | No |
| Invite people, change what they may do, and end their access | Yes | No | No | No |
| Run a controller | No | No | No | Only the one of the owner, on the machine of the web app |

- Without the permission to see what agents do, you see whether they work, and the result of each task. The line that says what an agent does right now is left out, because it contains the command that it runs. Somebody who only sees a console cannot type in it or change its size for others. If the owner takes the permission away, open consoles close.
- Only somebody who may decide and send work can give a CLI access, because a CLI can claim tasks and change everything in the workspace.
- The owner can change the rights of a person at any time. It applies at once. Somebody who may only comment from then on also loses the access of their CLIs, and tasks that these had claimed are free again. Work that was already sent goes on until somebody cancels it.
- Some questions of agents are only for the owner, such as whether an agent may add a skill or an extension that it downloaded ([How to edit what agents read](page:solution-edit-agent-inputs)), or whether a task may cost more than its limit. Others see them and cannot answer. The CLI cannot answer them either, because an agent could then give itself the permission.
- A comment that nobody sent starts no work. But an agent that reads the page for another task gets its open comments too, as today. So Atelier shows agents only comments that were sent, or whose author may send work. Comments without a name, or from somebody that this web app does not know, reach agents as today. They are from before the update, or came through Git, and whoever writes files can write any name anyway.
- An agent can accept a decision because a comment asks for it. Today, it is enough that a person wrote the comment. With the login, its author also has to be somebody who may decide, even if the owner sent it. Agents see in a thread who may.
- Sending takes all waiting comments along, as today. So before you send, you see whose they are and can leave some out. If somebody who may only comment changes a comment after it was sent, agents keep getting the text that was sent until somebody sends the new one. Today, a later reply in the thread would show them the changed text.

### Who did what

Comments, answers, and approvals get the name of the person and an id that stays when the name changes. The web app takes both from the login, and no longer from the route or from what the request says about itself. Agents see the names too, for example when two people disagree in a thread.

- Nothing has to be converted. The names are new optional fields, so [the versions of the data stay](/initiatives/software-atelier/views/decisions#record-only-changed-data-needs-an-upgrade), and no upgrade is needed. What was saved before has no name and shows none.
- An older Atelier that saves such an answer or approval again drops the name, because it keeps only the fields that it knows.
- The names are saved in the workspace. If it is in Git, everybody who can read the repository sees them. `atelier export` includes them too, so they are public if you publish the website. The page for signing in and the guide for exporting say so.
- A name is information and no proof. Somebody who can change the files or push to the repository can write any name.
- Who can sign in, and the hashes of codes and keys, are saved outside the workspace. A copy of the workspace has no logins.
- What is read in the inbox, and which initiative is open, belongs to one person and not to all. Today each is saved once for the whole workspace. What was [checked for drift](/initiatives/software-atelier/views/decisions#record-the-open-initiative-is-remembered-locally) stays shared in a web app, because people and agents work on the same pages there.

## The CLI gets access

`atelier auth login` opens the browser and waits. Other commands never open it. Without access, they change nothing and say which command you have to run.

```mermaid
sequenceDiagram
  actor U as You
  participant C as atelier auth login
  participant B as Browser
  participant W as Web app
  C->>C: Make a secret, listen on 127.0.0.1 with a free port
  C->>B: Open the consent page with a hash of the secret
  B->>W: Sign in, if you are not signed in yet
  W->>B: Show which program asks, from where, and what it may do
  U->>B: Allow
  B->>C: Bring back a code that works once
  C->>W: Send the code and the secret
  W->>C: Send the key for this CLI
  C->>C: Save it in the password store
  Note over C,W: Every later request carries the key
  C->>W: atelier auth logout
  W->>W: Forget the key and close its connections
```

This is the authorization code flow with PKCE, which [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252) describes for programs on your machine. Another program that catches the code cannot use it without the secret.

It does not work if the CLI and the browser are on different machines, for example over SSH or in a container. The CLI then prints a short code and an address, and you enter the code in a browser that is signed in ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628)). Somebody could send you such a code and hope that you enter it. So the page shows where the request comes from, guesses are limited, and this way is only used if the first one is not possible.

| Command | What it does |
| --- | --- |
| `atelier auth login` | Asks for access, as above. On another machine, it gets the public address of the web app |
| `atelier auth status` | Shows the web app, whose access it is, since when, and whether it still works |
| `atelier auth logout` | Ends the access in the web app and deletes the key. If the web app does not run, it deletes the key and says that you still have to end the access in the browser |

### One access for a machine

[[hyperagentic:question:q-auth-3-agents]]

The key of the owner works for each web app that the owner runs on this machine. So a new Git worktree needs no new `atelier auth login`, and only its browser needs a code. A container has its own password store and counts as another machine.

### Which parts of OAuth

| Option | For | Against |
| --- | --- | --- |
| A small part of OAuth, built into the web app | The risks of these steps are known and written down, and the messages have a fixed form | More to build than a form of our own |
| A complete OAuth server, with registration of other programs | Other programs could connect too | Nobody asked for it, and each part can have mistakes |
| A pairing of our own, without OAuth | The least code | We would have to find the attacks ourselves that the standards already cover |

The first one is enough. It has one known program, the CLI, and the two ways above. It follows the current draft of [OAuth 2.1](https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/) (not an RFC yet), the security advice in [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700), and [RFC 7009](https://www.rfc-editor.org/rfc/rfc7009) for logging out.

### The key

- It is a random value without any content. The web app saves only a hash of it.
- The web app looks it up for each request, so ending the access works at once, also for a listener, a controller, and other open connections.
- It ends after 30 days without use. There is no second key that renews it. Several commands, a listener, and a controller run at the same time, and they would get in each other's way when each renews it.
- It is sent in a header and never in an address, because addresses end up in logs.
- The CLI saves it in the password store of your system. Where there is none, you make a key in the browser and set it as an environment variable, as with the keys for models.
- Before the CLI sends it, it checks that it talks to a web app for which the key was made. For the key of the owner, that is each web app of the owner on this machine. Today it trusts the address in `.atelier/.local/web-app.json` if the program there names the right folder. A cloned project could bring such a file, or another program could take the port.

## Reaching it from other machines

[[hyperagentic:question:q-auth-5-remote]]

[[hyperagentic:question:q-auth-4-encryption]]

```mermaid
flowchart LR
  P[Browsers and CLIs on other machines] -->|HTTPS and WSS| X[Proxy with the certificate]
  X -->|HTTP| W[Atelier]
  L[Browser and commands on the same machine] -->|HTTP on 127.0.0.1| W
```

Atelier has no option for a certificate. You start it with the public address, such as `https://atelier.example.com`. To support a secure connection, it does this:

- It accepts requests for the public address, and for `localhost` and `127.0.0.1` as today, and refuses other values of `Host` and `Origin`, also for WebSockets. Commands on the machine use `127.0.0.1`. A browser that comes through `localhost` is sent on to `127.0.0.1`, and all links use that. `localhost` can also mean `[::1]`, where another program can listen on the same port while Atelier runs.
- It uses the public address in links, for signing in, and for `atelier auth login`, and never takes it from a request.
- It refuses a public address without `https`. It needs a name of its own and not a path such as `example.com/atelier`, because the browser code uses addresses such as `/api/` and `/assets/`.
- It treats a request from `127.0.0.1` like any other. With a proxy on the same machine, all requests come from there.
- It limits wrong tries for each code and not for each sender, so it does not have to believe what the proxy says about the sender.

The proxy has to pass on WebSockets and the original `Host`, and must not cut off long requests. The guide gets an example for one proxy.

### Where Atelier listens

The part between the proxy and Atelier is not encrypted, and codes and keys go through it. So it matters where the proxy runs:

| Proxy | Atelier listens on | What you have to know |
| --- | --- | --- |
| On the same machine | `127.0.0.1`, the default | Nothing leaves the machine. Tailscale Serve works this way too |
| In a container next to Atelier | The address in the network of the containers | Other containers in this network could read along if they take over the network. Do not publish the port of Atelier |
| On another machine | A private address that you name | Everybody on the way can read along, unless a tunnel such as WireGuard or SSH encrypts it |

Atelier listens on more than `127.0.0.1` only if you name the address and give it a public address. It keeps listening on `127.0.0.1` for the commands on the machine. It cannot see whether the way to the proxy is private, so it says at the start that this part is not encrypted. A browser that opens the private address directly is refused, so nobody types a code there by mistake.

### The CLI on another machine

It can read and change the workspace, listen, and finish tasks. These limits stay:

- Atelier compares the project files on its own machine. It cannot list what an agent changed in another copy of the project.
- The CLI has to have the same version as the web app, as today.
- The controller stays on the machine of the web app, because its agents work on the files there.
- Signing in to an MCP server under **Connections** returns to an address on the controller's machine, so it cannot finish in a browser on another device.

## What this protects

| Who tries | Today | With the login |
| --- | --- | --- |
| Another website in your browser | Refused | Refused |
| Another device in the network | Cannot connect | Needs a login |
| Somebody who reaches the port through a tunnel or a proxy | Counts as you | Needs a login |
| Another user account on the machine | Counts as you | Needs a login |
| An agent in a sandbox that may reach the port | Counts as you | Needs a login. An extension that it writes does not run before the owner allows it. If it can write to `.atelier/`, it can still change the files there |
| An agent in a sandbox that may run `atelier` outside of it | Counts as you | Gets the rights of the CLI. The same is true for its extensions and for the files in `.atelier/` |
| An agent with a shell and your rights, without a sandbox | Counts as you | Gets the rights of the CLI, and can take more: it can read the terminal, the password store, and your browser, or change files directly |
| A person who may only comment | Not possible | Can read the pages, records, and comments, and write comments. Sees what agents do only if the owner allows it |
| A person who may decide and send work | Not possible | Can run commands on the machine of the owner through an agent with a shell |

The login protects the web app and not the files. Somebody who can write to `.atelier/` can save an accepted decision or a signal there, and the web app reads it. A built-in agent with a shell then carries it out, outside any sandbox. A sandbox usually lets an agent write in the whole project, so the guides tell you to forbid writing to `.atelier/` where the sandbox can do that. Commands still work, because the web app writes the files.

The same is true for the skills and MCP servers of the project. Trust is saved once and is not asked again when they change, so in a trusted project an agent that can write there can add a program that the controller later starts. Today they are in `.pi/` and `.agents/skills/`. Once [built-in agents load only from `.atelier/agents/`](/initiatives/software-atelier/views/decisions#record-built-in-agents-load-only-from-the-directory), forbidding to write to `.atelier/` covers them. It does not cover what built-in agents follow or run in the rest of the project, such as `AGENTS.md` or a script. `SECURITY.md` and the guides say this too.

This, and the rows about an agent without a sandbox and about a person who may send work, stay true with any login. `SECURITY.md` has to say so.

## What changes for what exists

| Part | What it needs |
| --- | --- |
| Commands and listeners | A key. After the update, each one stops once and names `atelier auth login`. A listener waits until you have done it |
| Agents in a sandbox | The rule for `atelier` stays, without `serve`, `controller`, and `recovery`. The password store is then reachable too, because the command runs outside. If you let the sandbox connect instead of adding the rule, the command stays inside and may not reach the password store. It then needs the key in an environment variable |
| Agents in a container | They can connect now, through the public address and with an access of their own |
| Controller | The key of the CLI. Built-in agents reach Atelier through it and get no key, but one with a shell can call the CLI |
| Restarts and `--self-dev` | Logins are saved, so a restart does not sign you out. With `--self-dev`, a change under `src/` reloads in open tabs, so an agent that works on Atelier itself can also act as you |
| `init` and `recovery activate` | No key, because they work on the files without the web app. But they load the extensions of the workspace today, and have to stop that like other commands |
| Routes of extensions | Core checks the login before their code runs. An extension cannot open a route to everybody |
| Code of extensions and Playbooks in the browser | It calls `fetch` itself today, for example in `questions.tsx`, so Core has to add the login to these calls. The page loads the code of extensions with `import` (`src/infrastructure/web-ui/main.tsx`), which cannot send a header, so this has to work in another way. Without a login, a browser gets only the files of Atelier itself |
| `GET /api/web-app` | Without a login, it says only what the CLI needs to find the right web app |
| `atelier export` | The website has no login and contains no keys. The command needs a key, like others. In a CI job, nobody can agree in a browser, so the job sets a key of its own for the web app and the CLI, which only works for this run and has only the rights of the CLI. A job for a workspace with extensions also has to allow them with an option of `serve`. An agent must not start `serve`, so this gives it nothing |

The browser must not simply keep its login in a cookie. A browser sends the cookies of `127.0.0.1` to every port ([RFC 6265, section 8.5](https://www.rfc-editor.org/rfc/rfc6265#section-8.5)). If an agent starts a development server on port 3000 and you open it, that server would get your login for Atelier. The browser code can keep it in the storage of its own address, which other ports cannot read, and send it in a header.

The port is part of that address. If Atelier starts on another port, because 4173 is taken, the browser needs a new code. And if another program takes the port while Atelier does not run, it can use the login of a browser that opens the page. `--port` prevents the first, and the second stays a risk. If you type `localhost` yourself, another program can answer on `[::1]`. It cannot read the login, but it can show a false page for signing in.

There is no option that turns the login off, also not for `127.0.0.1`. The local programs are the reason to build it.

## Documentation

When authentication works, the same plan updates `SECURITY.md`, `README.md`, the user documentation, `docs/maintainers/how-to/run-atelier-while-working-on-it.md`, and the instructions for agents. The last two let agents start the web app today. The warnings about local use, other user accounts, and tunnels go away. Those about agents and extensions stay, because they are still true. New ones say what somebody can do who may send work to agents, and that the part behind the proxy is not encrypted.

## Gaps in 0.4.0 to fix

These exist in the released version and do not wait for the login. They matter when an agent runs in a sandbox and a rule from the guide lets its `atelier` commands run outside of it.

| Gap | Fix |
| --- | --- |
| A command that finds no web app runs the extension code of the workspace that it names | Commands no longer run code of extensions themselves |
| The guide describes rules for `bun run atelier` and `bunx software-atelier`, which run what the project contains | Remove the two rules, or name the risk |
| The rule for `atelier` also allows `serve`, `controller`, and `recovery` | The guide leaves these out |
| Trust is not asked again when `.pi/mcp.json` changes | Say so in `SECURITY.md` and the guide |

After the fix:

- Tell in the release notes that whoever copied the old rules into the settings of their agent has to change them, because an upgrade does not.
- Change `docs/user/how-to/run-agents.md`, `SECURITY.md`, and the instructions for agents, which let agents start the web app today.
- Check the rules of this repository, which uses `bun run atelier` itself.
- Remove this section, and correct the parts of this page that describe the gaps as open.

## Does it need a model?

Yes. Before somebody can build it, a page has to say:

- which kinds of access there are, what each one may do, and how it starts and ends
- how Core tells a Playbook who made a change, so that approvals build on the login
- how the CLI recognizes the right web app before it sends its key, and which one it uses on another machine, where the project may be missing or have a web app of its own
- where the browser keeps its login, and how it opens a WebSocket and loads the code of extensions with it, because browsers cannot add a header there
- how the owner still gets a code while strangers ask for many
- where people, logins, and hashes are saved when the owner runs several web apps
- which listeners get a task with **Auto** when several people have agents, because the agent of another person works in another copy of the project
- how Atelier makes sure that the code of an extension that it runs is the code that the owner allowed
