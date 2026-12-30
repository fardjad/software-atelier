import {
  type ArtifactEdge,
  type CollectionRecordsMap,
  type Page,
  pageArtifactId,
  recordArtifactId,
} from "../../../../model/index.ts";
import { namedSourcesOf } from "./chains.ts";

/** A named source marks only the pages that name it. An unnamed one marks discovery roots. */
export function addSourceEdges(
  edges: ArtifactEdge[],
  pages: readonly Page[],
  sources: CollectionRecordsMap[string] | undefined,
  discoverRoots: readonly Page[],
) {
  const namedSources = namedSourcesOf(pages);
  for (const src of sources ?? []) {
    if (namedSources.has(src.id)) continue;
    const from = recordArtifactId("sources", src.id);
    for (const p of discoverRoots) {
      edges.push({
        from,
        to: pageArtifactId(p.slug),
        kind: "phase-flow",
        reason: "The page builds on this source",
      });
    }
  }
}
