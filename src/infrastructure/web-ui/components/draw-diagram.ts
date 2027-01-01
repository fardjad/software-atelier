import mermaid, { type RenderResult } from "mermaid";

const KEPT = 200;
const PLACE = "__ATELIER_DRAWINGS__";

/** Also for the next version of this code, which takes over without loading the page again. */
function drawings(): Map<string, RenderResult> {
  const there = Reflect.get(globalThis, PLACE) as
    | Map<string, RenderResult>
    | undefined;
  if (there) return there;
  const empty = new Map<string, RenderResult>();
  Reflect.set(globalThis, PLACE, empty);
  return empty;
}

let drawn = 0;

/** Draws a diagram. One that was drawn before is there at once. */
export function drawDiagram(
  source: string,
  isDark: boolean,
): RenderResult | Promise<RenderResult> {
  const kept = drawings();
  const key = `${isDark ? "dark" : "light"}\n${source}`;
  const before = kept.get(key);
  if (before) return before;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "loose",
    theme: isDark ? "dark" : "neutral",
    fontSize: 15,
    flowchart: {
      useMaxWidth: true,
      padding: 16,
      nodeSpacing: 40,
      rankSpacing: 48,
    },
    sequence: {
      useMaxWidth: true,
      actorFontSize: 14,
      messageFontSize: 14,
      noteFontSize: 13,
    },
  });
  return mermaid
    .render(`diagram-${Date.now()}-${++drawn}`, source.trim())
    .then((result) => {
      const [oldest] = kept.keys();
      if (kept.size >= KEPT && oldest !== undefined) kept.delete(oldest);
      kept.set(key, result);
      return result;
    });
}
