import type { PlaybookClient } from "../../../../client.ts";
import { pagesWithOpenQuestions } from "../../model/grilling/index.ts";
import { ChainStrip } from "./chains/chain-strip.tsx";
import { CodebaseExplorerBlock, chainsView } from "./chains/chain-views.tsx";
import {
  DiagramPlaceholder,
  DiagramsBlock,
  diagramsView,
} from "./chains/diagrams.tsx";
import { GlossaryBlock, glossaryView } from "./chains/glossary-view.tsx";
import { IterationChains, savedRecordsOf } from "./chains/iteration-chains.tsx";
import { iterationPhaseExtras } from "./chains/iteration-phase-extras.tsx";
import { StartPage } from "./chains/StartPage.tsx";
import { SourcesBlock, sourcesView } from "./chains/sources-view.tsx";
import { DecisionsBlock, decisionsView } from "./decisions/decisions-view.tsx";
import {
  PhaseQuestionsBlock,
  QuestionPlaceholder,
  questionsView,
} from "./decisions/questions.tsx";
import {
  GrillingTreeBlock,
  grillingActions,
} from "./grilling/grilling-page.tsx";
import {
  GrillingStatus,
  grillingSectionMarks,
} from "./grilling/grilling-status.tsx";
import { AtelierImpactView, impactBadge } from "./plans/AtelierImpactView.tsx";
import { ExecutablePlanBlock } from "./plans/executable-plan.tsx";
import { impactRecordViews } from "./plans/impact-records.tsx";
import { PhaseCover } from "./playbook/phase-cover.tsx";
import { formatSignalLabel } from "./playbook/signal-label.ts";
import { TestPyramidBlock, testsView } from "./tests/tests-view.tsx";

export const HYPERAGENTIC_CLIENT: PlaybookClient = {
  blocks: {
    "phase-questions": PhaseQuestionsBlock,
    "grilling-tree": GrillingTreeBlock,
    "executable-plan-spec": ExecutablePlanBlock,
    "codebase-explorer": CodebaseExplorerBlock,
    "decisions-ledger": DecisionsBlock,
    "source-list": SourcesBlock,
    "diagrams-canvas": DiagramsBlock,
    "glossary-table": GlossaryBlock,
    "test-pyramid": TestPyramidBlock,
  },
  placeholders: { question: QuestionPlaceholder, diagram: DiagramPlaceholder },
  sidebarViews: [
    ...impactRecordViews,
    chainsView,
    questionsView,
    decisionsView,
    diagramsView,
    glossaryView,
    sourcesView,
    testsView,
  ],
  views: {
    initiativeHome: StartPage,
    phaseCover: PhaseCover,
    impactView: AtelierImpactView,
    impactBadge,
    iterationExtras: IterationChains,
    iterationRecords: savedRecordsOf,
    iterationPhaseExtras,
    pagesWaitingForUser: (snapshot) => pagesWithOpenQuestions(snapshot.records),
    sectionMarks: grillingSectionMarks,
    pageStatus: (props) => (
      <>
        <ChainStrip page={props.page} snapshot={props.snapshot} />
        <GrillingStatus {...props} />
      </>
    ),
    contextActions: grillingActions,
    formatSignalLabel,
  },
};
