import { Flame } from "lucide-react";
import {
  type BlockRenderProps,
  mayDo,
  type PlaybookViewsSpec,
} from "../../../../../client.ts";
import { iterationOfPlanPage } from "../../../model/chains/index.ts";
import { QuestionCardList } from "../decisions/questions.tsx";
import { GrillDialog, GrillPhaseDialog } from "./grilling-status.tsx";
import { HyperagenticGrillingTreeBlock } from "./grilling-tree.tsx";

export function GrillingTreeBlock(props: BlockRenderProps) {
  return (
    <HyperagenticGrillingTreeBlock
      {...props}
      renderQuestions={(qs) => (
        <QuestionCardList
          questions={qs}
          snapshot={props.snapshot}
          onReload={props.onReload}
        />
      )}
    />
  );
}

export const grillingActions: NonNullable<
  PlaybookViewsSpec["contextActions"]
> = ({ scope, snapshot, onReload, openDialog }) => {
  if (!mayDo("send-work")) return [];
  if (scope.kind === "phase") {
    const pbPhase = snapshot.playbook.phases.find((p) => p.id === scope.phase);
    const phaseLabel = pbPhase?.label ?? scope.label;
    return [
      {
        id: "grill-phase",
        label: `Grill "${scope.label}"`,
        icon: <Flame className="h-3.5 w-3.5 shrink-0 text-orange-500" />,
        onSelect: () =>
          openDialog((close) => (
            <GrillPhaseDialog
              phase={scope.phase}
              label={phaseLabel}
              snapshot={snapshot}
              onClose={close}
              onStarted={onReload}
            />
          )),
      },
    ];
  }
  const { page } = scope;
  if (iterationOfPlanPage(page, snapshot.iterations)) return [];
  return [
    {
      id: "grill-page",
      label: `Grill "${page.title}"`,
      icon: <Flame className="h-3.5 w-3.5 shrink-0 text-orange-500" />,
      onSelect: () =>
        openDialog((close) => (
          <GrillDialog
            page={page}
            snapshot={snapshot}
            onClose={close}
            onStarted={onReload}
          />
        )),
    },
  ];
};
