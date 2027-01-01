import {
  type CollectionRecordsMap,
  type Page,
  placeholdersIn,
} from "../../../../model/index.ts";
import type { Question } from "../../model/decisions/index.ts";

type Data = Readonly<Record<string, unknown>>;

/** The diagrams and questions that these pages show, as they are now. */
export function shownRecords(
  pages: readonly Pick<Page, "body">[],
  records: CollectionRecordsMap,
): { readonly diagrams: readonly Data[]; readonly questions: readonly Data[] } {
  const shown = pages.flatMap((p) => placeholdersIn(p.body));
  const pick = (collection: string, ids: ReadonlySet<string>) =>
    (records[collection] ?? [])
      .filter((r) => ids.has(r.id))
      .map((r) => ({ ...r.data, id: r.id }));
  const idsOf = (kind: string) =>
    shown.filter((h) => h.kind === kind).map((h) => h.id);
  const questions = pick("questions", new Set(idsOf("question")));
  const inOptions = questions.flatMap((q) =>
    ((q as unknown as Question).options ?? []).flatMap(
      (o) => o.diagramId ?? [],
    ),
  );
  return {
    diagrams: pick("diagrams", new Set([...idsOf("diagram"), ...inOptions])),
    questions,
  };
}
