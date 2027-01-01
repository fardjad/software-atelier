import { z } from "zod";
import type { ActorRef, PhaseId } from "../../../../model/index.ts";

/** What only somebody can say about the chain of a problem. Atelier works out everything else. */
export interface Chain {
  /** `chain-` and the slug, because a text that names a record by its id depends on it. */
  readonly id: string;
  /** The slug of the page that describes the problem. */
  readonly problem: string;
  /** Missing as long as nobody said it. */
  readonly needsModel?: boolean;
  /** Missing as long as nobody said it. An impact page for the problem answers it with yes. */
  readonly needsImpact?: boolean;
  /** Who said that. Atelier sets it. */
  readonly needsImpactBy?: ActorRef;
  /** That a change after the chain came back needs no new steps. Whoever says it sends `true`. */
  readonly noNewSteps?: NoNewSteps;
  /** When it came back from an iteration. Atelier sets it. */
  readonly cameBackAt?: string;
  readonly updatedAt: string;
}

/** For each page, a fingerprint of its title, its summary, and its text. */
export type WhatPagesSaid = Readonly<Record<string, string>>;

/** Atelier sets all of it. It counts until one of the pages changes. */
export interface NoNewSteps {
  readonly at: string;
  readonly by?: ActorRef;
  readonly said: WhatPagesSaid;
}

export const chainIdOf = (problem: string): string => `chain-${problem}`;

export const chainSchema = z.object({
  id: z.string().min(1),
  problem: z.string().trim().min(1),
  needsModel: z.boolean().optional(),
  needsImpact: z.boolean().optional(),
  needsImpactBy: z.custom<ActorRef>().optional(),
  noNewSteps: z
    .union([
      z.boolean(),
      z.looseObject({
        at: z.string(),
        said: z.record(z.string(), z.string()),
      }),
    ])
    .optional(),
  /** When the chain came back from an iteration. Only Atelier sets it. */
  cameBackAt: z.string().optional(),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

export interface GlossaryTerm {
  readonly id: string;
  readonly area: string;
  readonly term: string;
  readonly definition: string;
  readonly aliases: readonly string[];
  readonly invariants: readonly string[];
  readonly updatedAt: string;
}

export const glossarySchema = z.object({
  id: z.string().min(1),
  area: z.string().default("core"),
  term: z.string().min(1),
  definition: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  invariants: z.array(z.string()).default([]),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

// --- Diagrams ---
export type DiagramKind = "svg-declarative" | "mermaid";

export interface DiagramRegion {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tone?: "neutral" | "accent" | "warning" | "success";
}

export interface DiagramNode {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tone?: "neutral" | "accent" | "warning" | "success";
}

export interface DiagramEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly dashed?: boolean;
}

export interface DeclarativeSvgSpec {
  readonly viewBox: { readonly width: number; readonly height: number };
  readonly regions: readonly DiagramRegion[];
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly DiagramEdge[];
}

export interface Diagram {
  readonly id: string;
  readonly phase: PhaseId;
  readonly title: string;
  readonly description: string;
  readonly kind: DiagramKind;
  readonly svgSpec?: DeclarativeSvgSpec;
  readonly mermaidSource?: string;
  readonly updatedAt: string;
}

export const diagramSchema = z.object({
  id: z.string().min(1),
  phase: z.string().min(1).default("model"),
  title: z.string().min(1),
  description: z.string().default(""),
  kind: z.enum(["svg-declarative", "mermaid"]).default("svg-declarative"),
  svgSpec: z
    .object({
      viewBox: z.object({ width: z.number(), height: z.number() }),
      regions: z.array(z.any()).default([]),
      nodes: z.array(z.any()).default([]),
      edges: z.array(z.any()).default([]),
    })
    .optional(),
  mermaidSource: z.string().optional(),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

// --- Sources ---
export interface SourceAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly dataUrl: string;
}

export interface Source {
  readonly id: string;
  readonly title: string;
  readonly kind: "note" | "link" | "upload" | "agent-fetch" | "hypothesis";
  readonly content: string;
  readonly url?: string;
  readonly attachments?: readonly SourceAttachment[];
  readonly addedAt: string;
  readonly updatedAt?: string;
}

export const sourceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: z
    .enum(["note", "link", "upload", "agent-fetch", "hypothesis"])
    .default("note"),
  content: z.string().default(""),
  url: z.string().optional(),
  attachments: z.array(z.any()).optional(),
  addedAt: z.string().default(() => new Date().toISOString()),
  updatedAt: z.string().optional(),
});
