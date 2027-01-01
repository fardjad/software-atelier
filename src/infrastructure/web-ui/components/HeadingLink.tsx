import { Link2 } from "lucide-react";
import { addressHere } from "../browser-address.ts";
import { AtelierLink } from "./AtelierLink.tsx";

/** The link of a heading. It appears beside it, in an element with the class `at-heading`. */
export function HeadingLink({ anchor }: { readonly anchor: string }) {
  return (
    <AtelierLink
      address={addressHere(anchor)}
      className="at-heading-link"
      label="Link to this section"
    >
      <Link2 aria-hidden className="h-3.5 w-3.5" />
    </AtelierLink>
  );
}
