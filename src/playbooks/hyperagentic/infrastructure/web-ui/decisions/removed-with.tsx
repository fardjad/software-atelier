import { subjectOf } from "../../../../../client.ts";
import type { Removal } from "../../../model/decisions/index.ts";

/** Says why a decision or a question no longer counts. */
export const RemovedWith = ({ removal }: { readonly removal: Removal }) => (
  <p className="at-text-support mt-2 text-xs">
    {subjectOf(removal.by)} deleted the page{" "}
    <span className="font-semibold">{removal.page}</span> on{" "}
    {new Date(removal.at).toLocaleDateString()}, so this no longer applies. It
    is still here because something points to it.
  </p>
);
