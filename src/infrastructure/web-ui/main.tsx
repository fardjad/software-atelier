import * as React from "react";
import { useState } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as atelierClient from "../../client.ts";
import * as atelierModel from "../../model/index.ts";
import { ACCESS_PAGE } from "../protocol/access.ts";
import { ALLOW_PAGE } from "../protocol/keys.ts";
import { App } from "./App.tsx";
import { AllowScreen } from "./access/AllowScreen.tsx";
import { KeysAndPeople } from "./access/KeysAndPeople.tsx";
import { SignInScreen } from "./access/SignInScreen.tsx";
import {
  asksWhoYouAre,
  codeInAddress,
  isSignedIn,
  openSession,
  useSession,
} from "./access/session.ts";
import { isStaticReadOnlyMode } from "./api.ts";
import { ExtensionApproval } from "./extending/ExtensionApproval.tsx";

Reflect.set(globalThis, "__ATELIER_RUNTIME__", {
  React,
  jsxRuntime,
  ReactDOM,
  ReactDOMClient,
  atelierClient,
  atelierModel,
});

/** Loads the browser code of the extensions, which only somebody who is signed in gets. */
async function loadExtensions(): Promise<void> {
  const address = document.body?.dataset?.extensionsUrl;
  if (!address) return;
  // Relative to the page, because `import` alone would look next to this file.
  const url = new URL(address, document.baseURI).href;
  if (!asksWhoYouAre()) {
    await import(url);
    return;
  }
  // `import` and a link to styles cannot send the key.
  const [code, styles] = await Promise.all([
    readText(url),
    readText(url.replace(/\.js$/, ".css")),
  ]);
  const sheet = document.createElement("style");
  sheet.textContent = styles;
  document.head.append(sheet);
  const script = URL.createObjectURL(
    new Blob([code], { type: "text/javascript" }),
  );
  try {
    await import(script);
  } finally {
    URL.revokeObjectURL(script);
  }
}

async function readText(url: string): Promise<string> {
  const answer = await fetch(url);
  // An extension can have no styles.
  return answer.ok ? answer.text() : "";
}

function Page() {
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

async function mount(): Promise<void> {
  await openSession();
  if (isSignedIn()) await loadExtensions();
  const rootEl = document.getElementById("root");
  if (rootEl) ReactDOMClient.createRoot(rootEl).render(<Page />);
}

void mount();
