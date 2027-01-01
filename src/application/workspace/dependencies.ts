/** What drift is evaluated from, and recording what was saved. */
import {
  type AlignmentPolicy,
  type ArtifactId,
  type CollectionRecordsMap,
  type CollectionSpec,
  type DependencyBaseline,
  type DependencyEvaluationInput,
  type Iteration,
  type Page,
  type PageTemplate,
  type Playbook,
  recordSavedArtifacts,
} from "../../model/index.ts";

/** The content of an initiative that drift depends on. */
export interface ContentState {
  readonly pages: readonly Page[];
  readonly records: CollectionRecordsMap;
  readonly iterations: readonly Iteration[];
  readonly templates: readonly PageTemplate[];
  readonly playbook: Playbook;
}

export interface DependencyPlaybooks {
  activeBundle(
    playbookId: string,
  ): { readonly alignment?: AlignmentPolicy } | undefined;
  activeCollections(playbookId: string): readonly CollectionSpec[];
}

export function dependencyInput(
  state: ContentState,
  playbooks: DependencyPlaybooks,
): DependencyEvaluationInput {
  const bundle = playbooks.activeBundle(state.playbook.id);
  return {
    pages: state.pages,
    records: state.records,
    iterations: state.iterations,
    collections: playbooks.activeCollections(state.playbook.id),
    templates: state.templates,
    playbook: state.playbook,
    ...(bundle?.alignment ? { alignmentPolicy: bundle.alignment } : {}),
  };
}

/** Call this after saving, with the content from before the save. */
export async function recordSaved(
  store: {
    getSnapshot(): Promise<ContentState>;
    getDependencyBaseline(): Promise<DependencyBaseline>;
    saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;
  },
  playbooks: DependencyPlaybooks,
  before: ContentState,
  savedIds: readonly ArtifactId[],
): Promise<void> {
  const after = await store.getSnapshot();
  await store.saveDependencyBaseline(
    recordSavedArtifacts(
      dependencyInput(before, playbooks),
      dependencyInput(after, playbooks),
      await store.getDependencyBaseline(),
      savedIds,
      new Date().toISOString(),
    ),
  );
}
