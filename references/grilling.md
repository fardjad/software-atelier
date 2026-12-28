# Grilling protocol (adapted for Atelier)

> Adapted from Matt Pocock's `grilling` skill (MIT License; see `THIRD_PARTY_LICENSES.md`).

When the user triggers Grill (signal action `grill`), interview them relentlessly until you reach a shared understanding.

## Rounds of a page

If the task has the source `grilling`, Atelier keeps track of the rounds. Its message says what this round is about.

1. Look for contradictions, gaps, wrong assumptions, a wrong order, and cases that nobody thought of. Compare the page with the code and with the decisions that it links to. Check each suspicion before you act on it.
2. If there is only one right answer, correct the page. If it is a real choice, prepare a question as described below.
3. Save the round, and then finish the task. The operation saves the questions, so do not save them yourself:

   ```bash
   atelier operation run save-grilling-round --json '{"page":"<slug>","summary":"...","found":["..."],"minor":["..."],"questions":[]}'
   ```

4. Do not wait for the answers. Atelier sends the next round when all of them are there, and the message has them.

When a round finds nothing, Atelier asks for a check with fresh eyes. It goes to an agent that has not seen the page. If you know the page already, give the check to a subagent without your context. That check only reports what it finds and changes nothing. It puts a point in `found` if someone who follows the page would get a wrong result, lose data, or get stuck, or if it contradicts a decision. Everything smaller goes in `minor`. If you are not sure, use `found`.

- **Nothing found:** the page is clear.
- **Only `minor`:** the next round corrects these points, and the page is clear.
- **Something in `found`:** the rounds go on. If the limit is reached after a correction, one last check looks only at what was corrected.

To start this for the user, run `start-grilling` with the page. `maxRounds`, `note`, `agent` for the rounds, and `freshAgent` for the check with fresh eyes are optional. Run `stop-grilling` to end it.

A `grill` task without this source, such as one for a phase or from a button of a page template, is a single round. Follow the steps below yourself.

## Design-tree rounds

1. Map open ambiguities as a design tree where each decision branches into downstream decisions.
2. Identify the frontier: every decision whose prerequisites are already settled.
3. Publish the entire frontier as structured Atelier questions via `atelier record upsert --collection questions --id <id> --json '...'`. Pick the clearest format (`single-choice`, `multi-choice`, `diagram-compare`, `tradeoff`, or `free-text`), highlight your recommended option, tag the reversal cost (`cheap` or `one-way`), and include concrete problem context plus before/after examples so the human can decide immediately without asking for background. Never write plain-text `## Open Questions` sections or plain-text question bullets inside page Markdown.
4. Never ask the user for facts you can look up in the repository or via tools. Investigate facts first and ask only for decisions.
5. When answers arrive, recompute the frontier, update affected decisions, glossary terms, and diagrams, and repeat until the frontier is empty.
