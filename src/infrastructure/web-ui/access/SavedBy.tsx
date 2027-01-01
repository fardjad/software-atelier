import type { ActorRef } from "../../../model/index.ts";
import { describeActor } from "./actor-names.ts";

/** One line that says who did what, such as `Created by Sam (Browser)`. Empty without names. */
export function SavedBy({
  names,
  className = "",
}: {
  /** What each of them did, in the words before "by". */
  readonly names: Readonly<Record<string, ActorRef | undefined>>;
  readonly className?: string;
}) {
  const known = Object.entries(names).flatMap(([did, actor]) =>
    actor ? [`${did} by ${describeActor(actor)}`] : [],
  );
  if (known.length === 0) return null;
  return (
    <p
      data-atelier-component="saved-by"
      className={`at-text-muted text-[11px] ${className}`}
    >
      {known.join(". ")}
    </p>
  );
}
