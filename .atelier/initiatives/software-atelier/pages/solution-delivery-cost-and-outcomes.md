---
slug: solution-delivery-cost-and-outcomes
type: solution-direction
phase: discuss
order: 40
dependsOn:
  - problem-brief-delivery-cost-and-outcomes
title: Delivery cost and outcome measures
summary: Proposed way to attribute model cost and time to work and to measure
  delivery outcomes.
updatedAt: 2027-01-01T17:28:59.088Z
updatedBy:
  actorId: b8329a93-700f-469e-9f50-03184f081c4f
  name: Fardjad Davari
  kind: cli
  keyId: 71625824-6e67-4727-8c80-36fc1c7dc8d0
---

Solves [Better Metrics and Reporting](page:problem-brief-delivery-cost-and-outcomes).

This page holds the solution direction, constraints, scope, and measures moved out of the Discover problem brief. No decision has been accepted yet.

## Problem(s) Solved

- Addresses [Better Metrics and Reporting](page:problem-brief-delivery-cost-and-outcomes). It fixes three gaps: model cost cannot be aggregated per page, page hierarchy, initiative, iteration, time range, model, or worker type, and it does not attribute operations done on a page or work shared across pages without double counting; time and model cost from chain creation to implementation are not recorded; and delivery outcomes are not measured or connected back to the work that produced them.

## Chosen solution bet

### Cost and time attribution

1. Store model cost per page and initiative in a way that supports aggregation (per page, per hierarchy of pages, per initiative, per iteration, time range, and also by model and worker). Record who did each piece of work: the agent or role, and the model where known. External agents such as Claude Code, Codex, or Gemini often run on a seat or subscription and cannot report cost. Their work is still recorded under the agent that did it, with the cost marked as unknown. Unknown cost is shown separately from zero cost and does not lower cost totals.

2. Store time and model cost, where known, spent on pages. These are rough estimates: record when something is created and when it is archived, and for the embedded hyperagentic playbook, record the time from chain creation to implementation. This also allows model cost per chain to be calculated.

3. Attribute the cost of operations performed on a page to that page, including editing it and grilling it, not only the tasks that change its content.

4. When a task touches several pages at once, show it on each affected page and mark it as shared. Count its time and cost once in aggregations rather than once per page.

### Delivery measurement

Explore and research which measures can be produced without changing the focus of Software Atelier and Hyperagentic playbook for DORA metrics (more info: https://dora.dev/research/?view=detail).

#### Research question: How can teams set up delivery measurement once?

Ship an optional DORA extension with Software Atelier and let impact pages refer to its measures. A team should be able to connect a service once, see its delivery history in Atelier and follow a change back to the work that produced it. Writing a prompt, defining a formula or adding a measure to every impact page should be optional.

#### Where would the DORA extension live?

The proposed design is a separate extension that attaches to Hyperagentic with `extendsPlaybookId: hyperagentic`. It sits next to Hyperagentic in the code and works inside Hyperagentic initiatives.

Extensions can work together today, but only in a limited way. An extension of a Playbook adds its collections, operations, rules, roles and page templates to that Playbook's initiatives. Both then read and change the same pages and records, and an agent can call the operations of both.

| Missing today | What it means for DORA |
| --- | --- |
| An operation cannot call another one, and an extension cannot declare that it needs another. | Hyperagentic would read the DORA collections by name, so the two need an agreed record format. |
| Impact pages and their measures belong to Hyperagentic, and no extension can add a section to them. | History can start in a sidebar view of its own. A reading can become a result of a measure with the operation `record-result`. |
| Only a Playbook, or an extension of one Playbook, can have collections. | A DORA extension that stores readings for every Playbook needs a change in Core first. |

| Where | Gain | Cost |
| --- | --- | --- |
| Inside Hyperagentic | Simplest to build, because its measures are there already. | Collection code gets mixed with chain code, and no other Playbook can use it. |
| Extension of Hyperagentic (recommended) | Separate code that uses only the public interface, and could be detached later. | A record format to keep in step. Other Playbooks cannot use it yet. |
| Extension for every Playbook | Reusable by any Playbook. | Core work before the first measure, with no second user so far. |

With the recommended option, the extension owns the definitions, imports, readings and history. Hyperagentic owns the goals on impact pages and the link from commits to chains.

#### What the team sets up

A team selects a service, identifies which releases count as production and chooses where Atelier can find the evidence. The setup shows a recent deployment, the commits it contains and any linked plans. The team can correct the matching rule before applying it to history. If the team has deployment dates but no incident data, it can start with frequency. The other measures explain which evidence is missing.

New plans inherit the initiative's service selection and can override it for work that spans services. The service history continues across iterations. An impact page only gets such a measure if the work aims to change it. For example, work to shorten release queues might aim to halve median change lead time over six weeks while keeping the change fail rate stable. The author can still define a separate outcome for users.

#### What Atelier would need to provide

Today a measure on an impact page has a goal, a prompt that says how to find the result, and a day before which no result counts. That describes how to assess the work on its problems. Two impact pages can still use the same name for different calculations. The missing distinction is between a reusable definition, a reading for a service over a period, and the goal for that reading.

| Opportunity | What it lets teams measure or improve | Fit and owner | Effort |
| --- | --- | --- | --- |
| Ship the five definitions with required evidence, units and worked examples | Teams can compare periods consistently even if they switch CI providers. A definition change starts a new version so old results remain explainable. | High for a DORA extension. Using it with any Playbook needs Core work. | S |
| Offer one setup per service and reusable settings for new initiatives | Teams choose production boundaries and reporting periods once. A preview catches staging releases counted as production. | High for the extension. Reuse the setup across initiatives and keep access to each service explicit. | M |
| Accept the same evidence from a connector or an agent | A team can start with an MCP tool and later automate collection without changing its plans. Provide a standard import operation, an agent task with examples and a reference connector. | High for the extension. Each provider owns how it retrieves facts. | M for the shared format and first simple source. Additional providers vary. |
| Keep dated readings and show their coverage | Teams can spot a slowdown and distinguish a quiet week from a broken connection. Show the period, sample size, last refresh and evidence behind each value. | High for the extension. Showing them on an impact page needs a change in Hyperagentic. | M |
| Link production changes to work | Teams can find changes waiting to ship and see which chains shipped together. A late release remains visible after the chain is archived. | High for the extension for commit and deployment links. Hyperagentic interprets them as chains and steps. | M with explicit work references, L when matches need review. |
| Let an impact page use a reusable measure | Authors select a measure and scope, then set the goal and the day from which a result counts. The impact page compares it with each later reading, without a copy of the formula in its prompt. | High for Hyperagentic. Keep free-text measures for other outcomes. | S once readings exist. |
| Give every Playbook a common measurement model | Would let unrelated extensions share definitions and history. First check whether another use, such as model spend, needs the same scope and aggregation rules. | Conditional for Core. Defer until a second use demonstrates what is shared. | L |
| Run a deployment and incident management system | Would make Atelier responsible for rollout state, incident ownership and recovery workflows that teams already manage elsewhere. | Low for both Core and Hyperagentic. Keep these records at their source. | XL |

Effort estimates describe product changes. XS uses an existing feature with a supplied example. S adds a bounded feature within one owner. M introduces persistent history or a relationship across systems. L needs agreement across several owners or a way to resolve conflicting evidence. XL adds an ongoing operational responsibility. The estimates overlap because the five metrics share most of the same evidence.

## Solution direction, constraints, and scope

- Record who did the work even when cost cannot be reported. Work done by an external agent on a seat or subscription is attributed to that agent, and its cost is shown as unknown rather than zero.
- A team connects a service once and chooses which releases count as production and where evidence lives. Writing a prompt, defining a formula or adding a measure to every impact page should be optional.
- New plans inherit the initiative's service selection and can override it for work that spans services. Service history continues across iterations.
- An impact page gets a delivery measure only when the work aims to change it; goals with a text stay available for other outcomes.
- Do not run a deployment and incident management system in Atelier; keep rollout, incident, and recovery records at their source.
- Defer a common Core measurement model until a second use, such as model spend, demonstrates what is shared.

#### First release

Start with a reusable setup for deployment frequency and change lead time. Include a sample service with known results, a guided import, a repeatable refresh and a service history. Let teams open a reading to see the deployments, commits and linked work. These two measures exercise the path from an external event to a chain without requiring teams to agree on incident classifications first.

The acceptance test is whether a second team can connect a different provider using the published evidence format, reuse the same measures and get correct results on the sample data without editing Core or writing its own calculation. A new plan should pick up the service's history without any collection instructions. Replaying a month of data should leave the totals unchanged.

Next, add failure, restoration and repair evidence for the other three measures. Let teams enable each as its evidence becomes available. Show delivery results beside what got better for users and the model spend proposed in items 1 and 2. A cheaper chain that ships sooner may still miss its goal. That distinction is why the connection to impact pages belongs in Hyperagentic.

## Tech stack and implementation architecture

No runtime, language, or packaging choice is fixed in this proposal. It assumes an optional extension, a standard import operation, an agent task with examples, and a reference connector, with dated readings shown in a sidebar view of its own, and used as results on impact pages.

#### How collection stays interchangeable

Give collectors a narrow job. Report what happened, when, to which service and where someone can verify it. The extension calculates the measures. A second import of the same deployment updates its evidence without counting it twice. If a team already has a trusted metrics provider, accept its dated readings with the definition and scope attached. Show when the provider cannot supply links to individual changes.

One chain can ship in parts across services. One deployment can carry work from several chains. Count that deployment once per service and link it to each affected chain through commits or pull requests. Show partial and uncertain matches. Keep the service total independent of how much work originated in Atelier.

## Quantifiable measures

#### Which delivery measures are useful?

Use [DORA's five delivery metrics](https://dora.dev/guides/dora-metrics/) for one application or service over a defined period. The rates need all eligible deployments, including work done outside Atelier. Show separately how many deployments can be linked to Atelier. A sample of linked chains can explain individual cases, but cannot establish a service-wide rate.

The estimates below cover the extra work per metric once collection and history exist. They assume the provider exposes the relevant records.

| Measure | What to count | What to investigate | Fit and effort |
| --- | --- | --- | --- |
| Deployment frequency | Production deployments per week, including weeks with none. | Are finished changes accumulating until a scheduled release? Try releasing smaller groups. | High as context. S with a reliable production log. |
| Change lead time | For each commit, time until it first reaches production. Show the median and the slowest cases. | Compare time waiting for review with time waiting after merge. Address the longer delay first. | High for explaining chain time. M to map deployed versions to commits. |
| Change fail rate | Share of deployments that require immediate intervention, such as a rollback or hotfix. | Inspect the triggering changes for a missing check or a risky rollout pattern. | High as a safeguard when speeding up. M with explicit rollback or incident links, L if people must reconstruct causes. |
| Failed deployment recovery time | Elapsed time from a failed deployment to restored service. List unresolved failures separately. | Did detection, choosing a fix or restoring service take longest? Rehearse the slow step. | Medium. L unless the source already records failure and restoration together. |
| Deployment rework rate | Share of deployments made unexpectedly in response to a production incident. | How much release activity is repair work? Look for recurring defects worth preventing. | Medium. S with a reliable reason on each deployment, L if intent needs investigation. |

If release A breaks checkout and release B is an emergency fix, A counts toward change failures and B toward rework. A failed CI run counts toward neither. If the reason for B is missing, show it as unknown. An agent guessing from the word "fix" would make the rate hard to trust.

#### Earlier signals worth trying

These are local indicators inspired by [DORA's work on small batches](https://dora.dev/capabilities/working-in-small-batches/) and its [research on AI-assisted development](https://dora.dev/research/?view=detail). Test whether they predict better outcomes here before making them routine.

| Question | Trial and decision | Fit, owner and effort |
| --- | --- | --- |
| Where does time get lost before a commit exists? | Show a breakdown for slow chains. Separate time waiting for a decision from time spent implementing, using dated evidence where available. Move a recurring decision earlier. Leave unexplained time unassigned. | High, Hyperagentic. M for a history of when each gap opened and closed. |
| Do small steps still ship in large batches? | Count distinct changes per deployment and compare the oldest commit's wait with smaller releases. If work piles up after merge, splitting plan steps further won't help. | High, delivery extension. S once commit links exist. |
| Would earlier feedback save model spend? | Review failed checks that led to repeated steps. Compare the recorded model cost of those repeats with the cost of running the check earlier. | High, Hyperagentic. M to attribute costs once item 1 exists. |
