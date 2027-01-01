import type { CollectionSpec } from "../../../../model/index.ts";
import {
  CHAINS_COLLECTION,
  DIAGRAMS_COLLECTION,
  GLOSSARY_COLLECTION,
  SOURCES_COLLECTION,
} from "../chains/index.ts";
import {
  DECISIONS_COLLECTION,
  QUESTIONS_COLLECTION,
} from "../decisions/index.ts";
import { GRILLINGS_COLLECTION } from "../grilling/index.ts";
import { MEASURES_COLLECTION } from "../impact/index.ts";
import { PLAN_COLLECTION, REPORT_COLLECTION } from "../plans/index.ts";
import { TESTS_COLLECTION } from "../tests/index.ts";

export const HYPERAGENTIC_COLLECTIONS: readonly CollectionSpec[] = [
  DECISIONS_COLLECTION,
  CHAINS_COLLECTION,
  QUESTIONS_COLLECTION,
  GRILLINGS_COLLECTION,
  GLOSSARY_COLLECTION,
  DIAGRAMS_COLLECTION,
  SOURCES_COLLECTION,
  PLAN_COLLECTION,
  MEASURES_COLLECTION,
  REPORT_COLLECTION,
  TESTS_COLLECTION,
];
