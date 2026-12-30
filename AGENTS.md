# Agent instructions

## Project docs

Keep this file short, and put project rules in the pages it links to.

- Before you change code, read [Code organization](docs/maintainers/reference/code-organization.md).
- Before you change anything else, find the page about it in the [documentation index](docs/README.md), and read it.
- If `HERDR_ENV` is `1`, or before you change the data format of the workspace, read [Run Atelier while you work on it](docs/maintainers/how-to/run-atelier-while-working-on-it.md).

## Dotenv safety

Never read, inspect, print, or place the contents of real `.env` files into model context. This includes all filename variants and nested files. Do not expose their contents in tool output, logs, diffs, or generated context. Applications and deterministic scripts may read them without exposing their contents.

## Answers about the workspace

Write anything that belongs to the Atelier workspace there by default, and not in the chat. This includes findings, comparisons, proposals, explanations of its content, and questions for the user. Update the page or record that it is about, or create one if none fits.

Then say in the chat only where the user can find it, with a link, and what they should do next in Atelier. Do not repeat the content. Answer in the chat if the user asks for that.
