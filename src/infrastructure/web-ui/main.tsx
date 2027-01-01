import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as atelierClient from "../../client.ts";
import * as atelierModel from "../../model/index.ts";
import { asksWhoYouAre, isSignedIn, openSession } from "./access/session.ts";
import { Page } from "./Page.tsx";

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

async function mount(): Promise<void> {
  await openSession();
  if (isSignedIn()) await loadExtensions();
  const rootEl = document.getElementById("root");
  if (rootEl) ReactDOMClient.createRoot(rootEl).render(<Page />);
}

void mount();
