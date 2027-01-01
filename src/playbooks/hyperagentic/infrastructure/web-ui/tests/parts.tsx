import { type ReactNode, useEffect, useRef } from "react";
import { InitiativeLink } from "../../../../../client.ts";
import {
  FINDINGS,
  qualitiesOf,
  type TestFinding,
  type TestFindingKind,
  type TestGroup,
  titleOf,
} from "../../../model/tests/index.ts";
import { count, time } from "./numbers.ts";
import {
  type FileListPlace,
  filePath,
  nameOf,
  OVERVIEW,
  pathOf,
} from "./places.ts";

const LINK = "underline underline-offset-2 [color:var(--accent-text)]";

/** A screen below the overview, with a link to each level above it. */
export function Screen({
  title,
  from,
  about,
  children,
}: {
  readonly title: string;
  /** The level between the overview and this screen. */
  readonly from?: FileListPlace | undefined;
  readonly about?: string | undefined;
  readonly children: ReactNode;
}) {
  const top = useRef<HTMLDivElement>(null);
  // The link to it can be far down on the screen before.
  useEffect(() => {
    void top.current?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <div ref={top} className="scroll-mt-20 space-y-5">
      <div>
        <nav aria-label="Levels above" className="flex flex-wrap gap-2 text-xs">
          <InitiativeLink path={OVERVIEW} className={LINK}>
            All tests
          </InitiativeLink>
          {from && (
            <>
              <span aria-hidden className="at-text-muted">
                ›
              </span>
              <InitiativeLink path={pathOf(from)} className={LINK}>
                {nameOf(from)}
              </InitiativeLink>
            </>
          )}
        </nav>
        <h2 className="mt-2 text-lg font-semibold">{title}</h2>
        {about && (
          <p className="at-text-support mt-1 max-w-2xl text-sm leading-relaxed">
            {about}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

export function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** The files with the most time first. */
export function FileList({
  groups,
  from,
}: {
  readonly groups: readonly TestGroup[];
  readonly from: FileListPlace;
}) {
  const rows = groups
    .map((group) => ({ group, ...qualitiesOf([group]) }))
    .sort((a, b) => b.ms - a.ms);
  return (
    <ul className="at-surface divide-y border [&>li]:[border-color:var(--border-subtle)]">
      {rows.map(({ group, tests, ms }) => (
        <li key={group.file}>
          <InitiativeLink
            path={filePath(group.file, from)}
            className="flex items-baseline gap-4 px-3 py-2 text-xs hover:[background:var(--bg-hover)]"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium">
                {titleOf(group)}
              </span>
              {group.summary && (
                <span className="at-text-support block leading-relaxed">
                  {group.summary}
                </span>
              )}
            </span>
            <span className="at-text-muted shrink-0 text-right tabular-nums">
              {count(tests, "test")}
              <br />
              {time(ms)}
            </span>
          </InitiativeLink>
        </li>
      ))}
    </ul>
  );
}

const SHOWN = 5;

/** Only how much there is of each kind. A click shows the list. */
export function FindingKinds({
  findings,
}: {
  readonly findings: readonly TestFinding[];
}) {
  const kinds = Object.entries(Object.groupBy(findings, (f) => f.kind)) as [
    TestFindingKind,
    readonly TestFinding[],
  ][];
  if (kinds.length === 0) {
    return <p className="at-text-support text-xs">Nothing to look at.</p>;
  }
  return (
    <ul className="space-y-1 text-xs">
      {kinds.map(([kind, own]) => (
        <li key={kind}>
          <InitiativeLink
            path={pathOf({ on: "look", id: kind })}
            className="flex justify-between gap-3 border px-3 py-2 [border-color:var(--border-subtle)] hover:[background:var(--bg-hover)]"
          >
            <span>{FINDINGS[kind]}</span>
            <span className="font-semibold tabular-nums">{own.length}</span>
          </InitiativeLink>
        </li>
      ))}
    </ul>
  );
}

export function FindingList({
  findings,
  from,
  all = false,
}: {
  readonly from: FileListPlace;
  readonly findings: readonly TestFinding[];
  readonly all?: boolean;
}) {
  const shown = all ? findings : findings.slice(0, SHOWN);
  return (
    <>
      <ul className="space-y-2 text-xs">
        {shown.map(({ kind, about, text, file }) => (
          <li
            key={`${kind} ${about} ${file} ${text}`}
            className="border-l-2 pl-3 leading-relaxed [border-color:var(--warn-border)]"
          >
            <span className="font-semibold">
              {file ? (
                <InitiativeLink path={filePath(file, from)} className={LINK}>
                  {about}
                </InitiativeLink>
              ) : (
                about
              )}
            </span>
            {!all && <span className="at-text-muted"> · {FINDINGS[kind]}</span>}
            <span className="at-text-support block">{text}</span>
          </li>
        ))}
      </ul>
      {shown.length < findings.length && (
        <p className="at-text-muted mt-2 text-xs">
          {findings.length - shown.length} more are on the files below.
        </p>
      )}
    </>
  );
}
