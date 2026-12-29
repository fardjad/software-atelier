import type { ReactNode } from "react";

export interface HoverTipProps {
  readonly heading: string;
  readonly body: string;
  readonly align?: "left" | "right";
  readonly position?: "top" | "bottom";
  readonly children: ReactNode;
}

export function HoverTip({
  heading,
  body,
  align = "left",
  position = "top",
  children,
}: HoverTipProps) {
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        role="tooltip"
        className={`at-surface at-border pointer-events-none invisible absolute z-50 w-64 border p-2.5 text-left opacity-0 shadow-lg transition-opacity duration-150 group-hover/tip:visible group-hover/tip:opacity-100 ${
          position === "bottom" ? "top-full mt-1.5" : "bottom-full mb-1.5"
        } ${align === "right" ? "right-0" : "left-0"}`}
      >
        <span className="block font-mono text-[10px] font-bold uppercase tracking-wider">
          {heading}
        </span>
        <span className="at-text-support mt-0.5 block text-[11px] font-normal leading-snug normal-case">
          {body}
        </span>
      </span>
    </span>
  );
}

export const PAGE_STATE_HELP: Record<
  "open" | "aligned" | "settled",
  { readonly heading: string; readonly body: string }
> = {
  open: {
    heading: "Open",
    body: "This page still needs work. For example, it is drifted, a question about it is open, or no step of the plan carries it out.",
  },
  aligned: {
    heading: "Aligned",
    body: "The work that this page belongs to is planned, but not done yet.",
  },
  settled: {
    heading: "Settled",
    body: "The work that this page belongs to is done. When you close the iteration, it moves into the archive.",
  },
};
