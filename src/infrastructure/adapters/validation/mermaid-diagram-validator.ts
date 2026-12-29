import type { DiagramSyntaxValidator } from "../../../application/ports/diagram-validator.ts";
import type {
  ExtractedMermaidBlock,
  MermaidParseFailure,
} from "../../../model/index.ts";

interface MermaidParserModule {
  initialize(config: Record<string, unknown>): void;
  parse(text: string): Promise<unknown>;
}

let cachedMermaidPromise: Promise<MermaidParserModule> | null = null;

async function loadHeadlessMermaid(): Promise<MermaidParserModule> {
  if (!cachedMermaidPromise) {
    cachedMermaidPromise = (async () => {
      // Provide a minimal DOM window before Mermaid initializes DOMPurify (browser builds already have window).
      if (
        typeof globalThis.window === "undefined" ||
        typeof globalThis.document === "undefined"
      ) {
        const { Window } = await import("happy-dom");
        const win = new Window();
        const g = globalThis as Record<string, unknown>;
        g.window = win;
        g.document = win.document;
        g.Element = win.Element;
        g.Node = win.Node;
        g.DOMParser = win.DOMParser;
      }
      const mod = await import("mermaid");
      const mermaid = (mod.default ?? mod) as MermaidParserModule;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "loose",
        suppressErrorRendering: true,
      });
      return mermaid;
    })();
  }
  return cachedMermaidPromise;
}

function formatParseError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lines = raw
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  return lines.slice(0, 4).join(" | ").slice(0, 400);
}

/**
 * Infrastructure adapter that parses Mermaid sources with the real bundled Mermaid v11 parser
 * (using happy-dom in headless server/CLI contexts so DOMPurify initializes cleanly).
 */
export class MermaidDiagramValidator implements DiagramSyntaxValidator {
  async validateMermaidBlocks(
    blocks: readonly ExtractedMermaidBlock[],
  ): Promise<readonly MermaidParseFailure[]> {
    if (blocks.length === 0) return [];
    const mermaid = await loadHeadlessMermaid();
    const failures: MermaidParseFailure[] = [];

    for (const block of blocks) {
      try {
        await mermaid.parse(block.source);
      } catch (err) {
        failures.push({
          artifactId: block.artifactId,
          location: block.location,
          message: formatParseError(err),
        });
      }
    }

    return failures;
  }
}
