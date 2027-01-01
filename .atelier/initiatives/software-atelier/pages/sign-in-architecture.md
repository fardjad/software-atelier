---
slug: sign-in-architecture
type: c4-architecture
phase: model
order: 40
dependsOn:
  - solution-sign-in
title: "Sign-in: parts and flows"
summary: The processes, where each secret lives, and what happens at sign-in, on
  a request, and when an agent works.
updatedAt: 2027-01-01T01:08:48.175Z
---

This page shows which processes take part in [How you and the CLI sign in](page:solution-sign-in), where each secret lives, and what happens at runtime. The data is in [keys, people, and permissions](page:sign-in-model), and the code in [code layout](page:sign-in-code-layout). All of it is built.

## Containers

```mermaid
flowchart LR
  subgraph clients["Clients"]
    B["Browser"]
    C["CLI and listener"]
    P["Your program"]
    CT["Controller"]
    A["Agent instance"]
  end
  PX["Proxy (only from<br/>other machines)"]
  S["<b>serve</b><br/>one gate for every request"]
  R[("Key registry<br/>~/.config/atelier")]
  KS[("Password store")]
  W[(".atelier workspace")]
  B -- browser key --> S
  C -- CLI key --> S
  P -- program key --> S
  CT -- controller key and role tokens --> S
  A -- tool calls, never a token --> CT
  B -. https .-> PX -.-> S
  S --> R
  S -- reads signing key --> KS
  C -- reads its login --> KS
  CT -- reads its key --> KS
  S --> W
```

| Place | Holds | Who reads it |
| --- | --- | --- |
| Password store | The private half of the signing key, one login of the CLI for each web app, one controller key for each workspace | `serve` reads only the signing key. Each client reads its own login |
| Key registry, in `~/.config/atelier/` | People, keys, unused links, admins, and what this machine allowed | Only `serve` writes it |
| `.atelier/` | Content, role lists, tasks with their senders, names of actors. No key and no link | `serve`, and anybody who can read the files |
| Browser `localStorage` | One browser key for each workspace | The web app at that address |

Without a password store, `ATELIER_SIGNING_KEY` holds the signing key, a CLI login is in a file that only your user can read, and environment variables win over it and hold a controller key. `ATELIER_KEY` always needs `ATELIER_PUBLIC_KEY` next to it, so that the CLI can check the web app before it sends the key. Only the web app of the same folder on this machine is known without it.

## Checking a request

```mermaid
flowchart TD
  Q["Request to /api"] --> H{"Host and Origin accepted?"}
  H -- no --> X["Refused"]
  H -- yes --> PUB{"Public route?"}
  PUB -- yes --> OK["Run it"]
  PUB -- no --> SIG{"Signature valid, not expired,<br/>key in the registry and not ended,<br/>for this workspace?"}
  SIG -- "no" --> RT{"Role token of a controller key<br/>that still works?"}
  RT -- no --> U["401: log in"]
  RT -- yes --> M
  SIG -- yes --> M{"May this actor do what<br/>the route needs?"}
  M -- no --> F["403: names the permission"]
  M -- yes --> RUN["Run it as this actor"]
```

The token is a JWT signed with Ed25519. Its claims are `sub`, `name`, `kind`, `role` (roles only), `jti`, `iat`, and `exp`. A role token also has `initiative` and `controllerKeyId`; it is limited to that initiative and ends with that key, and it is the one token that is not listed in the registry. It carries no permissions, so a change to them counts at the next request. Open WebSockets and waiting `listen` calls are checked again when the registry changes. A browser can't set headers on a WebSocket, so it sends its key as the first message, and nothing else is accepted before it.

If nobody can tell whether a key still counts, because the SSO extension gives no answer, the answer is 503 and not 401 or 403, so the client tries again and keeps its key.

The public routes are Atelier's own web files, the route that swaps a sign-in code for a key, making and fetching an access request, the start and callback routes of SSO, and `GET /api/web-app`.

## Signing in a browser and the CLI

```mermaid
sequenceDiagram
  actor U as You
  participant B as Browser
  participant S as serve
  participant C as CLI
  S->>U: Sign-in link, works once
  U->>B: Open the link and click
  B->>S: Swap the code
  S-->>B: Browser key
  U->>B: Make a CLI key
  B->>S: Ask for it
  S-->>B: Key and public half of the signing key
  U->>C: atelier auth login with both
  C->>S: Random number
  S-->>C: Signed: number, address, workspace
  C->>S: Request with the key
  S-->>C: Allowed or refused
```

The CLI sends its key only after the web app proved that it holds the signing key. The signed text starts with `atelier-web-app-proof:v1`, and a token starts with `eyJ`, so a proof can never pass as a token. `serve` signs only an address of its own with its port, never the `Host` that a request names. The controller checks the web app in the same way.

The CLI saves each login under the signing key and workspace, and saves which folder uses which login, in a project together with its random id, which it saves if it is missing. It no longer has to send the path of its folder to name the workspace, because the key already belongs to one. That also works from another machine.

## Two walkthroughs

### You, the first time

Nobody is in the key registry yet, and you have no signing key.

1. You start the web app with `atelier serve`. It makes the signing key and puts it in your password store.
2. It finds no browser key of yours, so it prints a sign-in link that lasts 10 minutes.
3. You open the link, click, and enter your name. You are an admin, because the link came from `serve`.
4. To connect your agent, you make a CLI key in the browser and run `atelier auth login`.
5. Your agent listens and works, as [below](#your-own-agent-such-as-claude-code).

### You let Ann in

```mermaid
sequenceDiagram
  actor Y as You (admin)
  participant S as serve
  actor N as Ann
  Y->>S: Invite Ann, with permissions
  S-->>Y: A link that lasts one day
  Y->>N: Send it privately
  N->>S: Open it and click
  S-->>N: A browser key of her own
  N->>S: Make a CLI key
  S-->>N: Key for her agent
```

1. Ann has to reach your web app. From another machine, that needs a public address with `https` through a proxy, and `serve` started with it. Atelier does not set up the proxy.
2. In **Keys and people**, you add Ann: her name, her permission sets (read and comment unless you choose more; for her own agent to take work she also needs "Decide and send work", because a private agent takes only work that she may send; `take-work` alone is enough for an agent that she shares), anything you block, and if you want, which initiatives and until when.
3. You get a link and send it to her. Whoever opens it first is Ann, so send it where only she reads it.
4. Ann opens it and clicks. Her browser now has its own key.
5. For her agent, she makes a CLI key herself and runs `atelier auth login` on her machine, with the public address. The agent never does more than Ann may.

You can change her permissions or end her keys at any time, and it counts at her next request. Built-in agents and your shared agents run on your machine, with your files, so give `send-work` only to somebody you trust with them. Her own agent runs on hers.

### The same, with only an agent

[An agent may start the web app](/initiatives/software-atelier/views/decisions#record-an-agent-may-start-the-web-app-and-signing-in-needs-no-terminal), so this works. You type in the chat and in the browser, never in a terminal.

#### You, the first time

```mermaid
sequenceDiagram
  actor Y as You
  participant C as Claude
  participant S as serve
  participant B as Your browser
  Y->>C: Open Atelier
  C->>Y: May I run atelier serve?
  C->>S: Start
  S->>B: Open the sign-in link
  Y->>B: Click, enter your name
  C->>S: atelier auth request
  S-->>C: A code, such as KX4P
  C-->>Y: Type KX4P under Keys
  Y->>B: Type the code, click Allow
  S-->>C: The CLI key, into the password store
```

1. You say "open Atelier", and allow the command that Claude asks about.
2. Your browser opens. You click and enter your name, and you are an admin. Claude never sees the link.
3. Claude asks for access and tells you a code.
4. You type the code into the web app and click **Allow**. Claude never sees the key.
5. Claude listens and works.

The web app runs as a command of your Claude session. If it ends with the session, you say "open Atelier" again, and both logins still work.

#### You let Ann in

1. You ask Claude to start the web app with your public address. The proxy with `https` is still something that you, or Claude with your permission, set up outside Atelier.
2. In **Keys and people**, you add Ann and send her the link privately. This is all in your browser.
3. Ann opens the link and clicks. Her browser is signed in.
4. Ann tells her own Claude "connect to Atelier at this address", in her copy of the project.
5. Her Claude asks her, runs `atelier auth request-from` with the address, and tells her a code.
6. She types the code into the web app and clicks **Allow**. Her agent now has a key that never does more than she may.

The link opens only on your machine unless `serve` was started with the public address, and the dialog with the link says so.

Ann starts no web app: she uses yours. Both of you need Atelier installed, which an agent can do when you ask it.

## Your own agent, such as Claude Code

You sign it in once for each workspace, and again in each new worktree:

1. In the browser, make a key for the CLI. You can take permissions away in the same dialog.
2. In your terminal, run `atelier auth login` with the address of the web app, the key, and the public half of the signing key. You do this, not the agent. Without a terminal, the agent runs `atelier auth request` instead, or `atelier auth request-from` with the address if the web app is elsewhere, and you [type its code into the browser](#the-same-with-only-an-agent).

After that the agent works as it does today:

```mermaid
sequenceDiagram
  participant A as Claude Code
  participant C as atelier CLI
  participant S as serve
  A->>C: atelier listen --agent claude-code
  C->>S: Prove that you are this web app
  S-->>C: Proof
  C->>S: Ask for work, with the CLI key
  S-->>C: A task and its claim
  A->>C: atelier page patch, then finish
  C->>S: Each command with the key
  S-->>C: Allowed, or names the permission that is missing
```

| What differs from today | Detail |
| --- | --- |
| No login, or a key that ended | The command changes nothing and says how to log in. The agent asks for access, and you allow it |
| Sandbox rule | Lets `atelier` run outside, also `auth request`. `serve`, `controller`, `auth request-from`, and `export` ask you each time. `recovery`, `auth login`, and `auth logout` are forbidden |
| What it may do | By default all that you may do and a CLI can have, including changing pages and sending work |
| What it can't do | Accept or answer in your name, get admin rights, or make keys. An approval that it reports stays marked as reported |
| Sending work while on a task | It names the task with `--task <id>` or `ATELIER_TASK`, and the task's sender has to be allowed too |
| Who it shows as | Your agent, such as "Claude Code (you)", with the name from `--agent` marked as not checked |
| Who can send it work | Only you, also not an admin, or anybody with `send-work` if it listens with `--shared` |

All agents and terminals on your machine share this login, so limiting the key limits all of them. On another machine or in a container, the agent connects through the public address with a key of its own, which it keeps in a file that only your user can read if there is no password store.

## A built-in agent at work

```mermaid
sequenceDiagram
  participant A as Agent
  participant C as Controller
  participant S as serve
  C->>S: Controller key, I run hyperagentic.editor
  S-->>C: Short-lived token for the role
  A->>C: Call a tool
  C->>S: The call, with the token
  S->>S: Check the lists of the role
  S-->>C: Allowed or refused
  C-->>A: Result
  A->>C: Run a shell command
  C->>S: May this role use its shell now?
  S-->>C: Only if no CLI key of an admin may do more
  C-->>A: Runs it, or says why not
```

The token stays in the controller. The controller removes the signing key and all Atelier keys from the environment of the agent.

## Export in CI

`atelier serve --export <dir>` writes the static site and stops. It opens no port, reads no signing key, and needs no key. With `--allow-extensions`, it runs the workspace's extensions for this export only.
