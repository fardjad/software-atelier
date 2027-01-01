/**
 * The instructions for the data from before impact pages. What was recorded moves to such a page,
 * and nobody makes up what was not.
 */
export const impactPageUpgrade = `
Impact is now a page in the phase \`impact\`. It belongs to the problems in its \`dependsOn\`, and its measures are records. Follow one rule: if a result was recorded, its chain gets an impact page with it, also in an iteration. If none was recorded, define no impact, and never make up a goal or a result. Say in the text of each page that you add that it was written afterwards, and where its results are from.

- In \`initiatives/<id>/initiative.json\`, add \`"impact"\` at the end of \`enabledPhases\`, if that field exists.
- In \`initiatives/<id>/pages/*.md\`, change the \`type\` \`solution-measures\` in the header to \`solution-direction\`. In \`initiatives/<id>/iterations/*.json\`, change the same value of \`pageType\`. In \`extensions/\`, change it where a page type is meant.

**Collect the results first.** They are in \`records/measures/*.json\` (a \`status\` other than \`pending\`), \`records/assessment/default.json\`, and in \`artifacts.measures\` (ids), \`artifacts.assessment\`, and \`artifacts.reportSummary\` of iterations. They can also be in the text of an archived page. Goals are in \`target\` of a measure, in \`measures\` of the plan, and in earlier versions of both in Git. A result belongs to the iteration that has the id of its measure. Without one, find the iteration that archived the plan with this measure, from Git or from what the texts say, and not from the date of the record alone. If you cannot tell, or a result belongs to no iteration and no problem that is still there, ask the user.

**A measure** now looks like this:

\`\`\`json
{"id": "<as before>", "page": "<slug of its impact page>", "name": "<as before>", "goal": {"kind": "number", "compare": "at-most", "value": 5, "unit": "s"}, "results": [{"goal": {"kind": "number", "compare": "at-most", "value": 5, "unit": "s"}, "value": 3.2, "at": "<time>", "by": {}, "evidence": "<text>"}]}
\`\`\`

- \`goal\` is \`target\`. Use a number only if it says clearly which one, and if it has to be at most or at least that (\`at-least\`). \`numericTarget\` and \`unit\` come before what the text says. Everything else is \`{"kind": "text", "text": "<target>"}\`.
- \`observed\` is a result with a copy of the goal. For a number, \`value\` is the number, from \`numericValue\` if it is there. If the comparison would say something else than the old \`status\`, use a goal with a text. For a text, \`value\` is \`observed\`, and \`met\` is \`true\` for the status \`met\` and \`false\` for \`missed\` and \`at-risk\`. \`evidence\` is the old one and what \`observed\` says besides the number. For \`at-risk\`, it also says that it was at risk.
- \`at\` is \`updatedAt\` of the old record. If that is missing, or later than \`closedAt\` of the iteration, use \`closedAt\`. \`by\` is \`updatedBy\` or else \`createdBy\` of the old record. Leave it out if there is none.
- \`timeframe\` becomes \`"notBefore": "<YYYY-MM-DD>"\` if it names a day, and otherwise a sentence on the page. So do \`baseline\`, \`dataSource\`, and \`extractionTool\`. Do not make a \`prompt\` out of them.
- The status \`pending\` is no result.

**In each iteration**, \`initiatives/<id>/iterations/*.json\`:

- If results were recorded for a problem in it, add an impact page to \`pagesByPhase.impact\`: \`{"slug": "<new, unique in the initiative, such as impact-<slug of the problem>>", "phase": "impact", "pageType": "impact", "order": 70, "dependsOn": ["<slug of the problem>"], "title": "…", "summary": "…", "body": "…", "updatedAt": "<closedAt>"}\`. If the results are about several problems, one page can name them all. Add \`{"id": "impact", "label": "5. Impact", "order": 50, "connectorLabel": "leads to an impact"}\` to \`phaseSnapshots\`, if that field exists.
- Replace the ids in \`artifacts.measures\` by the whole measures of these pages, and leave out measures without a result. If none is left, remove the field.
- If a result was recorded, but no goal, write the result into the text of the page, without a measure, and say that no goal was recorded.
- If \`artifacts.chains\` is there, add the slug of the impact page to \`pages\` of its chain. Add to each chain without one \`"needsImpact": false\`. Add \`needsModel\` to every chain: \`true\` if one of its pages is in the phase \`model\`, and otherwise \`false\`.
- If results belong to no problem in the iteration, add no page. Add them with their measure, goal, and evidence to \`artifacts.assessment.summary\`, and keep what is there.
- Keep \`artifacts.assessment\`, \`reportStatus\`, and \`reportSummary\`.
- Add \`artifacts.plan\` if \`archivedSteps\` in \`records/plan/default.json\` has steps whose ids are in \`steps\` of its chains or in its \`pageSteps\`. It is \`{"title", "intent", "constraints", "invariants", "checks", "steps"}\`. \`steps\` are copies of these steps, without \`inIteration\` and \`planInIteration\`, and with the status \`done\`. Leave \`archivedSteps\` itself as it is. Take the other fields from the last version of the plan in Git before the iteration was closed. Without that, use the title of the page of the plan in the iteration, or "Plan of iteration #<number>", with \`""\` for \`intent\` and \`[]\` for the lists.
- The pages lost their links. Restore \`type\` (as \`pageType\`, if it is missing), \`order\`, \`parentSlug\`, \`dependsOn\`, and \`updatedAt\` from the header of the last version of each page in Git before it was archived. \`git log --diff-filter=D --format=%H -- '*/pages/<slug>.md'\` names the commits that removed it. Use the one that fits the iteration, and read the file from the commit before. An early version can be in another folder or have \`docType\`. Names of page types changed: \`hypotheses-measures\` and \`solution-measures\` are \`solution-direction\`. Leave out links to what is neither in the workspace nor in an iteration any more. If a decision only got another id, which the history of Git shows, use the new one.
- If a page is not in Git, link the pages of its chain by phase: pages in \`discuss\` get the problem in \`dependsOn\`, and pages in \`model\` and \`plan\` get the pages in \`discuss\`. Without \`artifacts.chains\`, do that only if the iteration has one problem, or if the text of a page says which problem it is about. Tell the user which links you chose this way.
- If a page of an iteration with results is a problem and has no \`pageType\`, or another one, give it \`problem-brief\`, so that it is a problem again if somebody unarchives it. A page in \`plan\` without one that Git does not know is an \`executable-plan\` if the steps were on it. Every other page without one is a \`note\`.

**What is not archived:**

- The problems of the plan are those that \`carriesOut\` of its open and finished \`steps\` names, also through the pages of their chains. If its \`measures\` have goals or results, add one page \`pages/<slug>.md\` with \`type: impact\`, \`phase: impact\`, \`order: 70\`, and these problems in \`dependsOn\`, and a measure for each in \`records/measures/<id>.json\`, also for one without a result. If a measure is clearly about one of several problems, its page is only about that one. If the plan has measures but no problem, ask the user where they belong. The same goes for results and an assessment that you could not place. If the user does not know it either, put them on an impact page without \`dependsOn\`. Nothing that was recorded may get lost.
- A chain that gets no page stays undecided. Do not add \`needsImpact\` to \`records/chains/\`, because the user or an agent still has to decide that.
- If the assessment is about this plan, add its summary and outcome to the text of this page. Otherwise it belongs to an iteration, as above. Then delete \`records/assessment/\`.
- Delete every \`records/measures/*.json\` that is in an iteration now. Remove \`measures\` from \`data\` in \`records/plan/default.json\`, and change nothing else there, also not \`updatedAt\`. Steps that run go on.
- In \`comments/\`, if \`target.id\` is \`impact\` or starts with \`auto-\`, or is the id of a measure that is gone, the comment was on the old screen. Point it to an impact page that you added and that fits: \`{"kind": "page", "id": "<slug>", "label": "<title>"}\`, and \`phase\` is \`impact\`. If none fits, leave the comment as it is, and tell the user if it is still open.
- In texts of pages and records, and in comments, a link to \`/initiatives/<id>/impact\` leads nowhere now. Point it to the impact page that it means, or to \`/initiatives/<id>/phases/impact\`. Leave texts in iterations as they are.
- In \`roles/\` and \`extensions/\`, remove the action \`check-measures\` from \`auto\`. The actions are now \`measure\` and \`update-impact\`. An extension that used the collection \`assessment\`, \`status\`, \`target\`, or \`observed\` of a measure, \`measures\` of the plan, the operation that saved them, or the page type \`solution-measures\` needs the new form: \`page\`, \`goal\`, and \`results\` of a measure, and the operations \`update-impact\` and \`record-result\`.

Afterwards, \`atelier drift\` can list what builds on the plan, because the plan lost its measures. Reconcile only what was not drifted before. Then tell the user which iterations got an impact page and from which source, which got none, and what you could not place.`;

export const measureTaskUpgrade = `- In \`.local/signals.json\`, in the signals of this initiative, close each task with the action \`check-measures\` whose status is not \`done\`, \`failed\`, or \`closed\`. Set \`status\` to \`closed\`, \`finishedAt\` to now, and \`summary\` to "Impact has its own pages now. Update the impact page instead.". Leave all other tasks as they are, also those that run.`;
