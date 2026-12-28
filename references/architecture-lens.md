# Optional architecture lenses (CUPID, ports and adapters, components)

Atelier does not mandate any single architecture style, folder layout, or programming language. Use the language and the conventions of the repository, and choose the page templates that fit the system:

## CUPID (`cupid-architecture` template)

Opt-in lens focusing on joyful, maintainable code properties rather than rigid layering:

- **Composable**: small, focused modules/components with narrow, consistent interfaces.
- **Unix philosophy**: each unit does one thing well.
- **Predictable**: deterministic behavior, clear error handling, easy to observe and test.
- **Idiomatic**: follows the chosen language's and repository's own conventions.
- **Domain-based**: structure and naming reflect the problem domain, not technical boilerplate.

## Ports & Adapters / Hexagonal (`ports-and-adapters` template)

Opt-in lens when an initiative explicitly chooses inward-only dependency layering (`adapters -> application/ports -> domain model`, with configuration/wiring at the edge):

1. **Domain model**: pure entities, aggregates, value objects, invariants (zero framework/I/O imports).
2. **Application / use cases**: orchestration and outbound port contracts.
3. **Adapters / infrastructure**: concrete persistence, web, CLI, and external clients.

## Components, Slices & Repo-Native Layouts (`architecture-boundaries` + `layer-responsibility` + `c4-architecture`)

Any component-based, vertical-slice, modular-monolith, functional-core, or existing repo-native structure is first-class. Use `architecture-boundaries` to describe responsibilities and `layer-responsibility` child pages for individual modules, components, slices, or layers.

## Fitness functions

Whatever style the initiative chooses, add its most important rules as checks to the plan (`kind: "fitness-function"`) using the repository's own language and toolchain.
