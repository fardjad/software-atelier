import type { ExternalAgentState } from "../../../model/index.ts";
import { isYours } from "../access/may-do.ts";

/** The name of an agent, with whose it is, such as "Claude Code (Ann)". */
export const externalAgentLabel = ({
  name,
  owner,
}: Pick<ExternalAgentState, "name" | "owner">): string =>
  owner ? `${name} (${owner.name})` : name;

/** Whether Auto can choose an agent for what you send. */
export const isOwnAgent = ({
  owner,
}: Pick<ExternalAgentState, "owner">): boolean => !owner || isYours(owner);
