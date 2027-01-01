import { useState } from "react";
import { ACCESS_PAGE } from "../protocol/access.ts";
import { ALLOW_PAGE } from "../protocol/keys.ts";
import { App } from "./App.tsx";
import { AllowScreen } from "./access/AllowScreen.tsx";
import { KeysAndPeople } from "./access/KeysAndPeople.tsx";
import { SignInScreen } from "./access/SignInScreen.tsx";
import { codeInAddress, useSession } from "./access/session.ts";
import { isStaticReadOnlyMode } from "./api.ts";
import { ExtensionApproval } from "./extending/ExtensionApproval.tsx";

/** Everything that the browser shows: what the address names, or how to sign in first. */
export function Page() {
  const session = useSession();
  // A link that somebody opens in a browser that is signed in already.
  const [hasLink, setHasLink] = useState(() => codeInAddress() !== null);
  if (session.kind === "closed") {
    return <SignInScreen why={session.why} canRetry={session.canRetry} />;
  }
  if (window.location.pathname === ALLOW_PAGE && session.me) {
    return <AllowScreen me={session.me} />;
  }
  if (window.location.pathname === ACCESS_PAGE && session.me && !hasLink) {
    return <KeysAndPeople me={session.me} />;
  }
  if (hasLink) {
    return (
      <SignInScreen
        onCancel={() => {
          window.history.replaceState(null, "", window.location.pathname);
          setHasLink(false);
        }}
      />
    );
  }
  return (
    <>
      <App />
      {!isStaticReadOnlyMode() && <ExtensionApproval />}
    </>
  );
}
