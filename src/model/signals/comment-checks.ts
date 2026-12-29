import type {
  CollectionRecordsMap,
  Page,
  PhaseId,
  ValidationIssue,
  WorkspacePlaybook,
} from "../workspace/index.ts";
import { commentAnchorStatus } from "./comment-anchors.ts";
import type { Comment, CommentTarget } from "./comments.ts";

/** What an open comment is about, if somebody deleted it. */
function missingTarget(
  target: CommentTarget,
  known: {
    readonly pageSlugs: ReadonlySet<string>;
    readonly validPhases: ReadonlySet<string>;
    readonly records: CollectionRecordsMap | undefined;
  },
): string | null {
  const { id, artifactId } = target;
  const [, collection, ...rest] = artifactId?.split(":") ?? [];
  if (artifactId?.startsWith("record:") && collection && known.records) {
    const recordId = rest.join(":");
    const list = known.records[collection] ?? [];
    if (!list.some((r) => r.id === recordId)) {
      return `record "${collection}:${recordId}"`;
    }
  }
  const slug =
    target.textSelection?.pageSlug ??
    (target.kind === "section" ? id.split("#")[0] : undefined);
  if (slug) return known.pageSlugs.has(slug) ? null : `page "${slug}"`;
  const isPlace =
    known.validPhases.has(id) ||
    id === "impact" ||
    id.includes(":") ||
    id.startsWith("ws-");
  return target.kind === "page" && !isPlace && !known.pageSlugs.has(id)
    ? `page "${id}"`
    : null;
}

/** What the checks of comments read. */
export interface CommentCheckInput {
  readonly pages: readonly Page[];
  readonly playbook?: Pick<WorkspacePlaybook, "phases">;
  readonly records?: CollectionRecordsMap;
  readonly comments?: readonly Comment[];
  /** Comment IDs whose task is currently running (excluded from lost-text warnings). */
  readonly runningCommentIds?: ReadonlySet<string>;
}

/** Finds open comments whose page, record, or quoted text is gone. */
export function checkComments(
  input: CommentCheckInput,
): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const pageSlugs = new Set(input.pages.map((p) => p.slug));
  const validPhases = new Set<PhaseId>(
    (input.playbook?.phases ?? []).map((p) => p.id),
  );
  // Orphaned open comments on deleted pages and records, and comments whose quoted text is gone
  let pagesBySlug: ReadonlyMap<string, Page> | undefined;
  let savedTextCache: Map<string, string> | undefined;
  for (const comment of input.comments ?? []) {
    if (comment.status === "resolved" || comment.context?.selfDev) continue;
    const missing = missingTarget(comment.target, {
      pageSlugs,
      validPhases,
      records: input.records,
    });
    if (missing) {
      issues.push({
        severity: "warning",
        category: "comment",
        code: "comment-orphaned-target",
        artifactId: `comment:${comment.id}`,
        location: `comment:${comment.id}`,
        message: `Open comment "${comment.id}" targets missing ${missing}.`,
      });
      continue;
    }
    if (input.runningCommentIds?.has(comment.id)) continue;
    const sel = comment.target.textSelection;
    if (
      comment.target.kind === "text-selection" &&
      sel?.pageSlug &&
      sel.savedAnchor === true
    ) {
      pagesBySlug ??= new Map(input.pages.map((p) => [p.slug, p]));
      savedTextCache ??= new Map();
      if (
        commentAnchorStatus(comment, pagesBySlug, savedTextCache) === "lost"
      ) {
        const preview =
          sel.quote.length > 60 ? `${sel.quote.slice(0, 60)}…` : sel.quote;
        issues.push({
          severity: "warning",
          category: "comment",
          code: "comment-lost-text",
          artifactId: `comment:${comment.id}`,
          location: `comment:${comment.id}`,
          message: `Open comment "${comment.id}" on page "${sel.pageSlug}" quotes text that is no longer on the page: "${preview}".`,
        });
      }
    }
  }

  return issues;
}
