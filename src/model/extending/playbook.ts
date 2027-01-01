import type { AccessBundle } from "../access/index.ts";
import type { AgentsBundle } from "../agents/index.ts";
import type { SignalsBundle } from "../signals/index.ts";
import {
  mergePageTemplates,
  type PageTemplate,
  type PhaseId,
  type WorkspaceBundle,
  type WorkspacePlaybook,
} from "../workspace/index.ts";
import type {
  ArchiveContext,
  ArchiveResult,
  UnarchiveContext,
  UnarchiveResult,
} from "./archive-hook.ts";
import type { DeletePagesContext, DeletePagesResult } from "./delete-hook.ts";
import type { Operation } from "./operations.ts";
import type { RecordDeleteContext, RecordSaveContext } from "./record-save.ts";
import type { PlaybookValidator } from "./validation.ts";

export interface PlaybookSidebarViewManifest {
  readonly id: string;
  readonly label: string;
  readonly collection?: string;
  readonly phase?: PhaseId;
  readonly order?: number;
}

export interface Playbook extends WorkspacePlaybook {
  /** Optional target playbook ID when an Extension extends an existing Playbook. */
  readonly extendsPlaybookId?: string;
  readonly sidebarViews?: readonly PlaybookSidebarViewManifest[];
  readonly skillFragment?: string;
}

/**
 * Unified public contract implemented identically by the Embedded Playbook and any Extension.
 */
export interface PlaybookBundle
  extends AccessBundle,
    WorkspaceBundle,
    SignalsBundle,
    AgentsBundle {
  readonly manifest: Playbook;
  readonly validators?: readonly PlaybookValidator[];
  /** What agents can do in one call in an initiative that uses this Playbook. */
  readonly operations?: readonly Operation[];
  /**
   * Runs before Core saves a record, whichever way it is saved. Returns the data to save, or
   * throws an error that explains why the record cannot be saved.
   */
  readonly checkRecordSave?: (
    ctx: RecordSaveContext,
  ) => Readonly<Record<string, unknown>>;
  /**
   * Runs before Core deletes a record, whichever way it is deleted. Throws an error that explains
   * why the record cannot be deleted.
   */
  readonly checkRecordDelete?: (ctx: RecordDeleteContext) => void;
  /**
   * Runs before Core archives pages. Says what the iteration keeps, and takes the records out that
   * leave with the pages. If it throws an error, nothing is archived, so check everything before
   * the first change.
   */
  readonly onArchive?: (
    ctx: ArchiveContext,
  ) => Promise<ArchiveResult> | ArchiveResult;
  /**
   * Runs before Core brings pages back from iterations. Restores the records that left with them,
   * and says what each iteration still keeps. If it throws an error, nothing comes back.
   */
  readonly onUnarchive?: (
    ctx: UnarchiveContext,
  ) => Promise<UnarchiveResult> | UnarchiveResult;
  /**
   * Says what goes with pages that somebody deletes, or wants to. Core shows it first, and then
   * does exactly that. If it throws an error, nothing is deleted.
   */
  readonly onDeletePages?: (ctx: DeletePagesContext) => DeletePagesResult;
  /**
   * Adds routes of its own. Core passes a router that it mounts below the initiative, at
   * `playbooks/<id>/`, and never the app itself or a path in the workspace.
   */
  readonly registerServerRoutes?: (ctx: unknown) => void | Promise<void>;
}

export function mergePlaybooks(
  registeredPlaybooks: readonly Playbook[],
  extensionPlaybooks: readonly Playbook[],
  extensionTemplatesByPlaybook: Readonly<
    Record<string, readonly PageTemplate[]>
  > = {},
): readonly Playbook[] {
  const byId = new Map<string, Playbook>();
  const own = ({ id, templates }: Playbook) =>
    templates.map((t) => ({ ...t, playbook: id }));
  for (const pb of registeredPlaybooks) {
    const extra = extensionTemplatesByPlaybook[pb.id] ?? [];
    byId.set(pb.id, {
      ...pb,
      templates: mergePageTemplates(own(pb), extra),
    });
  }
  for (const ext of extensionPlaybooks) {
    const base = ext.extendsPlaybookId
      ? byId.get(ext.extendsPlaybookId)
      : undefined;
    if (base) {
      byId.set(base.id, {
        ...base,
        templates: mergePageTemplates(base.templates, own(ext)),
      });
      continue;
    }
    const extra = extensionTemplatesByPlaybook[ext.id] ?? [];
    byId.set(ext.id, {
      ...ext,
      templates: mergePageTemplates(own(ext), extra),
    });
  }
  return Array.from(byId.values());
}

export function resolvePlaybook(
  playbookId: string | undefined,
  playbooks: readonly Playbook[],
  fallback?: Playbook,
): Playbook {
  const resolved =
    playbooks.find((p) => p.id === playbookId) ?? playbooks[0] ?? fallback;
  if (!resolved) {
    throw new Error(
      `No playbooks registered (requested "${playbookId ?? "default"}")`,
    );
  }
  return resolved;
}
