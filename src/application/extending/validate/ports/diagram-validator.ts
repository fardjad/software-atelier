import type {
  ExtractedMermaidBlock,
  MermaidParseFailure,
} from "../../../../model/index.ts";

/**
 * Outbound port for syntax-validating Mermaid diagram sources using a real Mermaid parser.
 */
export interface DiagramSyntaxValidator {
  validateMermaidBlocks(
    blocks: readonly ExtractedMermaidBlock[],
  ): Promise<readonly MermaidParseFailure[]>;
}
