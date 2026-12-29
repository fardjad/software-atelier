import type { PlaybookBundle } from "../../../../model/index.ts";

export interface ContributionPlaybooks {
  activeBundle(
    playbookId: string,
  ): Pick<PlaybookBundle, "taskOrigins"> | undefined;
}
