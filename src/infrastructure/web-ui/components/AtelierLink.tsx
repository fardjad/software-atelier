import type { ReactNode } from "react";
import {
  addressInInitiative,
  hrefOf,
  openAddress,
} from "../browser-address.ts";

/** A link to an address of Atelier. It opens in the same tab, without loading the page again. */
export function AtelierLink({
  address,
  className,
  children,
}: {
  readonly address: string;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return (
    <a
      href={hrefOf(address)}
      {...(className ? { className } : {})}
      onClick={(event) => {
        // The browser opens a new tab or window for these.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        openAddress(address);
      }}
    >
      {children}
    </a>
  );
}

/** A link to something in the initiative that the tab shows, such as `/agents/tasks/<task>`. */
export function InitiativeLink({
  path,
  ...link
}: {
  readonly path: string;
  readonly className?: string;
  readonly children?: ReactNode;
}) {
  return <AtelierLink address={addressInInitiative(path)} {...link} />;
}
