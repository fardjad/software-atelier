# Run built-in agents

Atelier has agents of its own that work on your comments, decisions, and plans. Each one runs a role, such as the editor. You need a key for a model service, such as [OpenRouter](https://openrouter.ai/). Using models costs money, which you pay to that service. If you turn off shell commands for a role, it needs [ripgrep](https://github.com/BurntSushi/ripgrep) and [fd](https://github.com/sharkdp/fd) on your computer to search files.

You can still use your own coding agent, also together with the built-in ones. See [Use your own agents](#use-your-own-agents).

## Start the agents

1. Start the web app in your project with `atelier serve`.
2. Open **Agents** in the sidebar. It shows the command that starts the controller for the open initiative, such as `atelier controller --initiative payment-api`. Run it in a second terminal and leave it running.
3. Open **Agents > Connections** and enter your key. OpenRouter has a separate address for the EU. Atelier keeps the key in the password store of your system.
4. Open **Agents > Settings** and choose a model for each role that you want to use. The list shows the price for a million tokens of input and output, and the score for intelligence. Below your choice, you also see the price for large requests, and whether the service keeps prompts. A role without a model does nothing, and its tasks wait. **Agents > Instances** says so too.

The controller finds the web app for its workspace, even if Atelier is also running in another project or Git worktree. If you selected a workspace with `atelier serve --workspace <dir>`, pass the same `--workspace <dir>` to `atelier controller`. The controller waits if the web app is not running. Use `--port <n>` only to connect to a specific local port instead of looking up the workspace's web app.

Then write a comment on a page and send it. Under **Agents**, you see who works on it, and the result appears at your comment. If you press Ctrl+C in the terminal of the controller, unfinished tasks are available again.

## Choose a role or an agent

A role is the setup for one kind of work, with its own instructions, model, tools, and limits. Core has the assistant, and the embedded Playbook adds the others. Another Playbook can have other roles.

| Role        | Work                                                          |
| ----------- | ------------------------------------------------------------- |
| Assistant   | Chat, questions about the project, and small mixed tasks      |
| Architect   | Decisions, grilling, design, and plans                        |
| Researcher  | Finds things out in sources, logs, and code, and reports back |
| Editor      | Simple comments, applying decisions, and documentation        |
| Engineer    | Hard code steps that need design along the way                |
| Implementer | Clear code steps with a known approach                        |
| Reviewer    | Plans, risky code, and contradictions between pages           |

With **Auto**, comments go to the editor, comments about Atelier itself to the implementer, and each step of a plan to the role that it names. You can choose another role or one of your own agents wherever you send something: for a comment, a plan step or a whole plan, a grilling, an answer, and next to the buttons that send work. If you chose one that is not there, the task waits for it, and you can give it to another one while it waits. If one of your own agents asked a question, your answer goes to your own agents, also while built-in agents run. If you have several, choose one next to the answer. For questions of built-in agents, the editor records an answer that only selects an option. The architect gets answers in your own words.

The reviewer works on plan steps with the role `reviewer`, checks a page at the end of a grilling, and does what you send to it yourself. Agents add such a step after risky or larger code changes. If a plan changes code without one, its page says so, and you can still execute it.

A strong model helps the architect and the engineer most. The researcher reads a lot and answers briefly, so a cheap model saves the most there.

Every request sends everything that the instance remembers. Each role has a **Max context tokens** setting (default `400,000`, or earlier if the model holds less) that controls both when Pi replaces the older part of the context with a summary and when an idle instance stops reusing its warm context.

## Use your own agents

An agent that you run yourself, such as Claude Code, works for one initiative. Open **Agents** in this initiative, give the agent a name under **Connect an agent**, choose its roles, copy the prompt, and give it to the agent in the folder of your project.

The prompt tells it to read the instructions of Atelier and to start a listener:

```bash
atelier listen --agent claude-code --name "Claude Code" --initiative <id> --once
```

The listener and the other commands of the agent work through the web app, so keep `atelier serve` running. While it does not run, the listener waits for it. After an update of Atelier, a listener that runs the old code ends and says to start it again. It then appears in every menu of this initiative that chooses an agent, and under **Agents**. For another initiative, connect it again with the prompt from there. There you also see whether it is listening, working, or not there. Give each session its own name if you run several of the same agent at once, such as `claude-1` and `claude-2`. Sessions with one name count as one agent, so they do not wait for each other and can change the same files.

The pencil next to an agent changes its name and its roles. This applies at once, and the agent does not have to connect again.

Agents that are not there can be removed from the list, and they come back when they listen again.

Such an agent takes all roles, unless its listener lists some. This one only gets reviews and research with **Auto**:

```bash
atelier listen --agent critic --role reviewer --role researcher --initiative <id> --once
```

With **Auto**, Atelier uses a role that runs first, and your own agents get the rest. To give your own agent more, choose it when you send something. Atelier does not know the model or the cost of your own agents.

## Let `atelier` through a sandbox

The commands that your agent runs, including its listener, connect to the web app on `localhost`. Some agents run commands in a sandbox that blocks this. The command then says that it cannot connect, although the web app runs, and a listener waits.

- Codex turns network access off in its `workspace-write` sandbox unless you enable it, which can block the connection to `localhost` as well. Add this to its rules:

  ```python
  prefix_rule(pattern = ["atelier"], decision = "allow")
  ```

- Claude Code with sandboxing on gives a command its own `localhost` on Linux, and does not let it connect on macOS. Add `atelier *` to `sandbox.excludedCommands` in its settings.

Such a rule lets every `atelier` command run outside the sandbox. Write it for the way your agent calls Atelier: `bunx software-atelier` and `bun run atelier` need rules of their own. The instructions for agents say to run `atelier` on its own, because some calls stay in the sandbox despite the rule:

- In Codex, a call with a redirection, a substitution, a variable, or a wildcard is not split into its commands, so the rule does not match it. A heredoc is a redirection.
- In Claude Code, a call can stay sandboxed if it has a `cd` anywhere, names `atelier` with its full path, has a redirection or a substitution, or also runs a command that no entry covers, such as `| tee`.

In Claude Code, an excluded command still goes through your permission rules and permission mode, so it can ask you before it runs.

Instead of a rule, you can let the sandbox connect, with `network_access = true` in Codex, or with `sandbox.network.allowLocalBinding` in Claude Code on macOS. The command then stays in the sandbox, but this opens more than Atelier. The agent can then also call the web app in the way the browser does, and those calls count as yours. It could, for example, accept a decision or answer a question as you.

An agent in a container or a virtual machine that has its own `localhost` cannot reach the web app, and no rule changes that. The web app listens only on `127.0.0.1`, and only accepts requests addressed to `localhost`. Run the agent where the web app runs, or let the two share `localhost`.

## Work with an agent

- Open an instance to see its console, and type to it. A message changes what it is doing, and Alt+Enter sends one for afterwards. Esc stops it.
- An agent asks you if it needs a decision. Answer in its console or on the page with the open questions.
- Reply to a comment to continue its thread.
- Set a limit for each task in the settings of a role, and one for each day under **Costs**.

## Add instructions, skills, and MCP servers

Agents follow the `AGENTS.md` of your project. You can add instructions for one role in its settings. The instructions that it already has are shown there as well, and they cannot be changed.

Skills and MCP servers come from the same files as for [Pi](https://github.com/earendil-works/pi). Turn off what a role does not need, in its settings or for several roles at once:

```bash
atelier role tools
atelier role set-tools editor,researcher --disable "mcp:wiki/delete_*"
```

If a project brings its own, the controller asks once whether you trust it. After you changed these files, reload the agents.

[Extensions of Pi](../reference/built-in-agents.md#extensions-of-pi), such as RTK, can run any code. All are off until you turn one on for a role, which only counts for you:

```bash
atelier role set-tools implementer --enable extension:rtk.ts
```

## Grill a page

Grilling finds out what is unclear or wrong in a page before anyone builds it. It works for every page, and it is most useful for a plan.

1. Click **Grill** at the top of a page, or in its menu in the sidebar.
2. Choose how many rounds there can be, which agent asks and corrects, and which one checks with fresh eyes. You can also say what to look at.
3. Answer the questions of the round. The top of the page links to them. The next round starts when all of them have an answer.

With **Auto**, the architect does the rounds. It corrects what is clearly wrong and asks you about real choices. When it finds nothing more, the reviewer reads the page without knowing the earlier rounds. If it finds something, there is another round. If it finds nothing, the page is clear. If it only finds small points, such as a missing row that nobody would trip over, the architect corrects them, and the page is clear without another check. If you choose the same agent of your own for both, it gives the last check to a subagent that has not seen the page.

The top of a grilled page shows a box with four states (**Being grilled**, **Waiting for your answer**, **Stopped**, or **Passed**), what the rounds found, which steps or sections changed, and what to do next, and it says if the text changed afterwards. Changed steps and sections carry the mark **Changed during the grilling** until the plan is executed or grilled again. While a round runs or waits for your answer, you can stop the grilling from the box. A page that was never grilled keeps its small line, and a plan also says if it was never grilled. You can still execute it.

You do not have to stay on the page. If a round asks you something, the inbox and the bar at the top say **Needs you** and link each question. The page also has a mark in the sidebar until you answer, even if you remove the message. When the grilling passes or stops, the inbox says after how many rounds, and how many points are open. For a grilling that passed, it also says how many steps of a plan, or sections of another page, changed during the grilling. Atelier compares them itself. Edits that you make while a question is open do not count, but edits that anyone makes while a round runs do. A stopped grilling links to what the rounds found. A round after which the next one starts by itself sends no message.

The limit never ends a grilling on a correction. If the last round corrected something, one more check looks only at that. If it finds a serious problem, the grilling stops, and the page says how many points are open.

To do a single round without a check, turn off **Repeat until nothing important is found**.

## Execute a plan

Each step of a plan names a role, such as `implementer` or `reviewer`. It can name the steps that come first and what has to be true when it is done. The button **Execute** at the top of the plan sends all open steps, and says how many there are. Afterwards, the editor has the checks of the plan run and submits a build report.

Agents are told to write coherent, independently verifiable steps and to assign verification at three levels: implementation steps run only the relevant tests and step-specific checks; risky integration boundaries run broader checks covering affected subsystems; and the full test suite runs once in the final report (with a timeout of at least 600s). Steps that work on the same subsystem can also share an optional `contextGroup`.

Within one plan execution, a built-in agent can reuse an idle warm instance across compatible non-review steps (matching `contextGroup` or a step that depends directly on the previous step) when its context is still economical (below **Max context tokens** and within **Idle minutes**) and valid (same tool settings and verified Git baseline, with changed files and artifacts reported on continuation). Otherwise it falls back cleanly to an empty context. Independent `reviewer` steps always start with an empty context, even when reassigned to another agent. Your own agents, such as Claude Code, may similarly reuse one warm helper across compatible non-review steps, and should always run independent `reviewer` steps in a separate helper or session with an empty context.

A review fails if the plan is not met, or if it finds a problem that can happen in realistic use or that an attacker could cause. Smaller problems are only mentioned in its result. If a review fails and names the steps to correct, its findings go back to the agents that had these steps, and the review runs again.

You choose how often this can happen with **Rounds after a failed review**, next to **Execute**. Three is suggested, and with **None** the plan always stops after a failed review. Each round can cost money. After the last round, the plan stops, and a button on the plan page sends the findings back once more if you want that. The review step lists all rounds with their findings.

If a plan has two reviews of the same step, let the second one depend on the first. For example, "Review the code" and "Review the documentation" both check "Rename the commands". The second review then starts after the first has passed, and also sees the corrections. If they run at the same time and both find something, only the findings of the first go back by themselves. You send the second findings with the button.

`atelier validate` warns about two such reviews. A review looks at the steps that it depends on, also through other steps, up to an earlier review. If the review names pages in `carriesOut`, only the steps for these pages count. So reviews of different problems can run at the same time, even if both wait for the same step.

## Know what instructions cannot prevent

Instructions tell an agent what to do. They do not stop it from doing something else, and Atelier does not isolate agents from your system.

- An agent with a shell can do everything that you can do in a terminal. This includes reading `.env` files, pushing commits, and writing to files while another agent has the project files.
- Without a shell, an agent can still read and change files with its file tools, also outside the project. These tools refuse `.env` files and wait while another agent changes the project.
- What an agent reads is sent to the model service, and text in it can mislead the agent.

Every role has a shell until you turn it off in its settings. Use agents only on projects that you trust, turn the shell off where it is not needed, and use a key with a spending limit. The [security policy](../../../SECURITY.md#built-in-agents) lists the details.

## Look things up

- [How built-in agents behave](../reference/built-in-agents.md), with all limits and special cases
- [Commands for agents](../reference/cli.md#agents)
- [Supply a key with an extension](extend-atelier.md#keys-for-models-serverts)
- [How the controller and the web app work together](../explanation/architecture.md#built-in-agents)
