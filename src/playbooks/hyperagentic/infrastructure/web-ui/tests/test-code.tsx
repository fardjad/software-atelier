import { useState } from "react";
import {
  contributorUrl,
  isStaticReadOnlyMode,
  MarkdownViewer,
} from "../../../../../client.ts";
import type { TestCase } from "../../../model/tests/index.ts";
import { PLAYBOOK } from "../shared/contributor.ts";
import { time } from "./numbers.ts";

interface Shown {
  readonly line?: number;
  readonly code?: string;
  readonly error?: string;
}

async function load(file: string, name: string): Promise<Shown> {
  const query = new URLSearchParams({ file, name });
  try {
    const answer = await fetch(
      `${contributorUrl(PLAYBOOK, "tests/code")}?${query}`,
    );
    return (await answer.json()) as Shown;
  } catch {
    return { error: "The Atelier server did not answer." };
  }
}

/** One test. Its code is read only when somebody opens it. */
export function TestRow({
  file,
  test,
}: {
  readonly file: string;
  readonly test: TestCase;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const { name, ms, status, line } = test;
  const language = file.slice(file.lastIndexOf(".") + 1);
  const at = shown?.line ?? line;
  return (
    <details
      className="group"
      onToggle={(e) => {
        if (!e.currentTarget.open || shown) return;
        if (isStaticReadOnlyMode()) setShown({});
        else void load(file, name).then(setShown);
      }}
    >
      <summary className="flex cursor-pointer items-baseline gap-3 px-3 py-2 text-xs hover:[background:var(--bg-hover)]">
        <span
          aria-hidden="true"
          className="at-text-muted transition-transform group-open:rotate-90"
        >
          ▸
        </span>
        <span className="min-w-0 flex-1 leading-relaxed">{name}</span>
        {status !== "passed" && (
          <span
            className="font-semibold"
            style={{
              color: `var(--${status === "failed" ? "danger" : "warn"}-text)`,
            }}
          >
            {status}
          </span>
        )}
        <span className="at-text-muted shrink-0 tabular-nums">{time(ms)}</span>
      </summary>
      <div className="px-3 pb-3 text-xs">
        <p className="at-text-muted font-mono text-[11px]">
          {file}
          {at ? `:${at}` : ""}
        </p>
        {shown?.error && <p className="at-text-support mt-1">{shown.error}</p>}
        {shown?.code && (
          <MarkdownViewer
            content={`\`\`\`\`\`${language}\n${shown.code}\n\`\`\`\`\``}
          />
        )}
      </div>
    </details>
  );
}
