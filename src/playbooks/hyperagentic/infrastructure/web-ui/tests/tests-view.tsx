import {
  type BlockRenderProps,
  InitiativeLink,
  type SidebarViewRenderProps,
  type SidebarViewSpec,
} from "../../../../../client.ts";
import {
  FINDINGS,
  findingsOf,
  halfOfTime,
  LAYER_INFO,
  needsReason,
  OUTSIDE,
  type PyramidLayer,
  pyramidOf,
  qualitiesOf,
  type TestGroup,
  type TestLayerId,
  type Tests,
  testsSchema,
  titleOf,
} from "../../../model/tests/index.ts";
import { count, share, time } from "./numbers.ts";
import {
  FileList,
  FindingKinds,
  FindingList,
  Screen,
  Section,
} from "./parts.tsx";
import {
  anchorHere,
  type FileListPlace,
  filePath,
  pathOf,
  placeOf,
} from "./places.ts";
import { colorOf, Pyramid } from "./pyramid.tsx";
import { TestRow } from "./test-code.tsx";
import { UpdateTests } from "./update-tests.tsx";

const CELL = "px-2 py-1.5 text-right tabular-nums";

function LayerName({ layer }: { readonly layer: TestLayerId }) {
  return (
    <InitiativeLink
      path={pathOf({ on: "layer", id: layer })}
      className="inline-flex items-center gap-2 hover:underline"
    >
      <span
        className="inline-block h-2.5 w-2.5 shrink-0"
        style={{ background: colorOf(layer) }}
      />
      {LAYER_INFO[layer].label}
    </InitiativeLink>
  );
}

/** What each layer costs, and what its height buys. */
function LayerTable({
  layers,
  lines,
}: {
  readonly layers: readonly PyramidLayer[];
  readonly lines: Tests["lines"];
}) {
  const hasCode = lines && layers.some((l) => l.covered !== null);
  return (
    <div className="at-surface overflow-x-auto border">
      <table className="w-full text-xs">
        <thead className="at-text-muted">
          <tr>
            <th className="px-3 py-2 text-left font-normal">Layer</th>
            <th className={`${CELL} font-normal`}>Tests</th>
            <th className={`${CELL} font-normal`}>Together</th>
            <th className={`${CELL} font-normal`}>Typical</th>
            <th className={`${CELL} font-normal`}>Isolated</th>
            {hasCode && (
              <>
                <th className={`${CELL} font-normal`}>Coverage</th>
                <th className={`${CELL} pr-3 font-normal`}>Only here</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {layers.map((l) => (
            <tr
              key={l.layer}
              className="border-t [border-color:var(--border-subtle)]"
            >
              <td className="px-3 py-1.5">
                <LayerName layer={l.layer} />
              </td>
              <td className={CELL}>{l.tests.toLocaleString("en-US")}</td>
              <td className={CELL}>{l.tests ? time(l.ms) : "–"}</td>
              <td className={CELL}>{l.tests ? time(l.typicalMs) : "–"}</td>
              <td className={CELL}>{share(l.isolated, l.tests)}</td>
              {hasCode && (
                <>
                  <td className={CELL}>
                    {l.covered === null ? "–" : share(l.covered, lines.total)}
                  </td>
                  <td className={`${CELL} pr-3`}>
                    {l.onlyHere === null ? "–" : count(l.onlyHere, "line")}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Explanation = () => (
  <details className="text-xs">
    <summary className="at-text-support cursor-pointer">
      What makes a pyramid healthy?
    </summary>
    <div className="at-text-support mt-2 max-w-2xl space-y-2 leading-relaxed">
      <p>
        Not a certain number of tests. A good test is fast, depends on nothing
        else, and says exactly what broke. Each higher layer gives up some of
        that, so a test there needs a good reason: something that no lower layer
        can show.
      </p>
      <p>
        <strong>Isolated</strong> is the share of tests that use nothing outside
        their program. <strong>Only here</strong> is the code that no test of a
        lower layer, or of the one beside it, runs. If a failure shows only in a
        high layer, it takes longer to find its cause.
      </p>
      <p>
        Coverage shows which code runs in tests. It does not show that a test
        would notice a mistake there.
      </p>
    </div>
  </details>
);

function Figure({
  value,
  label,
  title,
}: {
  readonly value: string;
  readonly label: string;
  readonly title?: string;
}) {
  return (
    <div className="flex max-w-40 flex-col-reverse justify-end" title={title}>
      <dt className="at-text-support text-xs leading-snug">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/** How many tests there are, and how long you wait for each command that runs some of them. */
function Summary({ tests }: { readonly tests: Tests }) {
  const { lines, runs, groups } = tests;
  const all = qualitiesOf(groups).tests;
  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-4">
      <Figure
        value={all.toLocaleString("en-US")}
        label={all === 1 ? "test" : "tests"}
      />
      {lines && (
        <Figure
          value={share(lines.covered, lines.total)}
          label="of the lines run in tests"
        />
      )}
      {runs.map(({ name, command, ms }) => (
        <Figure key={name} value={time(ms)} label={name} title={command} />
      ))}
    </dl>
  );
}

const dateOf = (time: string): string =>
  new Date(time).toLocaleDateString("en-GB", { dateStyle: "long" });

function Overview({
  tests,
  snapshot,
  onReload,
}: Pick<SidebarViewRenderProps, "snapshot" | "onReload"> & {
  readonly tests: Tests;
}) {
  const layers = pyramidOf(tests);
  const { lines, measuredAt, pieces } = tests;
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-4">
        <Summary tests={tests} />
        <div className="space-y-1.5">
          <UpdateTests
            snapshot={snapshot}
            label="Update the tests"
            onReload={onReload}
          />
          {measuredAt && (
            <p className="at-text-muted text-xs">
              Last run on {dateOf(measuredAt)}
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-8">
        <div className="min-w-[min(100%,26rem)] flex-[3]">
          <Pyramid layers={layers} />
        </div>
        <div className="min-w-64 flex-1">
          <Section title="What to look at">
            <FindingKinds findings={findingsOf(tests)} />
          </Section>
        </div>
      </div>
      <Section title="What each layer costs">
        <LayerTable layers={layers} lines={lines} />
      </Section>
      {pieces.length > 0 && (
        <Section title="Parts of the code">
          <PieceTable pieces={pieces} groups={tests.groups} />
        </Section>
      )}
      <Explanation />
    </div>
  );
}

function PieceTable({ pieces, groups }: Pick<Tests, "pieces" | "groups">) {
  return (
    <div className="at-surface overflow-x-auto border">
      <table className="w-full text-xs">
        <thead className="at-text-muted">
          <tr>
            <th className="px-3 py-2 text-left font-normal">Part</th>
            <th className={`${CELL} font-normal`}>Tests of it</th>
            <th className={`${CELL} font-normal`}>Coverage</th>
            <th className={`${CELL} pr-3 font-normal`}>In the lowest layer</th>
          </tr>
        </thead>
        <tbody>
          {pieces.map(({ name, total, covered, lowest }) => (
            <tr
              key={name}
              className="border-t [border-color:var(--border-subtle)]"
            >
              <td className="px-3 py-1.5">
                <InitiativeLink
                  path={pathOf({ on: "piece", id: name })}
                  className="hover:underline"
                >
                  {name}
                </InitiativeLink>
              </td>
              <td className={CELL}>
                {qualitiesOf(groups.filter((g) => g.piece === name)).tests}
              </td>
              <td className={CELL}>{share(covered, total)}</td>
              <td className={`${CELL} pr-3`}>{share(lowest, total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LayerScreen({
  layer,
  tests,
}: {
  readonly layer: TestLayerId;
  readonly tests: Tests;
}) {
  const here = { on: "layer", id: layer } as const;
  const own = pyramidOf(tests).find((l) => l.layer === layer);
  const { label, shows, givesUp } = LAYER_INFO[layer];
  if (!own) return null;
  const found = findingsOf(tests).filter((f) => f.layer === layer);
  const uses = Object.entries(own.uses) as [keyof typeof OUTSIDE, number][];
  return (
    <Screen title={`${label} tests`} about={shows}>
      <p className="at-text-support max-w-2xl text-xs leading-relaxed">
        <strong>What it gives up:</strong> {givesUp}
      </p>
      <p className="text-xs">
        {[
          count(own.tests, "test"),
          ...(own.tests > 0
            ? [
                `${time(own.ms)} together`,
                `typically ${time(own.typicalMs)}`,
                ...uses.map(([use, n]) => `${n} use ${OUTSIDE[use]}`),
              ]
            : []),
        ].join(" · ")}
      </p>
      {found.length > 0 && (
        <Section title="What to look at">
          <FindingList findings={found} from={here} />
        </Section>
      )}
      {own.groups.length > 1 && <HalfOfTime layer={own} from={here} />}
      {own.groups.length > 0 && <ByPiece groups={own.groups} from={here} />}
    </Screen>
  );
}

/** Without a limit, because only a person can say whether a test needs what it starts. */
function HalfOfTime({
  layer,
  from,
}: {
  readonly layer: PyramidLayer;
  readonly from: FileListPlace;
}) {
  const files = halfOfTime(layer.groups);
  if (files.length === 0) return null;
  const tests = files.reduce((sum, f) => sum + f.group.tests.length, 0);
  return (
    <Section title="Where half of the time goes">
      <p className="at-text-support mb-2 max-w-2xl text-xs leading-relaxed">
        {`${files.length === 1 ? "This file has" : "These files have"} ${share(tests, layer.tests)} of the tests. Does each test need everything that it starts? If it only checks a decision, test that where it is made.`}
      </p>
      <ul className="max-w-2xl space-y-1 text-xs">
        {files.map(({ group, ms }) => (
          <li key={group.file}>
            <InitiativeLink
              path={filePath(group.file, from)}
              className="flex justify-between gap-3 border px-3 py-1.5 [border-color:var(--border-subtle)] hover:[background:var(--bg-hover)]"
            >
              <span>{titleOf(group)}</span>
              <span className="at-text-muted shrink-0 tabular-nums">
                {`${count(group.tests.length, "test")} · ${time(ms)} · ${share(ms, layer.ms)}`}
              </span>
            </InitiativeLink>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ByPiece({
  groups,
  from,
}: {
  readonly groups: readonly TestGroup[];
  readonly from: FileListPlace;
}) {
  const pieces = Object.entries(
    Object.groupBy(groups, (g) => g.piece ?? "Other"),
  );
  return (
    <>
      {pieces
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([piece, own = []]) => (
          <Section key={piece} title={piece}>
            <FileList groups={own} from={from} />
          </Section>
        ))}
    </>
  );
}

function PieceScreen({
  name,
  tests,
}: {
  readonly name: string;
  readonly tests: Tests;
}) {
  const here = { on: "piece", id: name } as const;
  const groups = tests.groups.filter((g) => g.piece === name);
  const code = tests.pieces.find((p) => p.name === name);
  const found = findingsOf(tests).filter((f) => f.piece === name);
  return (
    <Screen
      title={name}
      about={
        code &&
        `Tests run ${share(code.covered, code.total)} of its ${count(code.total, "line")}. Those of the lowest layer run ${share(code.lowest, code.total)}.`
      }
    >
      {found.length > 0 && (
        <Section title="What to look at">
          <FindingList findings={found} from={here} />
        </Section>
      )}
      {pyramidOf({ ...tests, groups })
        .filter((l) => l.tests > 0)
        .map((l) => (
          <Section key={l.layer} title={LAYER_INFO[l.layer].label}>
            <FileList groups={l.groups} from={here} />
          </Section>
        ))}
    </Screen>
  );
}

function FileScreen({
  group,
  from,
}: {
  readonly group: TestGroup;
  readonly from: FileListPlace | undefined;
}) {
  const { layer, reason, uses = [], lower, file } = group;
  const above = from ?? (layer && ({ on: "layer", id: layer } as const));
  return (
    <Screen title={titleOf(group)} from={above} about={group.summary}>
      <dl className="grid max-w-2xl grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs leading-relaxed">
        <dt className="at-text-muted">Layer</dt>
        <dd>{layer ? <LayerName layer={layer} /> : "None yet"}</dd>
        {layer && layer !== "unit" && (
          <>
            <dt className="at-text-muted">Why not lower</dt>
            <dd
              style={
                needsReason(group) ? { color: "var(--warn-text)" } : undefined
              }
            >
              {reason ?? `Nobody wrote it down. ${LAYER_INFO[layer].asks}`}
            </dd>
          </>
        )}
        {lower && (
          <>
            <dt className="at-text-muted">Could be lower</dt>
            <dd>
              {LAYER_INFO[lower.layer].label}: {lower.how}
            </dd>
          </>
        )}
        <dt className="at-text-muted">Uses</dt>
        <dd>
          {uses.length > 0
            ? uses.map((u) => OUTSIDE[u]).join(", ")
            : "Nothing outside its program"}
        </dd>
        <dt className="at-text-muted">File</dt>
        <dd className="font-mono text-[11px] break-all">{file}</dd>
      </dl>
      <Section title={count(group.tests.length, "test")}>
        <div className="at-surface divide-y border [&>*]:[border-color:var(--border-subtle)]">
          {group.tests.map((test) => (
            <TestRow
              key={`${test.line} ${test.name}`}
              file={file}
              test={test}
            />
          ))}
        </div>
      </Section>
    </Screen>
  );
}

function TestsView({ records, snapshot, onReload }: SidebarViewRenderProps) {
  const [record] = records;
  if (!record) {
    return (
      <div className="max-w-2xl space-y-4">
        <p className="at-text-support text-sm leading-relaxed">
          Here you see all tests of your project as a test pyramid: what each
          layer costs, which tests could be lower, and what nothing tests. An
          agent runs them once, and says in which layer they are and why.
        </p>
        <UpdateTests
          snapshot={snapshot}
          label="Import the tests"
          onReload={onReload}
        />
      </div>
    );
  }
  const tests = testsSchema.parse(record.data);
  const place = placeOf(anchorHere());
  switch (place.on) {
    case "layer":
      return <LayerScreen key={place.id} layer={place.id} tests={tests} />;
    case "piece":
      return <PieceScreen key={place.id} name={place.id} tests={tests} />;
    case "look":
      return (
        <Screen key={place.id} title={FINDINGS[place.id]}>
          <FindingList
            all
            from={place}
            findings={findingsOf(tests).filter((f) => f.kind === place.id)}
          />
        </Screen>
      );
    case "file": {
      const group = tests.groups.find((g) => g.file === place.id);
      if (group)
        return <FileScreen key={group.file} group={group} from={place.from} />;
    }
  }
  return <Overview tests={tests} snapshot={snapshot} onReload={onReload} />;
}

export const testsView: SidebarViewSpec = {
  id: "tests",
  label: "Tests",
  phase: "model",
  collection: "tests",
  order: 60,
  render: TestsView,
};

/** For a page that explains how a project is tested. */
export function TestPyramidBlock({ snapshot }: BlockRenderProps) {
  const [record] = snapshot.records.tests ?? [];
  return record ? (
    <Pyramid layers={pyramidOf(testsSchema.parse(record.data))} />
  ) : null;
}
