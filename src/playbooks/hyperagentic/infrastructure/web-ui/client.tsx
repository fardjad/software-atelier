import type { PlaybookClient } from "../../../../client.ts";
import { iterationOfPlanPage } from "../../model/chains/index.ts";
import { pagesWithOpenQuestions } from "../../model/grilling/index.ts";
import {
  iterationPageExtras,
  unarchiveNote,
} from "./chains/archived-page-extras.tsx";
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
import { ArchiveBasis } from "./decisions/decision-approval.tsx";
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
import { MeasuresBlock } from "./impact/measures-block.tsx";
import { ExecutablePlanBlock } from "./plans/executable-plan.tsx";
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
    measures: MeasuresBlock,
    "test-pyramid": TestPyramidBlock,
  },
  placeholders: { question: QuestionPlaceholder, diagram: DiagramPlaceholder },
  sidebarViews: [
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
    iterationExtras: IterationChains,
    iterationRecords: savedRecordsOf,
    iterationPhaseExtras,
    archiveBasis: ArchiveBasis,
    iterationPageExtras,
    unarchiveNote,
    // The plan of a page that came back is over.
    offersActions: (page, { iterations }) =>
      !iterationOfPlanPage(page, iterations),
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
