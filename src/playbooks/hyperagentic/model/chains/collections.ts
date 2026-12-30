import type { CollectionSpec } from "../../../../model/index.ts";
import {
  type Chain,
  chainSchema,
  type Diagram,
  diagramSchema,
  type GlossaryTerm,
  glossarySchema,
  type Source,
  sourceSchema,
} from "./schemas.ts";

export const CHAINS_COLLECTION: CollectionSpec = {
  id: "chains",
  label: "Chains",
  cardinality: "list",
  phase: "discuss",
  archiveRelevance: "none",
  validate: (data) =>
    chainSchema.parse(data) as unknown as Record<string, unknown>,
  summarize: (raw) => {
    const { problem } = raw as unknown as Chain;
    return {
      title: `Chain of ${problem}`,
      searchText: problem,
      phase: "discuss",
    };
  },
};

export const GLOSSARY_COLLECTION: CollectionSpec = {
  id: "glossary",
  label: "Glossary",
  cardinality: "list",
  phase: "model",
  archiveRelevance: "none",
  validate: (data) =>
    glossarySchema.parse(data) as unknown as Record<string, unknown>,
  line: (raw) => {
    const { term, id, area, definition } = raw as unknown as GlossaryTerm;
    return `${term ?? id} (${area}): ${definition}`;
  },
  summarize: (raw) => {
    const g = raw as unknown as GlossaryTerm;
    return {
      title: g.term ?? g.id,
      searchText: [
        g.term,
        g.area,
        g.definition,
        ...(g.aliases ?? []),
        ...(g.invariants ?? []),
      ]
        .filter(Boolean)
        .join("\n"),
      phase: "model",
      sectionTitle: g.area ?? "core",
    };
  },
};

export const DIAGRAMS_COLLECTION: CollectionSpec = {
  id: "diagrams",
  label: "Diagrams",
  cardinality: "list",
  phase: "model",
  archiveRelevance: "referenced-by-pages",
  validate: (data) =>
    diagramSchema.parse(data) as unknown as Record<string, unknown>,
  summarize: (raw) => {
    const diag = raw as unknown as Diagram;
    const nodeText = (diag.svgSpec?.nodes ?? [])
      .map((n) => `${n.label} ${n.subtitle ?? ""}`)
      .join(" ");
    return {
      title: diag.title ?? diag.id,
      searchText: [
        diag.title,
        diag.description,
        nodeText,
        diag.mermaidSource ?? "",
      ]
        .filter(Boolean)
        .join("\n"),
      phase: diag.phase ?? "model",
      sectionTitle: diag.kind,
    };
  },
};

export const SOURCES_COLLECTION: CollectionSpec = {
  id: "sources",
  label: "Sources",
  cardinality: "list",
  phase: "discover",
  archiveRelevance: "none",
  validate: (data) =>
    sourceSchema.parse(data) as unknown as Record<string, unknown>,
  summarize: (raw) => {
    const s = raw as unknown as Source;
    return {
      title: s.title ?? s.id,
      searchText: [s.title, s.content, s.url ?? ""].filter(Boolean).join("\n"),
      phase: "discover",
      sectionTitle: s.kind,
    };
  },
};
