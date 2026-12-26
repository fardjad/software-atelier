import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import mermaid from "mermaid";
import { fitDiagramToContainer } from "./infrastructure/web/client/components/MarkdownViewer.tsx";

test.each([
  ["flowchart", "flowchart LR\n  A[One] --> B[Two]"],
  ["sequence", "sequenceDiagram\n  A->>B: Hello"],
  ["state", "stateDiagram-v2\n  [*] --> Ready"],
])(
  "resizing a %s diagram keeps the colors it refers to",
  async (name, source) => {
    mermaid.initialize({ startOnLoad: false, theme: "neutral" });
    const { svg } = await mermaid.render(`test-${name}`, source);
    const container = new Window().document.createElement("div");
    container.innerHTML = svg;
    const el = container.querySelector("svg") as unknown as SVGElement;

    fitDiagramToContainer(el);

    const style = el.getAttribute("style") ?? "";
    const used = new Set(
      [...el.outerHTML.matchAll(/var\((--_[\w-]+)/g)].map((m) => m[1]),
    );
    expect(used.size).toBeGreaterThan(0);
    for (const name of used) expect(style).toContain(`${name}:`);
    expect(el.style.maxWidth).toBe("none");
  },
);
