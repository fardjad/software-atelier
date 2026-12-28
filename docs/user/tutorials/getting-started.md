# Getting started

In this tutorial, you install Atelier, create an initiative, and send a comment to your coding agent. At the end, the agent has changed a page for you.

You need a project in a Git repository, and a coding agent that can run commands, such as Claude Code or Codex.

## 1. Install Atelier

```bash
# mise (standalone program, no Bun required)
mise use -g github:fardjad/software-atelier

# or Bun
bun add -g software-atelier
```

The [reference](../reference/cli.md#installation) lists more ways. Check that it works:

```bash
atelier --version
```

## 2. Create an initiative

Start the web app in the folder of your project, and leave it running:

```bash
atelier serve
```

Open `http://localhost:4173`. The workspace is empty, so Atelier asks for your first initiative, which is one larger effort such as a new product or feature. Enter a title, for example "Payment retries", and press **Create initiative**.

Atelier makes the id `payment-retries` from the title. It is the name of the folder in `.atelier/initiatives/`, and commands use it. You can change it in the dialog, but not later.

You see the overview of the initiative. It says what waits for you, such as open questions, and lists the current pages and the last iteration. The Playbook that comes with Atelier has four phases: Discover, Discuss, Model, and Plan. A new initiative starts with Discover and Plan, each with a page to fill in. The sidebar lists the others, and a click adds one.

## 3. Connect your agent

Open **Agents**, and copy the prompt under **Connect an agent**. Give it to your coding agent in the folder of your project. The agent reads the instructions of Atelier and starts a listener like this one:

```bash
atelier listen --agent claude-code --initiative payment-retries --once
```

`--agent` is the name of your agent, which you can choose in the browser. The command waits until you send something. Under **Agents**, the browser shows that the agent is listening.

## 4. Send a comment

1. Open the page **Problem Brief & Current Reality** in the phase Discover.
2. Select a sentence. A field for a comment opens.
3. Write what you want, for example "Add that customers are charged twice if a payment is retried", and press **Send now**.

The listener prints a signal as JSON, which your agent reads. This is the part that matters:

```json
{
  "id": "sig-9f2c41d7",
  "claimId": "clm-7b1e13b1",
  "tasks": [
    {
      "id": "sig-9f2c41d7.1",
      "action": "comment",
      "message": "Add that customers are charged twice if a payment is retried"
    }
  ]
}
```

## 5. See the result

Your agent changes the page with a command such as `atelier page patch`, finishes the task with a summary, and listens again:

```bash
atelier finish sig-9f2c41d7.1 --claim clm-7b1e13b1 --as done --summary "Added that retries can charge a customer twice"
atelier listen --agent claude-code --initiative payment-retries --once
```

The browser shows the new text without a reload, and the summary at your comment. If the result is not right, reply to the comment, and the agent gets it again.

## What next

- Fill in the problem brief with your agent, and answer the questions that it saves for you.
- Read [How Atelier works](../explanation/architecture.md), or look up a word in the [glossary](../reference/glossary.md).
- Let Atelier's own agents do the work: [Run built-in agents](../how-to/run-agents.md).
- Share an initiative as a website: [Export a static site](../how-to/export-static-site.md).
