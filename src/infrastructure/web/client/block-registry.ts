import type { ReactNode } from "react";
import type {
  Comment,
  CommentTarget,
  DocumentTemplate,
  PageDocument,
} from "../../../model/index.ts";

export interface CustomBlockRenderProps {
  readonly blockId: string;
  readonly page: PageDocument;
  readonly template: DocumentTemplate;
  readonly comments: readonly Comment[];
  readonly onSelectTarget: (target: CommentTarget) => void;
  readonly onFocusComment?: (commentId: string) => void;
  readonly onNavigatePage?: (slug: string) => void;
}

export type CustomBlockRenderer = (props: CustomBlockRenderProps) => ReactNode;

export interface WorkspaceClientExtension {
  readonly id?: string;
  readonly blocks: Readonly<Record<string, CustomBlockRenderer>>;
}

const registry = new Map<string, CustomBlockRenderer>();

export function registerCustomBlocks(
  blocks: Readonly<Record<string, CustomBlockRenderer>>,
): void {
  for (const [id, renderer] of Object.entries(blocks)) {
    registry.set(id, renderer);
  }
}

export function resolveCustomBlock(
  blockId: string,
): CustomBlockRenderer | undefined {
  return registry.get(blockId);
}

export function listRegisteredCustomBlocks(): readonly string[] {
  return Array.from(registry.keys()).sort();
}
