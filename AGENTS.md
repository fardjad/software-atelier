# Agent instructions

## Dotenv safety

Never read, inspect, print, or place the contents of real `.env` files into model context. This includes all filename variants and nested files. Do not expose their contents in tool output, logs, diffs, or generated context. Applications and deterministic scripts may read them without exposing their contents.
