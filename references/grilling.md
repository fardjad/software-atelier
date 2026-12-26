# Grilling protocol (adapted for Atelier)

> Adapted from Matt Pocock's `grilling` skill (MIT License; see `THIRD_PARTY_LICENSES.md`).

When the user triggers Grill (signal action `grill`), interview them relentlessly until you reach a shared understanding.

## Design-tree rounds

1. Map open ambiguities as a design tree where each decision branches into downstream decisions.
2. Identify the frontier: every decision whose prerequisites are already settled.
3. Publish the entire frontier as structured Atelier questions via `atelier record upsert --collection questions --id <id> --json '...'`. Pick the clearest format (`single-choice`, `multi-choice`, `diagram-compare`, `tradeoff`, or `free-text`), highlight your recommended option, tag the reversal cost (`cheap` vs `hard`), and include concrete problem context plus before/after examples so the human can decide immediately without asking for background. Never write plain-text `## Open Questions` sections or plain-text question bullets inside page Markdown.
4. Never ask the user for facts you can look up in the repository or via tools. Investigate facts first and ask only for decisions.
5. When answers arrive, recompute the frontier, update affected decisions, glossary terms, and diagrams, and repeat until the frontier is empty.
