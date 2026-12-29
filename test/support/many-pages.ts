/** So many pages that changes often begin while a snapshot reads them. */
import type { Page } from "../../src/model/index.ts";

export const MANY = 40;

export const manyPage = (i: number, body: string): Page => ({
  slug: `many-${i}`,
  phase: "discuss",
  pageType: "note",
  order: 1,
  title: `many-${i}`,
  summary: "",
  body,
  updatedAt: new Date().toISOString(),
});
