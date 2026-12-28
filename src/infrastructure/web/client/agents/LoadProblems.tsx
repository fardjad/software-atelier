import type { AgentsState } from "../../../agents/model.ts";

/** Skills, MCP servers, and extensions that agents miss because something is wrong with them. */
export function LoadProblems({ state }: { readonly state: AgentsState }) {
  if (state.loadProblems.length === 0) return null;
  return (
    <section
      className="border px-3 py-2 text-xs"
      style={{
        borderColor: "var(--warn-border)",
        backgroundColor: "var(--warn-subtle)",
        color: "var(--warn-text)",
      }}
      data-atelier-component="agents-load-problems"
    >
      <h3 className="font-semibold">Some files could not be loaded</h3>
      <ul className="mt-1 list-disc pl-4">
        {state.loadProblems.map((problem) => (
          <li key={problem} className="break-words">
            {problem}
          </li>
        ))}
      </ul>
    </section>
  );
}
