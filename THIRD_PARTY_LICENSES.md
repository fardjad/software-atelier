# Third-Party Licenses & Attributions

## mattpocock/skills (MIT License)

`references/domain-modeling.md` and `references/grilling.md` are adapted from Matt Pocock's `domain-modeling`, `grilling`, and `grill-with-docs` skills (`https://github.com/mattpocock/skills`).

```text
MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Bundled runtime dependencies

Prebuilt web assets (`dist/client/client.js`, static site exports) and standalone compiled binaries bundle third-party open-source packages under permissive licenses:

- **React & React DOM** (`react`, `react-dom`) — MIT License, Meta Platforms, Inc.
- **Mermaid** (`mermaid`, including D3, Dagre, Cytoscape, DOMPurify) — MIT / ISC / BSD-3-Clause / Apache-2.0
- **React Markdown & plugins** (`react-markdown`, `remark-gfm`, `rehype-highlight`, `highlight.js`) — MIT / BSD-3-Clause
- **xterm.js** (`@xterm/xterm`, `@xterm/addon-fit`) — MIT License
- **Lucide React** (`lucide-react`) — ISC License
- **Tailwind CSS** (`tailwindcss`) — MIT License, Tailwind Labs, Inc.
- **Hono** (`hono`) — MIT License
- **Zod** (`zod`) — MIT License
- **MiniSearch** (`minisearch`) — MIT License
- **YAML** (`yaml`) — ISC License
- **Happy DOM** (`happy-dom`) — MIT License

Full license texts for every transitive npm dependency are included in each package's `LICENSE` file in `node_modules` when installed via npm/Bun.

## Standalone binaries (Bun runtime)

Standalone executables distributed via GitHub Releases are compiled with [Bun](https://bun.sh) (`bun build --compile`). Bun is licensed under the MIT License and embeds WebKit/JavaScriptCore components licensed under BSD-2-Clause and LGPL-2.1. See <https://github.com/oven-sh/bun/blob/main/LICENSE.md> for full Bun runtime notices.

- **Pi** (`@earendil-works/pi-coding-agent`, `@earendil-works/pi-ai`, `@earendil-works/pi-tui`, and the other `@earendil-works/pi-*` packages): MIT License, Mario Zechner and Earendil Works
- **Packages that Pi needs** (such as the SDKs of Anthropic, AWS, Google, and OpenAI): MIT / Apache-2.0 / BSD-3-Clause / ISC / BlueOak-1.0.0 / 0BSD
- **Photon** (`@silvia-odwyer/photon-node`): Apache-2.0 License
- **QuickJS** (`quickjs-wasi`): MIT License
- **marked and highlight.js**, in sessions that `/export` writes: MIT License, MarkedJS and Christopher Jeffrey; BSD-3-Clause License, Ivan Sagalaev
