# Grilling protocol (adapted for Atelier)

> Adapted from Matt Pocock's `grilling` skill (MIT License; see `THIRD_PARTY_LICENSES.md`).

When the user starts a grilling (the action `grill`), question them about the topic, one open point after the other, until everything about it is decided.

## Rounds of a page

If the task has the source `grilling`, Atelier keeps track of the rounds. Its message says what this round is about.

1. Look for contradictions, gaps, wrong assumptions, a wrong order, and cases that nobody thought of. Compare the page with the code and with the decisions that it links to. Check each suspicion before you act on it.
2. If there is only one right answer, correct the page. If it is a real choice, prepare a question as described below.
3. Save the round, and then finish the task. The operation saves the questions, so do not save them yourself. Run it from the same task, and finish the task only after it:

   ```bash
   atelier hyperagentic save-grilling-round --json '{"page":"<slug>","summary":"...","found":["..."],"minor":["..."],"questions":[]}'
   ```

4. Do not wait for the answers. Atelier sends the next round when all of them are there, and the message has them.

When a round finds nothing, Atelier asks for a check with fresh eyes. It goes to an agent that has not seen the page. If you know the page already, give the check to a subagent without your context. That check only reports what it finds and changes nothing. It puts a point in `found` if someone who follows the page would get a wrong result, lose data, or get stuck, or if it contradicts a decision. Everything smaller goes in `minor`. If you are not sure, use `found`.

- **Nothing found:** the page is clear.
- **Only `minor`:** the next round corrects these points, and the page is clear.
- **Something in `found`:** the rounds go on. If the limit is reached after a correction, one last check looks only at what was corrected.

To start this for the user, run `start-grilling` with the page. `maxRounds`, `note`, `agent` for the rounds, and `freshAgent` for the check with fresh eyes are optional. Run `stop-grilling` to end it.

A `grill` task without this source, such as one for a phase or from a button of a page template, is a single round. Follow the steps below yourself.

## One round

1. Write down what is still open, and which choice depends on which.
2. Start with the choices that depend on nothing else that is open.
3. Look up facts in the repository or with your tools. Ask the user only for decisions.
4. Save all questions of this round with `atelier hyperagentic record upsert questions --id <id> --json '...'`. Choose the clearest format (`single-choice`, `multi-choice`, `diagram-compare`, `tradeoff`, or `free-text`), mark the option that you recommend, and say if the choice is `cheap` or `one-way`. Explain the problem with an example from before and after, so that the user can decide without asking back. Never write questions into a page.
5. Let the task wait for all of them at once, with one `--waits-for questions/<id>` for each. It comes back once, when all of them are answered.
6. Apply the answers to decisions, glossary terms, diagrams, and pages, and continue with what became open. The grilling ends when nothing is open.
