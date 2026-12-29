import type { ContentState } from "../../dependencies.ts";
import type { RecordState } from "../../prepare-record.ts";

/** The initiative as everyone sees it, which the hooks of a Playbook get parts of. */
export interface ChangeSetContent {
  snapshot(): Promise<ContentState & RecordState>;
}
