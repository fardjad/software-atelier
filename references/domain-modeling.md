# Domain modeling and glossaries (adapted for Atelier)

> Adapted from Matt Pocock's `domain-modeling` skill (MIT License; see `THIRD_PARTY_LICENSES.md`).

Actively build and sharpen the project's domain model during discovery, discussion, and modeling:

1. Challenge incoming claims against the glossary. When a term conflicts with an existing definition, surface the contradiction immediately.
2. Sharpen fuzzy language. Replace vague or overloaded terms (like "account") with canonical domain terms (like `Customer` vs `User`).
3. Stress-test rules with concrete edge-case scenarios that probe boundaries and invariants.
4. Cross-reference stated rules against the repository and call out contradictions.
5. Update the glossary as you go with `atelier hyperagentic record upsert glossary --id <id> --json '{"area":"<bounded-context>","term":"<t>","definition":"<d>"}'`. Use one glossary area per bounded context in monorepos. Keep every definition self-contained and free of implementation details (never cite internal page slugs, decision IDs like `DEC-001`, or filenames).
6. Save decisions with `atelier hyperagentic record upsert decisions --json '...'`, and say what it costs to reverse each one. Give a decision a short title in plain words that states the choice, such as `Keys stay on this machine`, and leave out its ID. Atelier makes it from the title, such as `keys-stay-on-this-machine`. If that is taken, choose another readable one with `--id`, and never a number. Keep the technical details that matter, such as paths, limits, and names in the code, and explain what they mean and why they matter. If you correct a verdict, keep the record and its id, and link what it builds on in `dependsOn`. A new decision is `proposed`. Only the user accepts one: they click Accept in the browser, or you save it as `accepted` with an `approval` that links to their comment, an answered question, or a quote of their message. Changing the verdict of an accepted decision needs a new approval. If the user decides something else than before, save a new decision and replace the old one, instead of changing its verdict. Show `one-way` (one-way door) decisions clearly, and do not spend much time on `cheap` ones.
