import { InitiativeLink } from "../../../../../client.ts";
import {
  heightOf,
  LAYER_INFO,
  LAYERS_BESIDE,
  type PyramidLayer,
  type TestLayerId,
} from "../../../model/tests/index.ts";
import { count, time } from "./numbers.ts";
import { pathOf } from "./places.ts";

const WIDTH = 680;
const ROW = 60;
const BAR = 50;
/** The widest row. The names are on both sides of it. */
const WIDEST = 310;
const MIDDLE = WIDTH / 2;
const GAP = 14;
/** So that a single test is still visible. */
const NARROWEST = 3;

const COLORS: Readonly<Record<TestLayerId, string>> = {
  smoke: "#76809c",
  e2e: "#5c6b94",
  acceptance: "#7c3aed",
  "external-contract": "#4046ad",
  component: "#67e0e6",
  contract: "#38b2f6",
  unit: "#fbe93a",
  "narrow-integration": "#fdc02f",
};
export const colorOf = (layer: TestLayerId): string => COLORS[layer];

/** The rows from the highest, with the bar of each layer. Its width is its number of tests. */
function rowsOf(layers: readonly PyramidLayer[]) {
  const rows = Object.entries(Object.groupBy(layers, (l) => heightOf(l.layer)))
    .sort(([a], [b]) => Number(b) - Number(a))
    .map(([, own = []]) => own);
  const sizeOf = (row: readonly PyramidLayer[]) =>
    row.reduce((sum, l) => sum + l.tests, 0);
  const most = Math.max(1, ...rows.map(sizeOf));
  return rows.map((row) => {
    const bars = row.map((own) => ({
      own,
      width: own.tests && Math.max(NARROWEST, (own.tests / most) * WIDEST),
    }));
    let x = MIDDLE - bars.reduce((sum, b) => sum + b.width, 0) / 2;
    return bars.map((bar) => {
      const from = x;
      x += bar.width;
      return { ...bar, x: from };
    });
  });
}

/** It has the shape that the tests have. Each layer leads to its tests. */
export function Pyramid({
  layers,
}: {
  readonly layers: readonly PyramidLayer[];
}) {
  const rows = rowsOf(layers);
  return (
    <figure className="mx-auto w-full max-w-2xl">
      <svg
        viewBox={`0 0 ${WIDTH} ${rows.length * ROW}`}
        className="block w-full"
        data-atelier-component="test-pyramid"
      >
        <title>Test pyramid</title>
        {rows.flatMap((row, i) =>
          row.map(({ own, x, width }) => {
            const { layer, tests, ms, typicalMs } = own;
            const { label, shows } = LAYER_INFO[layer];
            const isBeside = LAYERS_BESIDE.has(layer);
            const y = i * ROW + (ROW - BAR) / 2;
            const side = isBeside ? 1 : -1;
            const textX = MIDDLE + side * (WIDEST / 2 + GAP);
            return (
              <InitiativeLink
                key={layer}
                path={pathOf({ on: "layer", id: layer })}
                className="group outline-none"
              >
                <title>{`${label}: ${shows} ${tests === 0 ? "No tests." : `${count(tests, "test")}, ${time(ms)} in total, typically ${time(typicalMs)}.`}`}</title>
                {tests > 0 && (
                  <rect
                    x={x}
                    y={y}
                    width={width}
                    height={BAR}
                    fill={colorOf(layer)}
                    className="group-hover:opacity-85 group-focus-visible:[stroke:var(--accent-bg)] group-focus-visible:[stroke-width:3]"
                  />
                )}
                <text
                  textAnchor={isBeside ? "start" : "end"}
                  fill={tests ? "var(--text-default)" : "var(--text-muted)"}
                  fontSize={13}
                  className="group-hover:underline group-focus-visible:underline"
                >
                  <tspan x={textX} y={y + BAR / 2 - 3} fontWeight={600}>
                    {label}
                  </tspan>
                  <tspan x={textX} y={y + BAR / 2 + 14} fontSize={12}>
                    {tests === 0 ? "none" : tests.toLocaleString("en-US")}
                  </tspan>
                </text>
              </InitiativeLink>
            );
          }),
        )}
      </svg>
      <figcaption className="at-text-muted mt-2 text-center text-xs">
        The wider a bar, the more tests. Higher rows need more of the real
        system.
      </figcaption>
    </figure>
  );
}
