import { Users } from "lucide-react";
import type { PersonHere } from "../../protocol/access.ts";
import { useMe } from "./session.ts";

/** Who else has this workspace open. Empty if nobody else does. */
export function PeopleHere({
  people,
}: {
  readonly people: readonly PersonHere[];
}) {
  const me = useMe();
  const others = people.filter(({ id }) => id !== me?.id);
  const [first, ...rest] = others;
  if (!me || !first) return null;
  const all = others.map(({ name }) => name).join(", ");
  return (
    <span
      role="status"
      data-atelier-component="people-here"
      title={`Also here now: ${all}`}
      aria-label={`Also here now: ${all}`}
      className="at-text-support inline-flex max-w-48 items-center gap-1.5 px-1 text-xs"
    >
      <Users aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">
        {first.name}
        {rest.length > 0 && ` and ${rest.length} more`}
      </span>
    </span>
  );
}
