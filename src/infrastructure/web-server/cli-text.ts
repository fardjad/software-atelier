/**
 * What the commands of the CLI print for a person or a model that runs them. With `--format json`,
 * they print JSON instead, and none of this is used.
 */

import type { InitiativeSnapshot } from "../../application/extending/index.ts";
import type { FinishOutcome } from "../../application/signals/index.ts";
import type {
  DeletedPages,
  Unarchived,
} from "../../application/workspace/index.ts";
import {
  type CollectionRecord,
  type Comment,
  commentAnchorStatus,
  computePageRevision,
  computeRecordRevision,
  type InitiativeDriftReport,
  type InitiativeSummary,
  type Iteration,
  oneLine,
  type Page,
  type PageTemplate,
  type ValidationReport,
} from "../../model/index.ts";
import {
  artifactText,
  type Drifted,
  type List,
  listText,
  pageLine,
  TEXT_LIMIT,
  type TextLimit,
} from "../shared/agent-text.ts";

export const NO_LIMIT: TextLimit = {
  lines: Number.POSITIVE_INFINITY,
  bytes: Number.POSITIVE_INFINITY,
};

/** Which part of a list to print. */
export interface ListView {
  readonly from?: number | undefined;
  readonly limit: TextLimit;
}

/** The view that `--from` and `--no-limit` ask for. */
export function listView(
  from: string | undefined,
  noLimit: boolean | undefined,
): ListView {
  const first = from === undefined ? undefined : Number(from);
  if (first !== undefined && !(Number.isInteger(first) && first > 0)) {
    throw new Error("--from must be the number of an entry, such as 1.");
  }
  return { from: first, limit: noLimit ? NO_LIMIT : TEXT_LIMIT };
}

/** How to get the rest of a list. */
export const onCommandLine =
  (hint = "") =>
  (next: number): string =>
    `For the next ones, add --from ${next}.${hint ? ` ${hint}` : ""} For all of them, add --no-limit.`;

export const cliList = (
  view: ListView,
  list: Omit<List, "from" | "more"> & { readonly more?: List["more"] },
): string =>
  listText({ more: onCommandLine(), ...list, from: view.from }, view.limit);

/**
 * A text that is over the limit shows its first lines and says how many there are. It is for the
 * text of an operation, which cannot be run again only to see the rest.
 */
export function limitedText(text: string, { limit }: ListView): string {
  const lines = text.split("\n");
  let bytes = 0;
  let shown = 0;
  for (const line of lines) {
    bytes += Buffer.byteLength(line) + 1;
    if (shown > 0 && (shown >= limit.lines || bytes > limit.bytes)) break;
    shown++;
  }
  if (shown === lines.length) return text;
  return [
    ...lines.slice(0, shown),
    `These are ${shown} of ${lines.length} lines. --no-limit shows all of them. Do not run an operation again that saved something, but read what it saved.`,
  ].join("\n");
}

// --- Pages and records ---

const completePage = (page: Page, drifted: Drifted): string =>
  artifactText(
    {
      ...page,
      id: `page:${page.slug}`,
      revision: computePageRevision(page),
    },
    drifted,
  );

export const completeRecord = (
  record: CollectionRecord,
  drifted: Drifted,
): string =>
  artifactText(
    {
      id: `record:${record.collection}:${record.id}`,
      revision: computeRecordRevision(record),
      record,
    },
    drifted,
  );

export function pageText(
  page: Page,
  drifted: Drifted,
  guidance: boolean,
): string {
  const { guidance: _, ...rest } = page;
  return completePage(guidance ? page : rest, drifted);
}

export function pageListText(
  pages: readonly Page[],
  {
    phase,
    drifted,
    complete,
    view,
  }: {
    readonly phase: string | undefined;
    readonly drifted: Drifted;
    /** With `--verbose`, each page as a whole. */
    readonly complete: boolean;
    readonly view: ListView;
  },
): string {
  return cliList(view, {
    entries: pages.map((page) =>
      complete ? completePage(page, drifted) : pageLine(page, drifted),
    ),
    what: phase ? `Pages in the phase ${phase}` : "Pages",
    empty: phase
      ? `There are no pages in the phase ${phase}.`
      : "There are no pages yet.",
  });
}

const commentText = (comment: Comment): string => {
  const { id, status, author, replyTo, target, context, body } = comment;
  const quote = target.textSelection?.quote ?? context?.targetExcerpt;
  return [
    `comment ${id}  ${status}, by ${author}${replyTo ? `, reply to ${replyTo}` : ""}`,
    ...(target.label ? [`  on: ${oneLine(target.label)}`] : []),
    ...(quote ? [`  quote: ${JSON.stringify(quote)}`] : []),
    ...body.split("\n").map((line) => `  ${line}`),
  ].join("\n");
};

const MAX_IDS = 50;

const idsText = (ids: readonly string[], { limit }: ListView): string => {
  if (ids.length === 0) return "none";
  const shown = limit === NO_LIMIT ? ids : ids.slice(0, MAX_IDS);
  const rest = ids.length - shown.length;
  return `${shown.join(", ")}${rest > 0 ? `, and ${rest} more, ${ids.length} in all (--no-limit names them)` : ""}`;
};

/** A page or a record with what it builds on, what builds on it, and its comments. */
export function artifactContextText(
  id: string,
  {
    artifact,
    driftNode,
    directUpstreams,
    directDownstreams,
    relatedComments,
  }: {
    readonly artifact: unknown;
    readonly driftNode: unknown;
    readonly directUpstreams: readonly string[];
    readonly directDownstreams: readonly string[];
    readonly relatedComments: readonly Comment[];
  },
  view: ListView,
): string {
  if (!artifact) {
    return `There is no page or record "${id}". \`atelier outline\` lists the pages, and \`atelier <id> record list <collection>\` the records.`;
  }
  const drift = driftNode as {
    readonly drifted: boolean;
    readonly driftReasons: readonly { readonly upstreamId: string }[];
  } | null;
  const drifted: Drifted = new Map(
    drift?.drifted ? [[id, drift.driftReasons.map((r) => r.upstreamId)]] : [],
  );
  const isPage = !id.startsWith("record:");
  const page = isPage ? (artifact as Page) : null;
  const pagesBySlug = page ? new Map([[page.slug, page]]) : null;
  const textCache = page ? new Map<string, string>() : undefined;
  return [
    isPage
      ? completePage(artifact as Page, drifted)
      : completeRecord(artifact as CollectionRecord, drifted),
    "",
    `builds on: ${idsText(directUpstreams, view)}`,
    `used by: ${idsText(directDownstreams, view)}`,
    cliList(view, {
      entries: relatedComments.map((c) => {
        const line = commentText(c);
        if (
          pagesBySlug &&
          commentAnchorStatus(c, pagesBySlug, textCache) === "lost"
        ) {
          return `${line} [Unanchored: quoted text is no longer on the page]`;
        }
        return line;
      }),
      what: "Open comments",
      empty: "Open comments: none.",
    }),
  ].join("\n");
}

export function driftText(
  drift: InitiativeDriftReport,
  all: boolean,
  view: ListView,
): string {
  const nodes = all ? drift.nodes : drift.nodes.filter((n) => n.drifted);
  return cliList(view, {
    head: [
      `Drifted: ${drift.driftedCount}. Up to date: ${drift.upToDateCount}.`,
    ],
    entries: nodes.map((node) => {
      const state = node.drifted ? "drifted" : "up to date";
      const because = node.driftReasons.map((r) => r.upstreamId).join(", ");
      return `${node.id}  [${node.phase}${all ? `, ${state}` : ""}]  ${oneLine(node.label)}${because ? `  changed: ${because}` : ""}`;
    }),
    what: all ? "All pages and records" : "Drifted pages and records",
    empty: all ? "There are no pages or records." : "Nothing is drifted.",
    ...(nodes.length > 0
      ? { tail: ["`atelier artifact get <id>` shows what one builds on."] }
      : {}),
  });
}

export function validationText(
  { valid, summary, issues }: ValidationReport,
  failed: boolean,
  view: ListView,
): string {
  const counts = `${summary.pageCount} pages, ${summary.recordCount} records, ${summary.inlineMermaidCount} inline Mermaid blocks (${summary.errorCount} errors, ${summary.warningCount} warnings)`;
  const head = !failed
    ? `Workspace valid: ${counts}.`
    : valid
      ? `Workspace valid, but --strict fails for a warning: ${counts}.`
      : `Workspace not valid: ${counts}.`;
  if (issues.length === 0) return head;
  const rank = { error: 0, warning: 1, info: 2 };
  return cliList(view, {
    head: [head],
    entries: [...issues]
      .sort((a, b) => rank[a.severity] - rank[b.severity])
      .map(
        (i) =>
          `${i.severity}  ${i.artifactId} (${i.location})  ${i.code}, rule of ${i.foundBy}: ${oneLine(i.message)}${i.suggestion ? `\n  ${oneLine(i.suggestion)}` : ""}`,
      ),
    what: "Issues",
    empty: "",
  });
}

// --- Initiatives, Playbooks, and iterations ---

export function initiativesText(
  initiatives: readonly InitiativeSummary[],
  refused: readonly { readonly reason: string }[],
  view: ListView,
): string {
  return cliList(view, {
    entries: [
      ...initiatives.map(
        (i) =>
          `${i.id}  ${oneLine(i.title)} (Playbook ${i.playbookId})${i.goal ? `: ${oneLine(i.goal)}` : ""}`,
      ),
      ...refused.map((r) => `cannot be used: ${oneLine(r.reason)}`),
    ],
    what: "Initiatives",
    empty: "This workspace has no initiative.",
  });
}

/** `initiative get` has everything as JSON, which is far too much to read. */
export function initiativeText({
  initiative,
  pages,
  records,
  comments,
  iterations,
  drift,
}: InitiativeSnapshot): string {
  const counts = Object.entries(records).map(
    ([name, list]) => `${name} ${list.length}`,
  );
  return [
    `${oneLine(initiative.title)} (${initiative.id}), Playbook ${initiative.playbookId}`,
    `Goal: ${oneLine(initiative.goal)}`,
    `Phases: ${initiative.enabledPhases.join(", ")}`,
    `Created ${initiative.createdAt}, changed ${initiative.updatedAt}`,
    `Pages: ${pages.length}. Records: ${counts.join(", ") || "none"}. Comments: ${comments.length}. Iterations: ${iterations.length}. Drifted: ${drift.driftedCount}.`,
    "This is a summary. `atelier outline` lists the pages, and --format json prints everything.",
  ].join("\n");
}

export const namedText = (
  items: readonly { readonly name: string; readonly description: string }[],
  what: string,
  view: ListView,
): string =>
  cliList(view, {
    entries: items.map((i) => `${i.name}  ${oneLine(i.description)}`),
    what,
    empty: "There is none.",
  });

export function templatesText(
  templates: readonly PageTemplate[],
  complete: boolean,
  view: ListView,
): string {
  return cliList(view, {
    entries: templates.map((t) =>
      complete
        ? JSON.stringify(t, null, 1)
        : `${t.id}  [${t.defaultPhase}]  ${oneLine(t.label)}: ${oneLine(t.description)}`,
    ),
    what: "Page templates",
    empty: "There are no page templates.",
    ...(complete ? {} : { tail: ["--verbose shows each one completely."] }),
  });
}

const iterationText = (iteration: Iteration, complete: boolean): string => {
  const { id, number, closedAt, summary, pagesByPhase } = iteration;
  const head = `${id}  #${number}, archived ${closedAt}  ${oneLine(summary) || "(no summary)"}`;
  if (!complete)
    return `${head}  [${Object.keys(pagesByPhase).join(", ") || "no pages"}]`;
  return [
    head,
    ...Object.entries(pagesByPhase).flatMap(([phase, pages]) => [
      `  ${phase}:`,
      ...pages.map(
        (p) => `    ${p.slug}  ${oneLine(p.title)}${p.copy ? " (copy)" : ""}`,
      ),
    ]),
    ...(iteration.reasons ?? []).flatMap(({ page, missing, reason, basis }) => [
      `  ${page} was not ready (${missing.join(", ") || "not settled"}): ${oneLine(reason)}`,
      ...(basis ? [`    decided in: ${JSON.stringify(basis)}`] : []),
    ]),
    ...Object.entries(iteration.collections ?? {}).map(
      ([name, ids]) => `  ${name}: ${ids.join(", ")}`,
    ),
  ].join("\n");
};

export function iterationsText(
  iterations: readonly Iteration[],
  complete: boolean,
  view: ListView,
): string {
  return cliList(view, {
    entries: iterations.map((it) => iterationText(it, complete)),
    what: "Iterations",
    empty: "There are no iterations yet.",
  });
}

export function archivedText(iteration: Iteration, complete: boolean): string {
  return `Archived in iteration ${iterationText(iteration, complete)}`;
}

export const unarchivedText = ({
  pages,
  iterations,
  removed,
}: Unarchived): string =>
  [
    `Back in their phases, from ${iterations.map((n) => `iteration #${n}`).join(", ")}: ${pages.join(", ")}`,
    ...(removed.length > 0
      ? [
          `Nothing is left in ${removed.map((n) => `iteration #${n}`).join(", ")}, so it is gone.`,
        ]
      : []),
  ].join("\n");

const OUTCOMES: readonly (readonly [
  DeletedPages["effects"][number]["outcome"],
  string,
])[] = [
  ["deleted", "Deleted"],
  ["removed", "Marked as removed"],
  ["kept", "Stays"],
  ["restored", "Applies again"],
];

export const deletedText = (
  { pages, keptPages, effects, needsBasis, revision }: DeletedPages,
  isPreview: boolean,
): string => {
  const all = [
    ...pages.map(({ slug, title }) => ({
      ...{ kind: "Page", title: `${title}" (${slug})`, because: undefined },
      outcome: "deleted",
    })),
    ...keptPages.map(({ slug, title }) => ({
      ...{ kind: "Page", title: `${title}" (${slug})`, outcome: "kept" },
      because: "Something else needs it",
    })),
    ...effects.map((e) => ({ ...e, title: `${e.title}"` })),
  ];
  return [
    ...(isPreview ? ["Nothing was changed. This would happen:"] : []),
    ...OUTCOMES.flatMap(([outcome, label]) => {
      const lines = all.filter((e) => e.outcome === outcome);
      return lines.length === 0
        ? []
        : [
            `${label}:`,
            ...lines.map(
              ({ kind, title, because }) =>
                `- ${kind} "${title}${because ? `. ${because}.` : ""}`,
            ),
          ];
    }),
    ...(isPreview && needsBasis
      ? ["The user accepted some of this, so it needs --basis."]
      : []),
    ...(isPreview
      ? [`To delete exactly this, pass --if-revision ${revision}.`]
      : []),
  ].join("\n");
};

// --- Saved ---

export function finishText(
  outcome: FinishOutcome,
  listenAgain: string | undefined,
): string {
  const { finished, withdrawn, answer, answers, remaining } = outcome;
  const settled = answers ?? (answer ? [answer] : []);
  return [
    `finished: ${finished.join(", ") || "none"}`,
    ...(withdrawn.length > 0
      ? [
          "withdrawn, so their result was not saved:",
          ...withdrawn.map((w) => `- ${w.taskId}: ${oneLine(w.reason)}`),
        ]
      : []),
    ...(settled.length > 0
      ? [
          "This is already settled, so nothing waits for it. Continue with the answer:",
          ...settled.map((r) => completeRecord(r, new Map())),
        ]
      : []),
    `remaining: ${remaining.join(", ") || "none"}`,
    ...(listenAgain ? [`listenAgain: ${listenAgain}`] : []),
  ].join("\n");
}
