import type { OwnedOperation } from "../../../../model/index.ts";
import type { Contributor } from "../../contributors.ts";

export interface ContributionRegistry {
  contributors(): readonly Contributor[];
  get(playbookId: string): object | undefined;
  operations(playbookId: string): readonly OwnedOperation[];
}
