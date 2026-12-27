/**
 * Ranks the models of an OpenRouter search by score per dollar. Needs no key.
 *
 *   bun scripts/rank-models.ts [<address of a search on openrouter.ai/models>] [options]
 *
 *   --category <name>   The index of Artificial Analysis to use (default: intelligence)
 *   --top <percent>     Only the best models by that score, before the price counts
 *   --context <tokens>  How large the context of a task gets (default: 200000)
 *   --ratio <number>    Input tokens for each output token (default: 3)
 *
 * Some models cost more for requests above a size. An agent sends its whole context with each
 * request, and the context grows. This assumes that it grows evenly from nothing to `--context`,
 * and mixes the prices accordingly.
 */
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    category: { type: "string", default: "intelligence" },
    top: { type: "string", default: "100" },
    context: { type: "string", default: "200000" },
    ratio: { type: "string", default: "3" },
  },
});
const CATEGORIES = {
  intelligence: "intelligence_index",
  "coding-agent": "coding_agent_index",
  engineering: "engineering_index",
  cyber: "cyber_index",
  decision: "decision_index",
  economics: "economics_index",
  finance: "finance_and_accounting_index",
  healthcare: "healthcare_and_medical_index",
  legal: "legal_index",
  multilingual: "multilingual_index",
  openness: "openness_index",
  strategy: "strategy_and_ops_index",
} as const;

function fail(problem: string): never {
  console.error(problem);
  process.exit(1);
}
const isCategory = (name: string): name is keyof typeof CATEGORIES =>
  Object.hasOwn(CATEGORIES, name);
const { category } = values;
if (!isCategory(category)) {
  fail(`--category is one of: ${Object.keys(CATEGORIES).join(", ")}`);
}
const top = Number(values.top);
if (!(top > 0 && top <= 100)) fail("--top is a percentage from 1 to 100");
const context = Number(values.context);
if (!(context > 0)) fail("--context is a number of tokens above 0");
const ratio = Number(values.ratio);
if (!(ratio >= 0)) fail("--ratio is a number from 0");
const search = new URL(
  positionals[0] ??
    "https://openrouter.ai/models?zdr=true&region=eu&order=intelligence-high-to-low&output_modalities=text",
).searchParams;
const isEu = search.get("region") === "eu";

interface Pricing {
  readonly prompt: string;
  readonly completion: string;
  /** Other prices for the whole request, from a number of input tokens on. */
  readonly overrides?: readonly {
    readonly min_prompt_tokens?: number;
    readonly prompt?: string;
    readonly completion?: string;
  }[];
}
interface Found {
  readonly data: {
    readonly models: readonly {
      readonly slug: string;
      readonly permaslug: string;
      readonly endpoint: { readonly pricing: Pricing } | null;
    }[];
    readonly benchmarks: Readonly<
      Record<
        string,
        { readonly aa?: Readonly<Record<string, number | null>> | null }
      >
    >;
  };
}
interface Offered {
  readonly data: readonly { readonly id: string; readonly pricing: Pricing }[];
}

async function load<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

/** The price of a million tokens over a task whose context grows evenly to `context`. */
function averagePrice(pricing: Pricing | undefined) {
  if (!pricing) return { input: Number.NaN, output: Number.NaN, tiers: 0 };
  const higher = (pricing.overrides ?? [])
    .flatMap((o) =>
      o.min_prompt_tokens !== undefined && o.min_prompt_tokens < context
        ? [{ ...pricing, ...o, from: o.min_prompt_tokens }]
        : [],
    )
    .sort((a, b) => a.from - b.from);
  const tiers = [{ ...pricing, from: 0 }, ...higher];
  let input = 0;
  let output = 0;
  tiers.forEach((tier, i) => {
    const start = tier.from / context;
    const end = (tiers[i + 1]?.from ?? context) / context;
    // Every request sends the whole context, so large requests have more of the input.
    input += Number(tier.prompt) * (end ** 2 - start ** 2);
    output += Number(tier.completion) * (end - start);
  });
  return { input: input * 1e6, output: output * 1e6, tiers: higher.length };
}

// The public API ignores some filters, such as `verified_zdr`, so the list comes from what the website itself uses. It is
// not documented and can change. Its prices are not those of the EU address.
const [found, offered] = await Promise.all([
  load<Found>(
    `https://openrouter.ai/api/frontend/v1/public/catalog/models/find?${new URLSearchParams([...search, ["active", "true"]])}`,
  ),
  load<Offered>(
    `https://${isEu ? "eu." : ""}openrouter.ai/api/v1/models?output_modalities=all`,
  ),
]);
const prices = new Map(offered.data.map((m) => [m.id, m.pricing]));

const models = found.data.models.map((m) => {
  const own = prices.get(m.slug);
  const pricing = own ?? m.endpoint?.pricing;
  const { input, output, tiers } = averagePrice(pricing);
  const mixed = (input * ratio + output) / (ratio + 1);
  const score =
    found.data.benchmarks[m.permaslug]?.aa?.[CATEGORIES[category]] ?? null;
  const value = score !== null && mixed > 0 ? score / mixed : null;
  const marks = `${tiers > 0 ? " +" : ""}${own ? "" : " *"}`;
  return { name: m.slug, marks, input, output, mixed, score, value };
});
const scored = models
  .filter((m) => m.value !== null)
  .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
// Models with the same score as the last one stay as well.
const lowest = scored[Math.ceil((scored.length * top) / 100) - 1]?.score ?? 0;
const ranked = scored
  .filter((m) => (m.score ?? 0) >= lowest)
  .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
const others = models.filter((m) => m.value === null);

const rows = [
  ["#", "Model", category, "Input $", "Output $", "Mixed $", "Per dollar"],
  ...ranked.map((m, i) => [
    String(i + 1),
    `${m.name}${m.marks}`,
    String(m.score),
    m.input.toFixed(2),
    m.output.toFixed(2),
    m.mixed.toFixed(2),
    (m.value ?? 0).toFixed(1),
  ]),
];
const widths = (rows[0] ?? []).map((_, c) =>
  Math.max(...rows.map((r) => r[c]?.length ?? 0)),
);
const line = (row: readonly string[]) =>
  row
    .map((cell, c) =>
      c === 1 ? cell.padEnd(widths[c] ?? 0) : cell.padStart(widths[c] ?? 0),
    )
    .join("  ");
const [head = [], ...body] = rows;
console.log(line(head));
console.log(widths.map((w) => "-".repeat(w)).join("  "));
for (const row of body) console.log(line(row));

console.log(
  `\nPrices are for a million tokens${isEu ? " at eu.openrouter.ai" : ""}. "Mixed" is ${ratio} input tokens for each output token.`,
);
if (top < 100) {
  console.log(
    `Shows the best ${top}% by score: ${ranked.length} of ${scored.length} models.`,
  );
}
if (ranked.some((m) => m.marks.includes("+"))) {
  console.log(
    `+ Large requests cost more. This is the average for a context that grows to ${context.toLocaleString("en")} tokens.`,
  );
}
if (ranked.some((m) => m.marks.includes("*"))) {
  console.log(
    `* ${isEu ? "eu.openrouter.ai" : "The API"} does not list it, so the price is from the website.`,
  );
}
console.log("Scores: Artificial Analysis, https://artificialanalysis.ai");
if (others.length > 0) {
  console.log(
    `\nWithout a score or a price (${others.length}): ${others.map((m) => m.name).join(", ")}`,
  );
}
