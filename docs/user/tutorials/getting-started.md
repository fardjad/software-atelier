# Getting started

In this tutorial, you install Atelier, create an initiative, and send a comment to your coding agent. Then you follow one problem to its solution. At the end, the solution is built, and the problem is in the archive.

You need a project in a Git repository, and a coding agent that can run commands, such as Claude Code or Codex.

## 1. Install Atelier

```bash
# mise (standalone program, no Bun required)
mise use -g github:fardjad/software-atelier

# or Bun
bun add -g software-atelier
```

The command from Bun loads the `bunfig.toml` of the folder where you start it, and this file can run code with your rights. Use the standalone program for [projects that you do not trust](../reference/cli.md#projects-that-you-do-not-trust).

The [reference](../reference/cli.md#installation) lists more ways, and what is different [on Windows](../reference/cli.md#windows). Check that it works:

```bash
atelier --version
```

## 2. Create an initiative

Start the Atelier server in the folder of your project, and leave it running. The commands of Atelier, also those that your agent runs, work through it:

```bash
atelier serve
```

It prints a link. Open it in your browser, enter your name, and choose **Sign in**. The link works once and makes you the admin of this workspace. Your browser stays signed in, so from now on the address is enough, usually `http://localhost:4173`. If you need another link, start `atelier serve --bootstrap-token`.

The workspace is empty, so Atelier asks for your first initiative, which is one larger effort such as a new product or feature. Enter a title, for example "Payment retries", and press **Create initiative**.

Atelier makes the id `payment-retries` from the title. It is the name of the folder in `.atelier/initiatives/`, and commands use it. You can change it in the dialog, but not later.

You see the overview of the initiative. It says what waits for you, such as open questions, and lists the current pages and the last iteration. The Playbook that comes with Atelier has five phases: Discover, Discuss, Model, Plan, and Impact. A new initiative starts with Discover and Plan, each with a page to fill in. The sidebar lists the others, and a click adds one.

## 3. Connect your agent

Open **Agents**, and type a name for your agent under **Connect an agent**, such as "Claude Code". Copy the prompt that appears. Give it to your coding agent in the folder of your project. First, the agent needs a key:

```bash
atelier auth request
```

The command prints a code such as `BCDF-GHJK` and waits. Your agent shows you the code. Open `http://localhost:4173/allow`, type it, press **Continue**, and choose **Allow**. All commands on this machine can use this key from then on, so this happens only once for the workspace.

Then the agent reads the instructions of Atelier and starts a listener like this one:

```bash
atelier listen --agent claude-code --initiative payment-retries --once
```

`--agent` is the name of your agent, which you can choose in the browser. The command waits until you send something. Under **Agents**, the browser shows that the agent is listening.

## 4. Send a comment

1. Open the page **Problem Brief & Current Reality** in the phase Discover.
2. Select a sentence, and press **Add comment**. A field opens.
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

The browser shows the new text without a reload, and your comment is under **Resolved** with the summary. If the result is not right, reply to the comment, and the agent gets it again.

## 6. Follow the problem to its solution

Open **Chains**, the first entry under Discover. Each problem has a chain: its discussion, a model if it needs one, the steps of the plan, and its impact. The list has one row for your problem, and its last column says what comes next. You press buttons there and decide, and your agent does the work in between. The commands below show what it runs. You can also run them yourself, while `atelier serve` is still running. They use the same key as your agent, so what you run counts as yours.

1. **Describe the problem.** Your page already says something, so the row goes on with the discussion. For a page that nobody has written yet, it has the button **Describe the problem**. Write the rest now: edit the page yourself, or ask your agent with a comment:

   ```bash
   atelier page upsert --slug 01-problem-brief --phase discover --type problem-brief --title "Customers are charged twice" --body "If a payment times out, the shop sends it again. About 3 customers a week pay twice."
   ```

2. **Discuss it.** The row now says that there is no discussion yet. Press **Start the discussion**. The agent writes a page with the options and links it to the problem:

   ```bash
   atelier page upsert --slug retry-once --phase discuss --type note --title "Retry without charging twice" --depends-on 01-problem-brief --body "Send one key with each payment, or stop retrying. I recommend the key."
   ```

3. **Say what it needs.** A model describes terms, flows, or a structure before somebody builds them. This problem is small, so choose **Needs none** in the column Model. An impact page says what should get better and how to see it. Your agent may have answered both already, with the discussion. Here, you want to know if customers still pay twice, so choose **Needs an impact page** in the column Impact. Both are in one record:

   ```bash
   atelier hyperagentic record upsert chains --id chain-01-problem-brief --json '{"problem": "01-problem-brief", "needsModel": false, "needsImpact": true}'
   ```

4. **Decide.** Press **Prepare the decision**. The agent proposes one that names the problem:

   ```bash
   atelier hyperagentic record upsert decisions --json '{"title": "One key per payment", "verdict": "Each payment has a key, and the service charges a key only once.", "problems": ["01-problem-brief"], "affectsNoPage": true}'
   ```

   Only you can accept it. Follow **Accept the decision** in the list, and press **Accept**.

5. **Say what should get better.** Press **Write the impact page**. The agent writes a page for the problem, and gives it a measure with a goal:

   ```bash
   atelier page upsert --slug nobody-pays-twice --phase impact --type impact --title "Nobody pays twice" --depends-on 01-problem-brief --body "Today, about 3 customers a week pay twice. Nobody should."
   ```

   ```bash
   atelier hyperagentic record upsert measures --id double-payments --json '{"page": "nobody-pays-twice", "name": "Customers who pay twice", "goal": {"kind": "number", "compare": "at-most", "value": 0, "unit": "a week"}}'
   ```

6. **Plan the work.** Press **Add steps to the plan**. The step names the problem that it solves in `carriesOut`:

   ```bash
   atelier hyperagentic record upsert plan --json '{"title": "Payments", "steps": [{"id": "payment-key", "title": "Send a key with each payment", "carriesOut": ["01-problem-brief"]}]}'
   ```

7. **Build it.** Open the page of the plan, and execute the step. Your agent gets it as a task, changes the code, and finishes the task as in part 5.

8. **See if it helped.** The row says that the measure has no result yet, because only a result from after the work counts. Find out how many customers paid twice since then, and save it with its evidence:

   ```bash
   atelier hyperagentic record-result --json '{"measure": "double-payments", "value": 0, "unit": "a week", "evidence": "No double payments in the log of the shop"}'
   ```

9. **Archive it.** The chain is finished, so its row says **Archive it**. Press it, and confirm the dialog. The command for this is:

   ```bash
   atelier page archive 01-problem-brief --summary "Nobody is charged twice"
   ```

The problem and its discussion are now under **Iterations**, together with the decision and the step. Discover and Discuss are free for the next problem.

## What next

- Describe the next problem with a new page of the type Problem Brief, and let your agent ask you about it with **Grill**.
- Let an agent find the results for you, with a prompt of your own: [Measure whether your work helped](../how-to/measure-impact.md).
- Bring the problem back, or archive one that is not finished: [Archive, bring back, or delete pages](../how-to/archive-and-delete.md).
- Let a second person in, who brings an agent: [Work with a second person](work-with-somebody.md).
- Read [How Atelier works](../explanation/architecture.md), or look up a word in the [glossary](../reference/glossary.md).
- Let Atelier's own agents do the work: [Run built-in agents](../how-to/run-agents.md).
- Share an initiative as a website: [Export a static site](../how-to/export-static-site.md).
