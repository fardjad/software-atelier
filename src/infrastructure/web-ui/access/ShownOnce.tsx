import { CopyText } from "../components/CopyText.tsx";
import { Dialog } from "../components/Dialog.tsx";
import type { Issued } from "./KeysAndPeople.tsx";

/** Atelier saves neither keys nor links, so this is the only time that somebody sees them. */
export function ShownOnce({
  issued,
  onClose,
}: {
  readonly issued: Issued;
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      title={"link" in issued ? "The new link" : "The new key"}
      onClose={onClose}
      component="shown-once"
    >
      <p>
        Copy this now. Atelier does not show it again. Whoever has it can use
        it, so give it only to the person or program that it is for.
      </p>
      {"link" in issued ? (
        <>
          <CopyText label="Link, which works once" text={issued.link} />
          {new URL(issued.link).protocol === "http:" && (
            <p className="at-text-support">
              It opens only on the machine where Atelier runs. To let somebody
              in from another one, start Atelier with a public address first.
            </p>
          )}
        </>
      ) : (
        <ForKey {...issued} />
      )}
      <div className="flex justify-end">
        <button
          type="button"
          className="at-btn-primary px-3 py-1.5 font-semibold"
          onClick={onClose}
        >
          Done
        </button>
      </div>
    </Dialog>
  );
}

function ForKey({
  token,
  publicKey,
  address,
  kind,
}: Exclude<Issued, { link: string }>) {
  return (
    <>
      <CopyText label="Key" text={token} />
      {kind === "cli" && (
        <CopyText
          label="Run this in the folder of the workspace, and paste the key when it asks"
          text={`atelier auth login ${address} --public-key=${publicKey}`}
        />
      )}
      {kind === "client" && (
        <p className="at-text-support">
          The program sends it with every request, in the header{" "}
          <code>Authorization: Bearer &lt;key&gt;</code>, to{" "}
          <code>{address}</code>.
        </p>
      )}
      {kind === "controller" && (
        <p className="at-text-support">
          Start <code>atelier controller</code> with the key in the environment
          variable <code>ATELIER_CONTROLLER_KEY</code>.
        </p>
      )}
    </>
  );
}
