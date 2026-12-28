import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import * as atelierClient from "../../../client.ts";
import * as atelierModel from "../../../model/index.ts";
import { App } from "./App.tsx";

Reflect.set(globalThis, "__ATELIER_RUNTIME__", {
  React,
  jsxRuntime,
  atelierClient,
  atelierModel,
});

async function mount(): Promise<void> {
  const extensionsUrl = document.body?.dataset?.extensionsUrl;
  if (extensionsUrl) {
    // Relative to the page, because `import` alone would look next to this file.
    await import(new URL(extensionsUrl, document.baseURI).href);
  }
  const rootEl = document.getElementById("root");
  if (rootEl) {
    createRoot(rootEl).render(<App />);
  }
}

void mount();
