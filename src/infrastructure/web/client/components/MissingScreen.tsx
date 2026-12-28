import type { Playbook } from "../../../../model/index.ts";
import type { PlaybookScreens } from "../block-registry.ts";

const WHAT: Readonly<Record<keyof PlaybookScreens, string>> = {
  initiativeHome: "overview of an initiative",
  phaseCover: "cover of a phase",
  impactView: "Atelier Impact",
};

/** Core has no screens for a Playbook that leaves one out, so the user learns which one it is. */
export function MissingScreen({
  playbook,
  screen,
}: {
  readonly playbook: Playbook;
  readonly screen: keyof PlaybookScreens;
}) {
  return (
    <div
      className="at-surface mx-auto max-w-3xl space-y-2 border p-6 text-sm"
      data-atelier-component="missing-screen"
    >
      <h2 className="text-base font-bold">
        The Playbook {playbook.name} has no screen for this
      </h2>
      <p className="at-text-support">
        Every Playbook brings its own {WHAT[screen]}. This one has to add{" "}
        <code>{screen}</code> to the <code>views</code> in its{" "}
        <code>client.tsx</code>. If it is there already, the terminal of the web
        app shows why the code could not be loaded.
      </p>
      <p className="at-text-muted text-xs">
        Everything else still works, such as the pages in the sidebar.
      </p>
    </div>
  );
}
