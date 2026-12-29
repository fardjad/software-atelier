import type { fetchInitiatives } from "../api.ts";
import { AtelierLink } from "../components/AtelierLink.tsx";

export type FoundInitiatives = Awaited<ReturnType<typeof fetchInitiatives>>;

/** For an address with an initiative that is not there. Atelier never shows another one instead. */
export function InitiativeNotFoundScreen({
  message,
  initiatives,
}: {
  readonly message: string;
  readonly initiatives: FoundInitiatives["initiatives"];
}) {
  return (
    <div
      className="at-page min-h-screen p-8"
      data-atelier-component="initiative-not-found"
    >
      <div className="at-surface mx-auto max-w-xl space-y-3 border p-6 text-sm">
        <h1 className="text-lg font-semibold">This initiative is not here</h1>
        <p>{message}</p>
        <p className="at-text-support">
          Maybe it was deleted, has another id now, or is on another branch.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          {initiatives.map(({ id, title }) => (
            <li key={id}>
              <AtelierLink
                address={`/initiatives/${encodeURIComponent(id)}`}
                className="underline"
              >
                {title}
              </AtelierLink>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
