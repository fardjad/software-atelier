import { InitiativeLink } from "../../../../../client.ts";
import {
  LAYER_INFO,
  LAYERS_BESIDE,
  type PyramidLayer,
  type TestLayerId,
} from "../../../model/tests/index.ts";
import { count, time } from "./numbers.ts";
import { layerPath } from "./places.ts";

const WIDTH = 600;
const TOP = 8;
/** The lower edge of each row, from the highest. The top one is taller, so that its name fits. */
const EDGES = [TOP, 104, 180, 260, 340, 424];
const BOTTOM = 424;
/** Where the layers beside the main ones begin. */
const SIDE = 0.68;

const LOOK: Readonly<
  Record<TestLayerId, { readonly fill: string; readonly text: string }>
> = {
  smoke: { fill: "#343a50", text: "#ffffff" },
  e2e: { fill: "#5c6b94", text: "#ffffff" },
  acceptance: { fill: "#7c3aed", text: "#ffffff" },
  "external-contract": { fill: "#4046ad", text: "#ffffff" },
  component: { fill: "#67e0e6", text: "#10282a" },
  contract: { fill: "#38b2f6", text: "#07202f" },
  unit: { fill: "#fbe93a", text: "#2b2700" },
  "narrow-integration": { fill: "#fdc02f", text: "#2e1f00" },
};
export const colorOf = (layer: TestLayerId): string => LOOK[layer].fill;

const ALONE: ReadonlySet<TestLayerId> = new Set(["smoke", "e2e"]);

function shapeOf(layer: TestLayerId) {
  const row = EDGES.length - 2 - LAYER_INFO[layer].height;
  const [top = 0, bottom = 0] = EDGES.slice(row, row + 2);
  const at = (y: number, part: number) => {
    const width = ((y - TOP) / (BOTTOM - TOP)) * (WIDTH - 16);
    return WIDTH / 2 - width / 2 + width * part;
  };
  const from = LAYERS_BESIDE.has(layer) ? SIDE : 0;
  const to = LAYERS_BESIDE.has(layer) || ALONE.has(layer) ? 1 : SIDE;
  const middle = (top + bottom) / 2 + (row === 0 ? 20 : 0);
  return {
    path: `M${at(top, from)} ${top}L${at(top, to)} ${top}L${at(bottom, to)} ${bottom}L${at(bottom, from)} ${bottom}Z`,
    x: at(middle, (from + to) / 2),
    y: middle,
  };
}

/** Each layer leads to its tests. One without tests is only an outline. */
export function Pyramid({
  layers,
}: {
  readonly layers: readonly PyramidLayer[];
}) {
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${BOTTOM + 4}`}
      className="mx-auto block w-full max-w-xl"
      data-atelier-component="test-pyramid"
    >
      <title>Test pyramid</title>
      {layers.map((own) => {
        const { layer, tests, ms, typicalMs } = own;
        const { label, shows } = LAYER_INFO[layer];
        const { path, x, y } = shapeOf(layer);
        const isEmpty = tests === 0;
        // The parts beside the main layers are narrow.
        const lines = LAYERS_BESIDE.has(layer) ? label.split(" ") : [label];
        const first = y - (lines.length * 15) / 2 + 4;
        return (
          <InitiativeLink
            key={layer}
            path={layerPath(layer)}
            className="group outline-none"
          >
            <title>{`${label}: ${shows} ${isEmpty ? "No tests." : `${count(tests, "test")}, ${time(ms)} in total, typically ${time(typicalMs)}.`}`}</title>
            <path
              d={path}
              fill={isEmpty ? "var(--bg-subtle)" : LOOK[layer].fill}
              stroke={isEmpty ? "var(--border-default)" : "var(--bg-surface)"}
              strokeWidth={isEmpty ? 1 : 2}
              strokeDasharray={isEmpty ? "4 4" : undefined}
              className="group-hover:opacity-85 group-focus-visible:[stroke:var(--accent-bg)] group-focus-visible:[stroke-width:4]"
            />
            <text
              textAnchor="middle"
              fill={isEmpty ? "var(--text-muted)" : LOOK[layer].text}
              fontSize={LAYERS_BESIDE.has(layer) ? 12 : 14}
              fontWeight={600}
            >
              {lines.map((line, i) => (
                <tspan key={line} x={x} y={first + i * 15}>
                  {line}
                </tspan>
              ))}
              <tspan
                x={x}
                y={first + lines.length * 15 + 2}
                fontSize={12}
                fontWeight={400}
              >
                {isEmpty ? "none" : tests.toLocaleString("en-US")}
              </tspan>
            </text>
          </InitiativeLink>
        );
      })}
    </svg>
  );
}
