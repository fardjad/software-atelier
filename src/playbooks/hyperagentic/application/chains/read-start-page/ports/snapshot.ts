import type { InitiativeSnapshot } from "../../../../../../application/index.ts";

export type StartPageData = Pick<
  InitiativeSnapshot,
  "initiative" | "playbook" | "pages" | "records" | "iterations"
>;
