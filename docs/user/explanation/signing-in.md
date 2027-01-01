# How signing in works

Atelier can do much on your machine: it starts agents that run commands, and it loads extensions. So it has to know who asks for something. This page explains how it finds out, why it works this way, and what it cannot protect you from. To do something, see [Sign in](../how-to/sign-in.md) and [Manage keys and people](../how-to/manage-keys-and-people.md). To look something up, see [Permissions and keys](../reference/permissions-and-keys.md).

## A program on your own machine needs a login too

Atelier listens only on your own machine, but that does not mean that only you can reach it. Other users of the machine can, and so can an agent in a sandbox, a container, or a page of a website that you open. Before there was a login, each of them could send work to an agent with a shell, and so run commands as you.

A password would not help much. You would have to give it to each agent and each script, and then you could not tell them apart or take it back from only one of them. So each browser, command line, and program has a **key** of its own. You see all of them in a list, each can do less than you, and you can end one without the others.

## From a link to a key

```mermaid
sequenceDiagram
  accTitle: How a browser and an agent get their keys
  accDescr: serve gives you a link with a code. The browser swaps the code for a key. An agent asks for access and shows you another code, which you type in the signed-in browser. Then the agent's command gets a key of its own.
  participant You
  participant Browser
  participant App as Web app (serve)
  participant Agent as Agent (command line)

  App->>You: A link, in the terminal or in your browser
  You->>Browser: Open it, and choose Sign in
  Browser->>App: The code from the link
  App-->>Browser: A key
  Agent->>App: atelier auth request
  App-->>Agent: A code to show
  Agent->>You: "Type BCDF-GHJK"
  You->>Browser: Type it at /allow, and choose Allow
  App-->>Agent: A key of its own
```

Everything starts at `atelier serve`. Whoever can start it controls the machine anyway, so its link makes an admin. That is also why you can never lock yourself out.

A link and a code work once and for a short time. The key never appears in a link or in the chat with an agent, where somebody could find it later.

The code for an agent goes the other way: the agent shows it, and you type it where you are signed in. So an agent gets a key only if you act, and it never sees something that would make it an admin. The one thing to watch for is somebody who asks you to type a code that you did not request.

## Who a request is from

A key belongs to one person, and a person can be in several workspaces of one machine with different permissions in each. For each request, Atelier asks three things:

1. **Does the key work here?** It has to be signed with the signing key of this machine, belong to this workspace, and not be ended.
2. **What may its person do?** This is looked up each time and is not in the key, so a change counts at once.
3. **What may the key do?** A key can only take away from what its person may do, and never add to it.

There is one role above the permissions, the admin, and only their browser has it. A command line of an admin has no admin rights, because agents use it. If an agent could invite people or allow an extension, a text in a file that it reads could make it do that.

For the same reason, only what somebody writes in a browser counts as said by a person. An agent can write a comment that says "I approve this", but it cannot approve a decision with it. An agent of yours can report what you said in its own chat. Atelier cannot check that, so it marks the decision, and you confirm it in the browser.

## Work keeps its sender

Agents pass work on. You start a grilling, its first round leads to a second one, and that one to a correction. Each of these tasks keeps who sent the first one. Atelier checks the sender again when an agent takes a task, so after you remove somebody, nothing that they started goes on by itself. It waits until somebody else looks at it and sends it.

Built-in agents run with the rights of whoever started the controller, and not of whoever sent the work. So each role has permissions of its own. They limit what the agent does in Atelier, and not what its shell does on the machine.

An agent that you run yourself is yours: it uses your key, your files, and your logins elsewhere. So only you can send it work, unless you share it. An admin cannot send work to your private agent either, because that would be the same as using your machine. But an admin can make a link in your name and sign in as you, and then also send work to your private agents. Atelier shows this link in your list while nobody has used it, and the new browser after that. You can end both.

## SSO comes from an extension

SSO lets people sign in with an account that they have already, for example at their company. Each provider works in another way, so Atelier contains no code for any of them:

| Atelier                                              | The extension                                            |
| ---------------------------------------------------- | -------------------------------------------------------- |
| Gives out keys, ends them, and checks each request   | Sends the browser to the provider, and checks its answer |
| Keeps the name and the id that the extension returns | Says who somebody is                                     |
| Lets an admin turn single permissions off            | Says what they may do, and whether they are an admin     |

Atelier keeps this apart from the people that an admin named, so that a mistake in one does not open the other:

- **Named admins do not depend on the extension.** If its provider is down or its code is broken, they still get in with a link and can turn it off.
- **While SSO is on, it alone lets everybody else in.** Otherwise a link from before would still work for somebody who left the company.
- **An admin can only take away from what the extension gives.** To give more, change it at the provider, so that one place says who has access.
- **No answer is not a no.** If the extension does not answer, people wait and keep their keys. If it says no, their keys stop, and their work waits for somebody else to send it. If it says yes again later, keys that did not end in the meantime work again.

## The web app shows who it is, too

A key is worth something to whoever gets it. Another program could listen on the port of Atelier while it does not run, and collect keys. So before a command sends its key, the web app has to sign a random text with the signing key. A command that gets no right answer sends nothing.

A browser cannot do this check by itself. For it, Atelier listens on both addresses that `localhost` can mean, so that no other program takes the second one.

## What the login cannot protect

- **The files.** Whoever can write in `.atelier/` can change everything there without a key. [Forbid your agent to write there](../how-to/run-agents.md#keep-an-agent-out-of-the-files-of-the-workspace).
- **You from programs that run as you.** An agent without a sandbox can read your password store and your browser, or click **Allow** itself. The login keeps it from doing something by mistake, and not from doing it on purpose.
- **The machine from people who may send work.** An agent with a shell runs what they ask for with your rights, also outside the initiative to which you limited them. Invite only people whom you would let use this machine.
- **What a stolen key already did.** You can end the key and [see what was done with it](../how-to/manage-keys-and-people.md#see-who-did-what).

[The security policy](../../../SECURITY.md) lists who can do what in each case.
