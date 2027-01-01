# Measure whether your work helped

An impact page says what should get better for a problem, and keeps what you found out about it. You can look that up yourself, or write a prompt with which an agent does it.

You need a problem in the initiative. [Getting started](../tutorials/getting-started.md) makes one.

## Write the impact page

Do this before the work starts. A goal that somebody writes afterwards tends to fit the result.

1. Open **Chains** in the phase Discover. In the column **Impact** of your problem, choose **Needs an impact page**. If nobody can find out whether the work helped, choose **Needs none** instead.
2. Press **Write the impact page** as soon as the last column of the row shows it. An agent writes the page and suggests measures. You can also write it yourself at any time: show the phase **Impact** in the sidebar, add a page of the type **Impact**, and name the problem in its dependencies.
3. Open the page, and press **Add a measure**. Few measures are better than many.

   | Field                     | What to enter                                                                                                                                  |
   | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
   | **Name**                  | What gets better, such as "Size of an update"                                                                                                  |
   | **The goal is**           | **A number**, with a limit and a unit, such as at most 10 KB. Or **A text**, which is true or not, such as "Nobody asks support how to export" |
   | **How an agent finds it** | A prompt, if an agent should measure it. Without one, somebody enters the results                                                              |
   | **Not before**            | A day, if it takes time to see an effect. Earlier results do not count                                                                         |

One page can be about several problems that get better together. It then belongs to the chain of each of them.

## Write a prompt for an agent

Say where the number is, how to get it, and what to report. The agent knows nothing else about the measure than its name, its goal, and your prompt. It can use the tools that it has anyway, such as commands, the web, or an MCP server.

Too vague:

> Check if updates are small now.

Better:

> Run `bun scripts/measure-update.ts` in the project three times, and give the middle value of `gzip` in KB. In the evidence, name the commit.

Another one, for an agent with access to your issues:

> Count the issues with the label `double-payment` that were opened in the last 7 days. Link to the list in the evidence.

An agent saves each result in the same form: a value, and how it knows it. Atelier compares a number with the goal. For a text, the agent says whether it is met. It refuses a text where a number belongs, or another unit.

Somebody who may write in the workspace can change a prompt, and your agent then runs it. Read a prompt that somebody else wrote before you press **Update**, as you would read a script.

## Get results

Once the last step of the plan for the problem is done, agents get the prompts by themselves, apart from measures whose day has not come yet. To ask for results at another time:

- Press **Update all** on the impact page, for all measures with a prompt.
- Press **Update** at one measure.
- Or run `atelier hyperagentic update-impact --json '{"page": "<slug>"}'`. A script can do this every week.

For something that only you can know, press **Enter a result** at the measure.

Each measure shows one of these:

| Shown            | What it means                                                                            | What you can do                                                       |
| ---------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **Met**          | The newest result that counts reaches the goal                                           | Archive the chain once the others are met                             |
| **Not met**      | It does not reach the goal                                                               | Add steps to the plan, or archive the chain with a reason             |
| **Not measured** | No result counts yet. Below, you see why the last try failed, or the results from before | Update it, or enter a result                                          |
| **Waits until**  | The day in **Not before** has not come                                                   | Wait, and press **Update** then. Nothing starts on that day by itself |

You can also measure before the work, to see how things are now. As soon as a step for the problem is done, this result no longer counts. It stays on the page, under **Results that do not count** or **Other results**. [Why impact belongs to a chain](../explanation/architecture.md#when-a-result-counts) explains this.

## Change a goal

Press **Edit** at the measure. Earlier results stay and keep the goal that they were for, so everybody can see that it changed. If you only change the number, Atelier compares the last result with the new one. If you change the unit or a text, the measure needs a new result.

A changed goal can make the impact page drifted, because its text may not fit any more. Read the page, and reconcile it.

When every goal is met and no page is drifted, the row under **Chains** says **Archive it**. [Archive, bring back, or delete](archive-and-delete.md) goes on from there.
