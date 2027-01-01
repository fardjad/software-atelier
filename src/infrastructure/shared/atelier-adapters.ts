import type {
  HoldProjectFiles,
  ManageExternalAgents,
  ManageInstances,
  ManageModelKeys,
  ManageRoles,
  RouteTasks,
} from "../../application/agents/index.ts";
import type {
  ListContributions,
  LoadPlaybooks,
  ReadSnapshot,
} from "../../application/extending/index.ts";
import type {
  AskUser,
  ClaimTasks,
  Comments,
  FinishTasks,
  ManageInbox,
  ReadSignals,
  SendSignal,
} from "../../application/signals/index.ts";
import type {
  ApplyChangeSet,
  Archive,
  CheckVersions,
  ContentChanges,
  ManageInitiatives,
  ReadContent,
  Reconcile,
  SavePage,
  SaveRecord,
  Unarchive,
} from "../../application/workspace/index.ts";

/** What a use case needs from the adapter behind a port. */
type PortOf<UseCase, Name extends string> = UseCase extends new (
  ports: infer Ports,
  // biome-ignore lint/suspicious/noExplicitAny: The other parameters are no ports.
  ...rest: any[]
) => unknown
  ? Ports extends { readonly [key in Name]?: infer Port }
    ? NonNullable<Port>
    : never
  : never;

/** What the workspace is stored in: the store ports of all use cases. */
export type AtelierRepository = PortOf<typeof ApplyChangeSet, "store"> &
  PortOf<typeof AskUser, "store"> &
  PortOf<typeof CheckVersions, "store"> &
  PortOf<typeof ClaimTasks, "store"> &
  PortOf<typeof Archive, "store"> &
  PortOf<typeof Unarchive, "store"> &
  PortOf<typeof Comments, "store"> &
  PortOf<typeof ContentChanges, "store"> &
  PortOf<typeof FinishTasks, "store"> &
  PortOf<typeof HoldProjectFiles, "store"> &
  PortOf<typeof ListContributions, "store"> &
  PortOf<typeof LoadPlaybooks, "store"> &
  PortOf<typeof ManageExternalAgents, "store"> &
  PortOf<typeof ManageInbox, "store"> &
  PortOf<typeof ManageInitiatives, "store"> &
  PortOf<typeof ManageInstances, "store"> &
  ConstructorParameters<typeof ManageModelKeys>[0] &
  PortOf<typeof ManageRoles, "store"> &
  PortOf<typeof ReadContent, "store"> &
  PortOf<typeof ReadSignals, "store"> &
  PortOf<typeof ReadSnapshot, "store"> &
  PortOf<typeof Reconcile, "store"> &
  PortOf<typeof RouteTasks, "store"> &
  PortOf<typeof SavePage, "store"> &
  PortOf<typeof SaveRecord, "store"> &
  PortOf<typeof SendSignal, "store">;

/** Finds out what agents changed: the change ports of all use cases. */
export type AtelierChanges = PortOf<typeof FinishTasks, "changes"> &
  PortOf<typeof HoldProjectFiles, "changes"> &
  PortOf<typeof ReadSignals, "changes"> &
  NonNullable<PortOf<typeof ClaimTasks, "context">["changes"]>;

/** Tells the programs that something changed. */
export type AtelierEvents = PortOf<typeof ContentChanges, "events">;
