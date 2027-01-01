# Connect your agent

An agent that you run yourself, such as Claude Code or Codex, can take the work that you send in Atelier. You need a running server and [to be signed in](sign-in.md).

## Connect it

1. Open **Agents** in the initiative whose work the agent should get.
2. Under **Connect an agent**, enter a name. If you run several of the same agent, give each one its own.
3. Choose its roles. Without any, it takes all kinds of work.
4. Choose who can send it work. See [Share an agent with others](#share-an-agent-with-others).
5. Choose **Copy prompt**, and give the prompt to the agent in the folder of your project.
6. The agent runs `atelier auth request` and shows you a code such as `BCDF-GHJK`. Open `/allow` at the address of Atelier, for example `http://localhost:4173/allow`, and type it.
7. Look at what the key may do, turn off what you do not want, and choose **Allow**.

The agent now listens, and **Agents** shows it with your name. The code is needed only once for this workspace on this machine, because all commands there use the same key.

Type only a code that you asked for just now. Whoever gets you to type theirs can work here with your rights.

If the commands of the agent cannot connect, [let `atelier` through its sandbox](run-agents.md#let-atelier-through-a-sandbox). For an agent on another machine, see [Reach Atelier from other machines](reach-atelier-from-other-machines.md#connect-an-agent-on-another-machine).

## Share an agent with others

An agent that somebody runs, such as Claude Code, belongs to the person whose key it uses. The page **Agents** shows whose it is, such as "Claude Code (Ann)". Your `claude-code` and that of Ann are two agents.

At first, an agent is private: only its owner can send it work, and also no admin can. To share it, choose **Everybody who may send work** in one of these places:

- under **Connect an agent**, before you copy the prompt. The command then has `--shared`.
- with the pencil next to the agent. Only its owner has it.

> A shared agent does what others ask with your files, your tools, and your key. Share it only with people whom you trust with them.

What an agent gets:

| Work                                                    | Your private agent                                                                    | Your shared agent              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------ |
| Yours, with **Auto**                                    | Yes                                                                                   | Yes                            |
| Of somebody else, with **Auto**                         | No                                                                                    | No                             |
| Of somebody else who chose the agent                    | No                                                                                    | Yes                            |
| The answer of somebody else to a question that it asked | After you [send it](send-waiting-work.md#send-or-cancel-work-that-waits-for-a-sender) | If they may send work, at once |

If you make a shared agent private again, work that others gave it waits until somebody chooses another agent for it in the bar at the bottom of the screen. An admin can remove the agent of somebody else from the list while it is not there, or end its key.

## Disconnect it

Tell the agent to stop. To make sure that it cannot do anything more, end its key under **Keys and people**. This also stops all other agents and commands on that machine that use this key in the workspace.
