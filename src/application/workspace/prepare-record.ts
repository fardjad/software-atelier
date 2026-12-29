import type {
  ChangeOrigin,
  CollectionRecord,
  CollectionRecordsMap,
  CollectionSpec,
  Comment,
  Iteration,
  Page,
  RecordSaveContext,
  UserMessage,
} from "../../model/index.ts";

export interface RecordState {
  readonly playbook: { readonly id: string };
  readonly pages: readonly Page[];
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
  readonly comments: readonly Comment[];
}

/** Validates a record and lets the Playbook check it, without saving it. */
export function prepareRecord(
  state: RecordState,
  collection: string,
  id: string,
  data: Readonly<Record<string, unknown>>,
  ports: {
    readonly playbooks: {
      activeCollections(playbookId: string): readonly CollectionSpec[];
    };
    readonly check: {
      checkRecordSave(
        playbookId: string,
        record: RecordSaveContext,
      ): Readonly<Record<string, unknown>>;
    };
    readonly host: {
      author(): {
        readonly origin: ChangeOrigin;
        readonly messages: readonly UserMessage[];
      };
    };
  },
): CollectionRecord {
  const playbookId = state.playbook.id;
  const spec = ports.playbooks
    .activeCollections(playbookId)
    .find((c) => c.id === collection);
  const now = new Date().toISOString();
  const candidate = {
    ...data,
    ...(spec?.cardinality !== "singleton" && !data.id ? { id } : {}),
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : now,
  };
  const validated = spec ? spec.validate(candidate) : candidate;
  return {
    id,
    collection,
    data: ports.check.checkRecordSave(playbookId, {
      collection,
      id,
      input: data,
      data: validated,
      previous: state.records[collection]?.find((r) => r.id === id) ?? null,
      pages: state.pages,
      iterations: state.iterations,
      records: state.records,
      comments: state.comments,
      ...ports.host.author(),
    }),
    updatedAt: now,
  };
}
