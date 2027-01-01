import { subjectOf } from "../../../../../client.ts";
import type { Removal } from "../../../model/decisions/index.ts";
import { DecisionApproval } from "./decision-approval.tsx";

/** Says why a decision or a question no longer counts. */
export const RemovedWith = ({
  removal: { at, by, page, approval },
}: {
  readonly removal: Removal;
}) => (
  <div className="mt-2">
    <p className="at-text-support text-xs">
      {subjectOf(by)} deleted the page{" "}
      <span className="font-semibold">{page}</span> on{" "}
      {new Date(at).toLocaleDateString()}, so this no longer applies. It is
      still here because something points to it.
    </p>
    {approval && <DecisionApproval approval={approval} action="decided" />}
  </div>
);
