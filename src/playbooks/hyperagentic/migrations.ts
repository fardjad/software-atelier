import {
  type ArchivedIteration,
  type ArchivedIterationPage,
  type PlaybookMigrationStep,
  selectRelevantCollectionRecords,
} from "../../model/index.ts";

interface LegacyFourBucketIteration extends ArchivedIteration {
  readonly problems?: readonly ArchivedIterationPage[];
  readonly decisionsAndBets?: readonly ArchivedIterationPage[];
  readonly modelAndDesign?: readonly ArchivedIterationPage[];
  readonly executedPlan?: readonly ArchivedIterationPage[];
  readonly decisionIds?: readonly string[];
  readonly executedStepTitles?: readonly string[];
  readonly reportStatus?: string;
  readonly reportSummary?: string;
}

const LEGACY_PHASE_MAP: Readonly<Record<string, string>> = {
  report: "plan",
  iterate: "plan",
};

const LEGACY_DOCTYPE_MAP: Readonly<Record<string, string>> = {
  "build-report": "note",
  "hypothesis-dashboard": "note",
};

/**
 * Storage-agnostic logical v1 -> v2 migrations owned by the Embedded Hyperagentic Playbook.
 * Never touches filesystem paths — operates strictly on Core's LogicalMigrationContext.
 */
export const HYPERAGENTIC_MIGRATIONS: readonly PlaybookMigrationStep[] = [
  {
    id: "v2-iterations-pages-by-phase",
    fromVersion: "<2.0.0",
    toVersion: "2.0.0",
    kind: "deterministic",
    summary:
      "Convert legacy 4-bucket ArchivedIterations into generic pagesByPhase + scoped collections.decisions",
    applies: ({ iterations }) =>
      iterations.some((it) => {
        const legacy = it as LegacyFourBucketIteration;
        return (
          !legacy.pagesByPhase &&
          Boolean(
            legacy.problems ||
              legacy.decisionsAndBets ||
              legacy.modelAndDesign ||
              legacy.executedPlan,
          )
        );
      }),
    apply: async (ctx) => {
      const allDecisions = await ctx.listRecords("decisions");
      for (const it of ctx.iterations) {
        const legacy = it as LegacyFourBucketIteration;
        if (legacy.pagesByPhase) continue;

        const pagesByPhase: Record<string, readonly ArchivedIterationPage[]> = {
          discover: legacy.problems ?? [],
          discuss: legacy.decisionsAndBets ?? [],
          model: legacy.modelAndDesign ?? [],
          plan: legacy.executedPlan ?? [],
        };
        const allIterPages = [
          ...(legacy.problems ?? []),
          ...(legacy.decisionsAndBets ?? []),
          ...(legacy.modelAndDesign ?? []),
          ...(legacy.executedPlan ?? []),
        ];
        const relevantDecIds = selectRelevantCollectionRecords(
          allDecisions,
          allIterPages,
        ).map((r) => r.id);

        const upgraded: ArchivedIteration = {
          id: it.id,
          number: it.number,
          closedAt: it.closedAt,
          summary: it.summary,
          pagesByPhase,
          phaseSnapshots: [
            { id: "discover", label: "1. Discover", order: 10 },
            {
              id: "discuss",
              label: "2. Discuss & Decide",
              order: 20,
              connectorLabel: "shaped into solutions & bets",
            },
            {
              id: "model",
              label: "3. Model & Design",
              order: 30,
              connectorLabel: "modeled & designed into architecture",
            },
            {
              id: "plan",
              label: "4. Plan",
              order: 40,
              connectorLabel: "compiled into executable work & verified",
            },
          ],
          collections: {
            decisions: relevantDecIds,
          },
          artifacts: {
            ...(legacy.executedStepTitles
              ? { executedStepTitles: legacy.executedStepTitles }
              : {}),
            ...(legacy.reportStatus
              ? { reportStatus: legacy.reportStatus }
              : {}),
            ...(legacy.reportSummary
              ? { reportSummary: legacy.reportSummary }
              : {}),
          },
          ...(it.impactSummary ? { impactSummary: it.impactSummary } : {}),
        };
        await ctx.saveIteration(upgraded);
      }
    },
  },
  {
    id: "v2-remap-legacy-phases-and-doctypes",
    fromVersion: "<2.0.0",
    toVersion: "2.0.0",
    kind: "deterministic",
    summary:
      "Remap legacy report/iterate page phases to plan and removed docTypes to note",
    applies: ({ pages }) =>
      pages.some(
        (p) => p.phase in LEGACY_PHASE_MAP || p.docType in LEGACY_DOCTYPE_MAP,
      ),
    apply: async (ctx) => {
      for (const page of ctx.pages) {
        const nextPhase = LEGACY_PHASE_MAP[page.phase] ?? page.phase;
        const nextDocType = LEGACY_DOCTYPE_MAP[page.docType] ?? page.docType;
        if (nextPhase !== page.phase || nextDocType !== page.docType) {
          await ctx.savePage({
            ...page,
            phase: nextPhase,
            docType: nextDocType,
            updatedAt: new Date().toISOString(),
          });
        }
      }
    },
  },
];
