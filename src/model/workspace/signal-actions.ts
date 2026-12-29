const CORE_ACTIONS = [
  "comment",
  "reconcile",
  "update-page",
  "self-dev-edit",
  "message",
] as const;

export type CoreSignalAction = (typeof CORE_ACTIONS)[number];

export const isCoreAction = (action: string): action is CoreSignalAction =>
  CORE_ACTIONS.some((a) => a === action);

/**
 * Core signal actions plus open string actions emitted by Playbooks and Extensions.
 */
export type SignalAction = CoreSignalAction | (string & {});
