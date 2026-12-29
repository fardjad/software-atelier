/**
 * What a Playbook or an extension brings, as its command and its routes offer it. Core creates
 * both from this, so a Playbook needs no code for them.
 */
import {
  type CollectionSpec,
  isCoreAction,
  type Operation,
  type PageTemplate,
  type Playbook,
  type PlaybookBundle,
  type PlaybookPhase,
} from "../../model/index.ts";

export interface Contributor {
  readonly id: string;
  /** An extension without a Playbook of its own can still add to another one. */
  readonly kind: "playbook" | "extension";
  readonly name: string;
  /** Only initiatives with this Playbook can use it. Missing if all can. */
  readonly playbookId?: string;
  readonly collections: readonly CollectionSpec[];
  /** Operations that belong to its Playbook. */
  readonly operations: readonly Operation[];
  /** Operations that work with every Playbook. */
  readonly operationsForAll: readonly Operation[];
  readonly templates: readonly PageTemplate[];
  readonly phases: readonly PlaybookPhase[];
  /** The kinds of signals that it sends, besides those of Core. */
  readonly signalActions: readonly string[];
}

export function contributorOf(
  id: string,
  manifest: Playbook | undefined,
  bundle:
    | Pick<PlaybookBundle, "collections" | "operations" | "signalActions">
    | undefined,
  operationsForAll: readonly Operation[] = [],
): Contributor {
  const playbookId = manifest && (manifest.extendsPlaybookId ?? manifest.id);
  const templates = (manifest?.templates ?? []).map((t) => ({
    ...t,
    playbook: id,
  }));
  const fromTemplates = templates.flatMap((t) =>
    (t.actions ?? []).map((a) => a.signalAction),
  );
  return {
    id,
    kind: playbookId === id ? "playbook" : "extension",
    name: manifest?.name ?? id,
    ...(playbookId ? { playbookId } : {}),
    collections: bundle?.collections ?? [],
    operations: bundle?.operations ?? [],
    operationsForAll,
    templates,
    phases: manifest?.phases ?? [],
    signalActions: [
      ...new Set([...(bundle?.signalActions ?? []), ...fromTemplates]),
    ].filter((action) => !isCoreAction(action)),
  };
}

export const allOperationsOf = (
  contributor: Contributor,
): readonly Operation[] => [
  ...new Set([...contributor.operations, ...contributor.operationsForAll]),
];

/** Without `run`, which is code. */
export const describeOperation = ({
  run: _run,
  text: _text,
  ...description
}: Operation): Omit<Operation, "run" | "text"> => description;

export const describePhases = (phases: readonly PlaybookPhase[]) =>
  [...phases]
    .sort((a, b) => a.order - b.order)
    .map(({ id, label, order, defaultEnabled }) => ({
      id,
      label,
      order,
      defaultEnabled,
    }));

/** The initiative uses another Playbook than the one that was asked. */
export class OtherPlaybookError extends Error {
  constructor(
    contributor: Contributor,
    initiative: { readonly id: string; readonly playbookId: string },
  ) {
    super(
      `The initiative "${initiative.id}" uses the Playbook "${initiative.playbookId}", and not "${contributor.playbookId}". Use \`atelier ${initiative.playbookId}\` for it.`,
    );
    this.name = "OtherPlaybookError";
  }
}

export function collectionIn(
  contributor: Contributor,
  collection: string,
): CollectionSpec {
  const spec = contributor.collections.find((c) => c.id === collection);
  if (spec) return spec;
  const known = contributor.collections.map((c) => c.id).join(", ");
  throw new Error(
    `"${contributor.id}" has no collection "${collection}". ${known ? `It has ${known}.` : "It has none."}`,
  );
}
