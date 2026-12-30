import { MarkdownViewer } from "../../../../../client.ts";

const RECORD_TEXT_SIZES = {
  text: "[&_li]:text-[14px] [&_li]:leading-relaxed [&_ol]:my-2 [&_ol]:text-[14px] [&_p]:my-2 [&_p]:text-[14px] [&_p]:leading-relaxed [&_ul]:my-2 [&_ul]:text-[14px]",
  detail:
    "[&_li]:text-[13px] [&_li]:leading-relaxed [&_ol]:my-2 [&_ol]:text-[13px] [&_p]:my-2 [&_p]:text-[13px] [&_p]:leading-relaxed [&_ul]:my-2 [&_ul]:text-[13px]",
  xs: "[&_li]:text-xs [&_li]:leading-relaxed [&_ol]:my-1.5 [&_ol]:text-xs [&_p]:my-1.5 [&_p]:text-xs [&_p]:leading-relaxed [&_ul]:my-1.5 [&_ul]:text-xs",
  note: "[&_li]:text-[11px] [&_li]:leading-relaxed [&_ol]:my-1 [&_ol]:text-[11px] [&_p]:my-1 [&_p]:text-[11px] [&_p]:leading-relaxed [&_ul]:my-1 [&_ul]:text-[11px]",
} as const;

/** Markdown for a record field, at a smaller size than page text. */
export function RecordText({
  text,
  size = "text",
  muted = false,
}: {
  readonly text: string;
  readonly size?: keyof typeof RECORD_TEXT_SIZES;
  readonly muted?: boolean;
}) {
  return (
    <div
      className={`${RECORD_TEXT_SIZES[size]} ${
        muted ? "at-text-muted [&_.at-text-support]:text-inherit" : ""
      } [&_.at-markdown>:first-child]:mt-0 [&_.at-markdown>:last-child]:mb-0`}
    >
      <MarkdownViewer content={text} />
    </div>
  );
}
