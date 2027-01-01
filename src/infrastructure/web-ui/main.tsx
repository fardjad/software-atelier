import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as atelierClient from "../../client.ts";
import * as atelierModel from "../../model/index.ts";
import { isSignedIn, openSession } from "./access/session.ts";
import { preloadWorkspace } from "./api.ts";
import { takeTheScreen } from "./client-updates.ts";
import { loadExtensions } from "./extending/load-extensions.ts";
import { Page } from "./Page.tsx";

Reflect.set(globalThis, "__ATELIER_RUNTIME__", {
  React,
  jsxRuntime,
  ReactDOM,
  ReactDOMClient,
  atelierClient,
  atelierModel,
});

async function mount(): Promise<void> {
  await openSession();
  if (isSignedIn()) {
    // So that the first thing on the screen is the page, and not a message that it loads.
    await Promise.all([loadExtensions(), preloadWorkspace()]);
  }
  const rootEl = document.getElementById("root");
  if (!rootEl) return;
  await takeTheScreen(() => {
    const root = ReactDOMClient.createRoot(rootEl);
    ReactDOM.flushSync(() => root.render(<Page />));
    return () => root.unmount();
  });
}

void mount();
